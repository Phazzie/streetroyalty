import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "./cart.server.ts";
import { generateMockup, publishDesign } from "./designs.server.ts";
import {
  collectsTax,
  connectWebhooks,
  listOrders,
  printfulWebhookSecret,
  receivePrintfulWebhook,
  receiveStripeWebhook,
  startCheckout,
  syncStripeReturn,
} from "./orders.server.ts";
import { truncateAll } from "../../test/db.ts";
import { PRINTFUL_TEE, fakePrintful } from "../../test/msw/printful.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { pngDataUrl } from "../../test/png.ts";
import { RECIPIENT, seedCatalogPiece, seedDesign, seedUser } from "../../test/seed.ts";
import { STRIPE_WEBHOOK_SECRET, stripeEvent } from "../../test/webhooks.ts";
import { signPrintfulBody } from "../pod/signature.ts";

/**
 * Live mode: a real card and a real factory. Stripe and Printful are stood in
 * for at the network, so every request the app would send to either is real,
 * and the tests can count the ones that cost money.
 */

const STRIPE = "https://api.stripe.com/v1/checkout/sessions";
const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };
// 13.95 wholesale at the default 2.2 markup, plus 4.75 shipping.
const TEE = 3100;
const TOTAL = TEE + 475;

let printful: ReturnType<typeof fakePrintful>;

function stripeCheckout(session: Record<string, unknown> = {}) {
  server.use(
    http.post(STRIPE, () =>
      HttpResponse.json({
        id: "cs_test_1",
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
        ...session,
      }),
    ),
  );
}

function stripeSession(session: Record<string, unknown>) {
  server.use(http.get(`${STRIPE}/:id`, () => HttpResponse.json({ id: "cs_test_1", ...session })));
}

async function cartWithTee(userId = "ada") {
  await seedUser(userId, `${userId}@example.com`);
  await seedCatalogPiece();
  const design = await seedDesign(userId, PRINTFUL_TEE);
  await addToCart(userId, design.id, PRINTFUL_TEE.variantId);
  return design;
}

async function order(orderId: string) {
  const sql = await getSql();
  const rows = await sql<Record<string, unknown>>`select * from orders where id = ${orderId}`;
  return rows[0];
}

async function formBody(host: string): Promise<URLSearchParams> {
  const call = seenTo(host).find((entry) => entry.method === "POST");
  await vi.waitFor(() => expect(call?.body).not.toBe(""));
  return new URLSearchParams(call?.body ?? "");
}

beforeEach(async () => {
  await truncateAll();
  process.env.POD_MODE = "live";
  process.env.PRINTFUL_API_KEY = "pf_test_key";
  process.env.PRINTFUL_STORE_ID = "1";
  process.env.PAYMENTS_MODE = "live";
  process.env.STRIPE_SECRET_KEY = "sk_live_key";
  process.env.STRIPE_WEBHOOK_SECRET = STRIPE_WEBHOOK_SECRET;
  process.env.PRINT_FILE_SIGNING_SECRET = "a-long-print-secret";
  process.env.APP_PUBLIC_URL = "https://streetroyalty.com";
  printful = fakePrintful();
});

describe("live checkout", () => {
  it("creates a Printful draft and a Stripe session for the same total, and confirms nothing", async () => {
    await cartWithTee();
    stripeCheckout();

    const started = await startCheckout("ada", STANDARD);

    expect(started).toMatchObject({
      mode: "stripe",
      url: "https://checkout.stripe.com/c/pay/cs_test_1",
      totalCents: TOTAL,
    });
    expect(await order(started.orderId)).toMatchObject({
      status: "awaiting_payment",
      payment_status: "unpaid",
      payment_provider: "stripe",
      payment_session_id: "cs_test_1",
      total_cents: TOTAL,
      sandbox: false,
    });
    expect(printful.orders.size).toBe(1);
    expect(printful.confirms).toEqual([]);

    const sent = await formBody("api.stripe.com");
    expect(sent.get("mode")).toBe("payment");
    expect(sent.get("client_reference_id")).toBe(started.orderId);
    expect(sent.get("metadata[order_id]")).toBe(started.orderId);
    expect(sent.get("line_items[0][price_data][unit_amount]")).toBe(String(TEE));
    expect(sent.get("line_items[1][price_data][unit_amount]")).toBe("475");
    expect(sent.get("success_url")).toBe(
      "https://streetroyalty.com/orders?session_id={CHECKOUT_SESSION_ID}",
    );
    expect(seenTo("api.stripe.com")[0]?.headers.get("authorization")).toBe("Bearer sk_live_key");
  });

  it("hands Printful a signed https link to the print file, at the public address", async () => {
    await cartWithTee();
    stripeCheckout();
    await startCheckout("ada", STANDARD);

    const draft = seenTo("api.printful.com").find(
      (call) => call.method === "POST" && call.url.endsWith("/v2/orders"),
    );
    await vi.waitFor(() => expect(draft?.body).not.toBe(""));
    const links = (draft?.body ?? "").match(
      /https:\/\/streetroyalty\.com\/api\/print-files\/[0-9a-f-]{36}\?token=[0-9a-f]{64}/g,
    );
    expect(links).toHaveLength(1);
    expect(draft?.headers.get("authorization")).toBe("Bearer pf_test_key");
  });

  it("cancels the Printful draft and the order when Stripe cannot start the session", async () => {
    await cartWithTee();
    server.use(
      http.post(STRIPE, () =>
        HttpResponse.json({ error: { message: "Invalid API Key" } }, { status: 401 }),
      ),
    );

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(/Invalid API Key/);

    const [draft] = [...printful.orders.values()];
    expect(draft?.status).toBe("canceled");
    const sql = await getSql();
    const rows = await sql<{ status: string }>`select status from orders`;
    expect(rows).toEqual([{ status: "canceled" }]);
  });

  it("creates no order and charges nothing when Printful refuses the draft", async () => {
    await cartWithTee();
    printful.refuseDrafts = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow();

    const sql = await getSql();
    expect(await sql`select id from orders where status <> 'canceled'`).toEqual([]);
    expect(seenTo("api.stripe.com")).toEqual([]);
  });

  it("refuses to check out when the Stripe key is missing, before opening a draft", async () => {
    await cartWithTee();
    delete process.env.STRIPE_SECRET_KEY;
    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(/STRIPE_SECRET_KEY/);
    expect([...printful.orders.values()]).toEqual([]);
  });

  it("refuses a Stripe test key while payments are live, before opening a draft", async () => {
    await cartWithTee();
    process.env.STRIPE_SECRET_KEY = "sk_test_key";
    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(/cannot take real money/);
    expect([...printful.orders.values()]).toEqual([]);
    expect(seenTo("api.stripe.com")).toEqual([]);
  });

  it("opens one Printful draft and one Stripe session when two tabs start together", async () => {
    await cartWithTee();
    stripeCheckout();
    const [first, second] = await Promise.all([
      startCheckout("ada", STANDARD),
      startCheckout("ada", STANDARD),
    ]);
    expect(second).toEqual(first);
    expect(printful.orders.size).toBe(1);
    expect(seenTo("api.stripe.com").filter((call) => call.method === "POST")).toHaveLength(1);
    const again = await startCheckout("ada", STANDARD);
    expect(again).toEqual(first);
    expect(printful.orders.size).toBe(1);
    expect(seenTo("api.stripe.com").filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("refuses to check out from an address Printful cannot fetch the file from", async () => {
    await cartWithTee();
    process.env.APP_PUBLIC_URL = "http://192.168.1.20:8080";
    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(/APP_PUBLIC_URL/);
    expect(printful.orders.size).toBe(0);
    expect(seenTo("api.stripe.com")).toEqual([]);
  });
});

describe("a live payment", () => {
  async function started() {
    await cartWithTee();
    stripeCheckout();
    return startCheckout("ada", STANDARD);
  }

  it("bills the Printful wallet once when the webhook says the card was charged", async () => {
    const { orderId } = await started();
    const paid = stripeEvent({ id: "evt_1", orderId, amountCents: TOTAL });

    const answer = await receiveStripeWebhook(paid.raw, paid.signature);

    expect(answer.body).toEqual({ ok: true, action: "confirmed" });
    expect(printful.confirms).toHaveLength(1);
    expect(await order(orderId)).toMatchObject({ status: "submitted", payment_status: "paid" });
    expect(await listCart("ada")).toEqual([]);
  });

  it("bills the wallet once when the webhook and the buyer's return arrive together", async () => {
    const { orderId } = await started();
    stripeSession({ payment_status: "paid", amount_total: TOTAL, metadata: { order_id: orderId } });
    const paid = stripeEvent({ id: "evt_1", orderId, amountCents: TOTAL });

    const [webhook, back] = await Promise.all([
      receiveStripeWebhook(paid.raw, paid.signature),
      syncStripeReturn("ada", "cs_test_1"),
    ]);

    // One of the two prints. The other is told the order is already in hand.
    expect([webhook.status === 200, back.ok]).toContain(true);
    expect([200, 503]).toContain(webhook.status);
    expect(printful.confirms).toHaveLength(1);
    expect((await order(orderId))?.status).toBe("submitted");
  });

  it("does not bill the wallet when the buyer comes back before the payment has cleared", async () => {
    const { orderId } = await started();
    stripeSession({
      payment_status: "unpaid",
      amount_total: TOTAL,
      metadata: { order_id: orderId },
    });

    expect(await syncStripeReturn("ada", "cs_test_1")).toEqual({ ok: false, reason: "unpaid" });

    expect(printful.confirms).toEqual([]);
    expect(await order(orderId)).toMatchObject({
      status: "awaiting_payment",
      payment_status: "unpaid",
    });
    expect(await listCart("ada")).toHaveLength(1);
  });

  it("holds the order for refund when Stripe captured a different amount", async () => {
    const { orderId } = await started();
    stripeSession({ payment_status: "paid", amount_total: 100, metadata: { order_id: orderId } });

    expect(await syncStripeReturn("ada", "cs_test_1")).toEqual({
      ok: false,
      reason: "amount_mismatch",
    });

    expect(printful.confirms).toEqual([]);
    expect(await order(orderId)).toMatchObject({ status: "needs_review", payment_status: "paid" });
  });

  it("will not confirm someone else's order from a session id", async () => {
    const { orderId } = await started();
    await seedUser("bo");
    stripeSession({ payment_status: "paid", amount_total: TOTAL, metadata: { order_id: orderId } });

    await expect(syncStripeReturn("bo", "cs_test_1")).rejects.toThrow(/not found/);

    expect(printful.confirms).toEqual([]);
  });

  it("refuses a session that is not tied to any order", async () => {
    await started();
    stripeSession({ payment_status: "paid", amount_total: TOTAL });
    await expect(syncStripeReturn("ada", "cs_test_1")).rejects.toThrow(/not tied to an order/);
  });

  it("passes on Stripe's own error when the session cannot be read", async () => {
    await started();
    server.use(
      http.get(`${STRIPE}/:id`, () =>
        HttpResponse.json({ error: { message: "No such checkout.session" } }, { status: 404 }),
      ),
    );
    await expect(syncStripeReturn("ada", "cs_missing")).rejects.toThrow(/No such checkout.session/);
  });

  it("treats a repeat confirm as done when Printful's record shows the order is already in", async () => {
    const { orderId } = await started();
    const [draft] = [...printful.orders.values()];
    if (draft) draft.status = "pending";
    const paid = stripeEvent({ id: "evt_1", orderId, amountCents: TOTAL });

    const answer = await receiveStripeWebhook(paid.raw, paid.signature);

    expect(answer.status).toBe(200);
    expect((await order(orderId))?.status).toBe("submitted");
  });
});

describe("going live with a design", () => {
  it("syncs the piece to the Printful store with its price and a signed file link", async () => {
    await seedUser("ada");
    const design = await seedDesign("ada", PRINTFUL_TEE);

    const published = await publishDesign("ada", design.id);

    expect(published.status).toBe("published");
    expect(printful.synced).toHaveLength(1);
    const sent = JSON.stringify(printful.synced[0]);
    expect(sent).toContain('"retail_price":"31.00"');
    expect(sent).toMatch(
      /https:\/\/streetroyalty\.com\/api\/print-files\/[0-9a-f-]{36}\?token=[0-9a-f]{64}/,
    );
  });

  it("registers the webhook at the public address, for an admin only", async () => {
    await seedUser("ada", "ada@example.com");
    await seedUser("bo", "bo@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "ada@example.com";

    await expect(connectWebhooks("bo")).rejects.toThrow(/Only a store admin/);
    expect(printful.webhooks).toEqual([]);

    const connected = await connectWebhooks("ada");
    expect(connected).toEqual({
      mode: "live",
      url: "https://streetroyalty.com/api/webhooks/printful",
      events: expect.any(Array),
      saved: true,
      // Tests run without DATABASE_URL, so the key would not outlive a restart.
      lasting: false,
    });
    // The signing key stays on the server.
    expect(JSON.stringify(connected)).not.toContain("abcdef0123456789");
    expect(JSON.stringify(printful.webhooks[0])).toContain(
      '"default_url":"https://streetroyalty.com/api/webhooks/printful"',
    );
  });

  it("keeps Printful's signing key itself, so its webhooks are accepted with nothing set in Vercel", async () => {
    await seedUser("ada", "ada@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "ada@example.com";
    delete process.env.PRINTFUL_WEBHOOK_SECRET;
    const raw = JSON.stringify({ type: "order_updated", occurred_at: "2026-03-01T12:00:00Z", data: { order: { id: "1", external_id: "none" } } });
    expect((await receivePrintfulWebhook(raw, signPrintfulBody(raw, "abcdef0123456789"))).status).toBe(503);

    await connectWebhooks("ada");
    expect(await printfulWebhookSecret()).toBe("abcdef0123456789");
    expect((await receivePrintfulWebhook(raw, signPrintfulBody(raw, "abcdef0123456789"))).status).toBe(200);
    expect((await receivePrintfulWebhook(raw, signPrintfulBody(raw, "someone-else"))).status).toBe(401);

    // Registering again gives Printful a new key, so the saved one wins over an older one in Vercel.
    process.env.PRINTFUL_WEBHOOK_SECRET = "older-key-from-vercel";
    expect(await printfulWebhookSecret()).toBe("abcdef0123456789");
    expect((await receivePrintfulWebhook(raw, signPrintfulBody(raw, "abcdef0123456789"))).status).toBe(200);
    expect((await receivePrintfulWebhook(raw, signPrintfulBody(raw, "older-key-from-vercel"))).status).toBe(401);
  });

  it("forgets a saved key when Printful moves to a new one without sending it", async () => {
    await seedUser("ada", "ada@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "ada@example.com";
    process.env.PRINTFUL_WEBHOOK_SECRET = "key-from-vercel";
    await connectWebhooks("ada");
    expect(await printfulWebhookSecret()).toBe("abcdef0123456789");

    server.use(http.post("https://api.printful.com/v2/webhooks", () => HttpResponse.json({ data: {} })));
    expect(await connectWebhooks("ada")).toMatchObject({ mode: "live", saved: false });
    expect(await printfulWebhookSecret()).toBe("key-from-vercel");
  });

  it("lets one Connect webhooks press run at a time", async () => {
    await seedUser("ada", "ada@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "ada@example.com";
    const sql = await getSql();
    // Another press, on any server, is still running.
    await sql`insert into app_secrets (name, value) values ('printful_webhook_connecting', 'other-press')`;
    await expect(connectWebhooks("ada")).rejects.toThrow(/already running/);
    expect(printful.webhooks).toEqual([]);

    // A press that died without letting go stops blocking after two minutes.
    await sql`update app_secrets set updated_at = now() - interval '3 minutes' where name = 'printful_webhook_connecting'`;
    await connectWebhooks("ada");
    expect(await printfulWebhookSecret()).toBe("abcdef0123456789");
    // And it lets go when it is done.
    expect((await sql`select 1 from app_secrets where name = 'printful_webhook_connecting'`).length).toBe(0);
  });

  it("says to press again when Printful's new key can't be saved", async () => {
    await seedUser("ada", "ada@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "ada@example.com";
    const sql = await getSql();
    await sql.query(`create function refuse_key() returns trigger language plpgsql as $$
      begin if new.name = 'printful_webhook' then raise exception 'disk full'; end if; return new; end $$`);
    await sql.query(`create trigger refuse_key before insert or update on app_secrets
      for each row execute function refuse_key()`);
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(connectWebhooks("ada")).rejects.toThrow(/Press Connect webhooks again/);
      // The press let go, so pressing again is not blocked.
      expect((await sql`select 1 from app_secrets where name = 'printful_webhook_connecting'`).length).toBe(0);
    } finally {
      quiet.mockRestore();
      await sql.query("drop trigger refuse_key on app_secrets");
      await sql.query("drop function refuse_key()");
    }
  });
});

describe("a live mockup", () => {
  const request = {
    ...PRINTFUL_TEE,
    placement: "front",
    layers: [{ type: "text", text: "CROWN", x: 0.5, y: 0.5, scale: 1, rotation: 0 }],
  };

  it("stores the print file, hands Printful a signed link to it, and returns Printful's picture", async () => {
    await seedUser("ada");
    const mockup = await generateMockup({
      ...request,
      printFile: pngDataUrl(1800, 2400),
      userId: "ada",
    });

    expect(mockup).toEqual({ mockupUrl: "https://cdn.printful.test/m.jpg", status: "completed" });
    expect(printful.files).toHaveLength(1);
    expect(printful.files[0]).toMatch(
      /^https:\/\/streetroyalty\.com\/api\/print-files\/[0-9a-f-]{36}\?token=[0-9a-f]{64}$/,
    );
    const sql = await getSql();
    expect(await sql`select user_id from print_files`).toEqual([{ user_id: "ada" }]);
  });

  it.each([
    ["a visitor who is not signed in", { printFile: pngDataUrl(10, 10) }],
    ["a request with no print file", { userId: "ada" }],
  ])(
    "is refused for %s, and nothing is sent to Printful's file or mockup endpoints",
    async (_what, extra) => {
      await expect(generateMockup({ ...request, ...extra })).rejects.toThrow(/Sign in and export/);
      expect(printful.files).toEqual([]);
    },
  );

  it("is refused from an address Printful cannot reach", async () => {
    process.env.APP_PUBLIC_URL = "http://localhost:8080";
    await expect(
      generateMockup({ ...request, printFile: pngDataUrl(10, 10), userId: "ada" }),
    ).rejects.toThrow(/APP_PUBLIC_URL/);
    expect(printful.files).toEqual([]);
  });

  it("passes on Printful's reason when the mockup fails", async () => {
    printful.mockupFails = true;
    await expect(
      generateMockup({ ...request, printFile: pngDataUrl(10, 10), userId: "ada" }),
    ).rejects.toThrow(/File is too small/);
  });
});

describe("sales tax with Stripe Tax", () => {
  const TAX = 278;

  function taxSettings(status: string | null) {
    server.use(
      http.get("https://api.stripe.com/v1/tax/settings", () =>
        status === null
          ? HttpResponse.json({ error: { message: "Stripe is down" } }, { status: 500 })
          : HttpResponse.json({ object: "tax.settings", status }),
      ),
      http.post("https://api.stripe.com/v1/customers", () => HttpResponse.json({ id: "cus_1" })),
    );
  }

  function sessionBody(): URLSearchParams {
    const call = seenTo("api.stripe.com").find((entry) => entry.url === STRIPE);
    return new URLSearchParams(call?.body ?? "");
  }

  beforeEach(() => {
    delete process.env.STRIPE_TAX;
  });

  it("adds tax on the shipping address once Stripe Tax is set up", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings("active");

    const started = await startCheckout("ada", STANDARD);

    expect(started.totalCents).toBe(TOTAL);
    await vi.waitFor(() => expect(sessionBody().get("customer")).toBe("cus_1"));
    const sent = sessionBody();
    expect(sent.get("automatic_tax[enabled]")).toBe("true");
    expect(sent.get("customer_email")).toBeNull();
    expect(sent.get("line_items[0][price_data][product_data][tax_code]")).toBe("txcd_30011000");
    expect(sent.get("line_items[1][price_data][product_data][tax_code]")).toBe("txcd_92010001");
    expect(sent.get("line_items[0][price_data][tax_behavior]")).toBe("exclusive");
    const customer = seenTo("api.stripe.com").find((entry) => entry.url.endsWith("/v1/customers"));
    const address = new URLSearchParams(customer?.body ?? "");
    expect(address.get("shipping[address][postal_code]")).toBe(RECIPIENT.zip);
    expect(address.get("shipping[address][country]")).toBe(RECIPIENT.countryCode);
  });

  it("prints the order when the card paid the total plus tax, and keeps the tax on the order", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings("active");
    const { orderId } = await startCheckout("ada", STANDARD);
    const paid = stripeEvent({ id: "evt_tax", orderId, amountCents: TOTAL + TAX, taxCents: TAX });

    const answer = await receiveStripeWebhook(paid.raw, paid.signature);

    expect(answer.body).toEqual({ ok: true, action: "confirmed" });
    expect(printful.confirms).toHaveLength(1);
    expect(await order(orderId)).toMatchObject({ status: "submitted", total_cents: TOTAL, tax_cents: TAX });
    const [mine] = await listOrders("ada");
    expect(mine).toMatchObject({ totalCents: TOTAL, taxCents: TAX });
  });

  it("reads the tax from the buyer's return too", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings("active");
    const { orderId } = await startCheckout("ada", STANDARD);
    stripeSession({
      payment_status: "paid",
      amount_total: TOTAL + TAX,
      total_details: { amount_tax: TAX },
      metadata: { order_id: orderId },
    });

    expect(await syncStripeReturn("ada", "cs_test_1")).toEqual({ ok: true, action: "confirmed" });
    expect((await order(orderId))?.tax_cents).toBe(TAX);
  });

  it("still holds an order whose payment is off by more than the tax", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings("active");
    const { orderId } = await startCheckout("ada", STANDARD);
    const paid = stripeEvent({ id: "evt_off", orderId, amountCents: TOTAL + TAX + 1, taxCents: TAX });

    await receiveStripeWebhook(paid.raw, paid.signature);

    expect(printful.confirms).toEqual([]);
    // Held for a refund, and the refund note shows the tax that was really taken.
    expect(await order(orderId)).toMatchObject({ status: "needs_review", tax_cents: TAX });
  });

  it("keeps the tax on an order that was canceled before the buyer paid", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings("active");
    const { orderId } = await startCheckout("ada", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'canceled' where id = ${orderId}`;
    const paid = stripeEvent({ id: "evt_late", orderId, amountCents: TOTAL + TAX, taxCents: TAX });

    await receiveStripeWebhook(paid.raw, paid.signature);

    expect(printful.confirms).toEqual([]);
    expect(await order(orderId)).toMatchObject({ status: "needs_review", tax_cents: TAX });
  });

  it("charges no tax until Stripe Tax is set up, and asks Stripe once for a while", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings("pending");

    await startCheckout("ada", STANDARD);

    expect(sessionBody().get("automatic_tax[enabled]")).toBeNull();
    expect(sessionBody().get("customer_email")).toBe(RECIPIENT.email);
    expect(seenTo("api.stripe.com").some((entry) => entry.url.endsWith("/v1/customers"))).toBe(false);
    expect(await collectsTax("sk_live_key")).toBe(false);
    const asked = seenTo("api.stripe.com").filter((entry) => entry.url.endsWith("/v1/tax/settings"));
    expect(asked).toHaveLength(1);
  });

  it("sells without tax when Stripe cannot say whether tax is on", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings(null);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const started = await startCheckout("ada", STANDARD);

    expect(started.mode).toBe("stripe");
    expect(sessionBody().get("automatic_tax[enabled]")).toBeNull();
    expect(logged).toHaveBeenCalledWith("stripe tax check failed", "Stripe is down");
  });

  it("never asks Stripe about tax when STRIPE_TAX is off", async () => {
    process.env.STRIPE_TAX = "off";
    await cartWithTee();
    stripeCheckout();

    await startCheckout("ada", STANDARD);

    expect(seenTo("api.stripe.com").some((entry) => entry.url.includes("/tax/"))).toBe(false);
    expect(sessionBody().get("automatic_tax[enabled]")).toBeNull();
  });
});
