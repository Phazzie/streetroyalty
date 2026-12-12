import { delay, http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "./cart.server.ts";
import { generateMockup, publishDesign } from "./designs.server.ts";
import { FALLBACK, withPublicErrors } from "../errors.ts";
import {
  CHECKOUT_LATE_MESSAGE,
  TAX_UNKNOWN_MESSAGE,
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

describe("what the shopper reads when checkout fails", () => {
  const begin = (deadlineMs?: number) =>
    withPublicErrors("checkout", FALLBACK.checkout, () => startCheckout("ada", STANDARD, { deadlineMs }));

  it("says checkout didn't start when Stripe answers an HTML error page, and undoes the draft and order", async () => {
    await cartWithTee();
    server.use(http.post(STRIPE, () => new HttpResponse("<html>502 Bad Gateway</html>", { status: 502 })));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(begin()).rejects.toMatchObject({ name: "PublicError", message: FALLBACK.checkout });

    const [draft] = [...printful.orders.values()];
    expect(draft?.status).toBe("canceled");
    const sql = await getSql();
    expect(await sql`select status from orders`).toEqual([{ status: "canceled" }]);
  });

  it("logs a draft that won't cancel, with the order id, and still tells the shopper in plain words", async () => {
    await cartWithTee();
    server.use(
      http.post(STRIPE, () => HttpResponse.json({ error: { message: "Invalid API Key" } }, { status: 401 })),
      http.delete("https://api.printful.com/v2/orders/:id", () => HttpResponse.json({ error: { message: "nope" } }, { status: 500 })),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const thrown = await begin().catch((error: unknown) => error);

    expect(thrown).toMatchObject({ name: "PublicError", message: FALLBACK.checkout });
    const sql = await getSql();
    const [row] = await sql<{ id: string; status: string }>`select id, status from orders`;
    expect(row?.status).toBe("canceled");
    expect(logged).toHaveBeenCalledWith(
      "[checkout] draft cancel failed",
      expect.objectContaining({ orderId: row?.id, message: "nope" }),
    );
    // The reason the start failed is what was logged for the shopper's answer, not the cancel's.
    expect(logged).toHaveBeenCalledWith("[checkout]", expect.objectContaining({ name: "StripeError", reason: "Invalid API Key" }));
  });

  it("never names a setting to the shopper when the public address is missing", async () => {
    await cartWithTee();
    process.env.APP_PUBLIC_URL = "http://192.168.1.20:8080";
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const thrown = await begin().catch((error: unknown) => error);

    expect(thrown).toMatchObject({ message: FALLBACK.checkout });
    expect(String((thrown as Error).message)).not.toMatch(/APP_PUBLIC_URL/);
  });

  it("stops a start whose draft came back past the deadline before any order or page", async () => {
    await cartWithTee();
    stripeCheckout();
    server.use(
      http.post("https://api.printful.com/v2/orders", async () => {
        await delay(250);
        return HttpResponse.json({ data: { id: 999, status: "draft" } });
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(begin(100)).rejects.toMatchObject({ message: CHECKOUT_LATE_MESSAGE });

    await vi.waitFor(() =>
      expect(seenTo("api.printful.com").some((call) => call.method === "DELETE" && call.url.endsWith("/v2/orders/999"))).toBe(true),
    );
    const sql = await getSql();
    expect(await sql`select id from orders`).toEqual([]);
    expect(seenTo("api.stripe.com").filter((call) => call.url === STRIPE)).toEqual([]);
  });

  it("answers within its deadline, and the start it gave up on closes its own page and draft", async () => {
    await cartWithTee();
    server.use(
      http.post(STRIPE, async () => {
        await delay(250);
        return HttpResponse.json({ id: "cs_live_slow", url: "https://checkout.stripe.com/c/pay/cs_live_slow" });
      }),
      http.post(`${STRIPE}/:id/expire`, () => HttpResponse.json({ id: "cs_live_slow", status: "expired" })),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const started = Date.now();

    await expect(begin(100)).rejects.toMatchObject({ name: "PublicError", message: CHECKOUT_LATE_MESSAGE });
    expect(Date.now() - started).toBeLessThan(250);

    const sql = await getSql();
    await vi.waitFor(async () => {
      expect(await sql`select status, checkout_url from orders`).toEqual([{ status: "canceled", checkout_url: null }]);
      expect([...printful.orders.values()][0]?.status).toBe("canceled");
    });
    expect(seenTo("api.stripe.com").some((entry) => entry.url.endsWith("/cs_live_slow/expire"))).toBe(true);
  });
  it("closes its own page and draft when the deadline passes while it publishes the page", async () => {
    await cartWithTee();
    server.use(
      http.post(STRIPE, () => HttpResponse.json({ id: "cs_live_late", url: "https://checkout.stripe.com/c/pay/cs_live_late" })),
      http.post(`${STRIPE}/:id/expire`, () => HttpResponse.json({ id: "cs_live_late", status: "expired" })),
    );
    const sql = await getSql();
    // Publishing the page is the last write; make it outlast the deadline.
    await sql.query(`create or replace function slow_publish() returns trigger as $$
      begin perform pg_sleep(0.4); return new; end $$ language plpgsql`);
    await sql.query(`create trigger slow_publish before update of checkout_url on orders
      for each row when (new.checkout_url is not null) execute function slow_publish()`);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      await expect(begin(200)).rejects.toMatchObject({ name: "PublicError", message: CHECKOUT_LATE_MESSAGE });
      await vi.waitFor(async () => {
        expect(await sql`select status, checkout_url from orders`).toEqual([{ status: "canceled", checkout_url: null }]);
        expect([...printful.orders.values()][0]?.status).toBe("canceled");
      });
      expect(seenTo("api.stripe.com").some((entry) => entry.url.endsWith("/cs_live_late/expire"))).toBe(true);
    } finally {
      await sql.query("drop trigger if exists slow_publish on orders");
      await sql.query("drop function if exists slow_publish()");
    }
  });
});

describe("one payable Stripe page per bag and per account", () => {
  const EXPRESS = { recipient: RECIPIENT, shippingMethod: "EXPRESS" };
  const ALREADY_PAID = "Your last checkout for this bag already went through. Check Orders before paying again.";
  const TRY_AGAIN = "Checkout didn't start. Try again in a moment.";
  const STILL_PAYING = "A payment from your last checkout is still going through. Give it a minute, then refresh.";

  /** Stripe as the app sees it: each new page gets its own id, and remembers whether it was closed or paid. */
  function stripePages(refuse: Record<string, "complete" | "open"> = {}) {
    let next = 0;
    const pages = new Map<string, "open" | "complete" | "expired">();
    server.use(
      http.post(STRIPE, () => {
        next += 1;
        const id = `cs_live_${next}`;
        pages.set(id, "open");
        return HttpResponse.json({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
      }),
      http.post(`${STRIPE}/:id/expire`, ({ params }) => {
        const id = String(params.id);
        const said = refuse[id];
        if (said) {
          pages.set(id, said);
          return HttpResponse.json({ error: { message: "This session is not open." } }, { status: 400 });
        }
        pages.set(id, "expired");
        return HttpResponse.json({ id, status: "expired" });
      }),
      http.get(`${STRIPE}/:id`, ({ params }) =>
        HttpResponse.json({ id: String(params.id), status: pages.get(String(params.id)) }),
      ),
    );
    return pages;
  }

  function withExpress() {
    server.use(
      http.post("https://api.printful.com/v2/shipping-rates", () =>
        HttpResponse.json({
          data: [
            { shipping: "STANDARD", shipping_method_name: "Flat Rate", rate: "4.75", currency: "USD" },
            { shipping: "EXPRESS", shipping_method_name: "Express", rate: "9.50", currency: "USD" },
          ],
        }),
      ),
    );
  }

  const expireCalls = () =>
    seenTo("api.stripe.com").filter((call) => call.method === "POST" && call.url.endsWith("/expire"));

  async function holdRunsOut() {
    const sql = await getSql();
    await sql`update checkout_claims set created_at = now() - interval '31 minutes'`;
  }

  async function statuses() {
    const sql = await getSql();
    return sql<{ status: string; payment_session_id: string | null }>`
      select status, payment_session_id from orders order by created_at
    `;
  }

  it("asks Stripe to close the page 31 minutes out and remembers when", async () => {
    await cartWithTee();
    stripePages();
    const before = Date.now();
    const { orderId } = await startCheckout("ada", STANDARD);
    const closes = new Date(String((await order(orderId))?.payment_expires_at)).getTime();
    expect(closes).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000 + 31 * 60 * 1000);
    expect(closes).toBeLessThanOrEqual(Date.now() + 31 * 60 * 1000);
    const sent = await formBody("api.stripe.com");
    expect(sent.get("payment_intent_data[metadata][order_id]")).toBe(orderId);
    expect(sent.get("payment_method_types[0]")).toBe("card");
  });

  it("closes the old page when the cart hold runs out, cancels its order and draft, and opens a new one", async () => {
    await cartWithTee();
    const pages = stripePages();
    const first = await startCheckout("ada", STANDARD);
    await holdRunsOut();

    const second = await startCheckout("ada", STANDARD);

    expect(second.orderId).not.toBe(first.orderId);
    expect(expireCalls()).toHaveLength(1);
    expect(pages.get("cs_live_1")).toBe("expired");
    expect(await order(first.orderId)).toMatchObject({ status: "canceled" });
    expect(await order(second.orderId)).toMatchObject({ status: "awaiting_payment", payment_session_id: "cs_live_2" });
    expect(printful.canceled).toHaveLength(1);
    expect(printful.orders.size).toBe(2);
  });

  it("closes the old page once Stripe's own clock has closed it, even inside the hold", async () => {
    await cartWithTee();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    const sql = await getSql();
    await sql`update orders set payment_expires_at = now() - interval '1 second' where id = ${first.orderId}`;

    const second = await startCheckout("ada", STANDARD);

    expect(second.orderId).not.toBe(first.orderId);
    expect(expireCalls()).toHaveLength(1);
    expect(await order(first.orderId)).toMatchObject({ status: "canceled" });
  });

  it.each([
    ["Stripe says the old page was paid", { cs_live_1: "complete" as const }, ALREADY_PAID],
    ["Stripe says the old page is still open", { cs_live_1: "open" as const }, TRY_AGAIN],
  ])("makes no second order, draft or page when %s", async (_what, refuse, sentence) => {
    await cartWithTee();
    stripePages(refuse);
    const first = await startCheckout("ada", STANDARD);
    await holdRunsOut();

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(sentence);

    expect(await statuses()).toEqual([{ status: "awaiting_payment", payment_session_id: "cs_live_1" }]);
    expect(printful.orders.size).toBe(1);
    expect(printful.canceled).toEqual([]);
    expect(seenTo("api.stripe.com").filter((call) => call.method === "POST" && call.url === STRIPE)).toHaveLength(1);
    expect((await order(first.orderId))?.status).toBe("awaiting_payment");
  });

  it("keeps the claim when Stripe can't be reached to close the old page", async () => {
    await cartWithTee();
    stripePages();
    await startCheckout("ada", STANDARD);
    await holdRunsOut();
    server.use(
      http.post(`${STRIPE}/:id/expire`, () =>
        HttpResponse.json({ error: { message: "Stripe is down" } }, { status: 500 }),
      ),
    );

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(TRY_AGAIN);

    expect(printful.orders.size).toBe(1);
    expect(await statuses()).toHaveLength(1);
  });

  /** Printful canceled the unpaid draft: the order is canceled, but its Stripe page was never closed. */
  async function printfulCanceled(orderId: string) {
    const sql = await getSql();
    await sql`update orders set status = 'canceled' where id = ${orderId}`;
  }

  it("closes the live page of an order Printful canceled before the same bag checks out again", async () => {
    await cartWithTee();
    const pages = stripePages();
    const first = await startCheckout("ada", STANDARD);
    await printfulCanceled(first.orderId);

    const second = await startCheckout("ada", STANDARD);

    expect(second.orderId).not.toBe(first.orderId);
    expect(pages.get("cs_live_1")).toBe("expired");
    expect(expireCalls()).toHaveLength(1);
    expect(printful.orders.size).toBe(2);
    // Printful's own cancel already let go of the draft; this close does not touch it.
    expect(printful.canceled).toEqual([]);
  });

  it("closes the live page of an order Printful canceled before another bag checks out", async () => {
    await cartWithTee();
    withExpress();
    const pages = stripePages();
    const first = await startCheckout("ada", STANDARD);
    await printfulCanceled(first.orderId);

    await startCheckout("ada", EXPRESS);

    expect(pages.get("cs_live_1")).toBe("expired");
  });

  it.each([
    ["Stripe says it was paid", { cs_live_1: "complete" as const }, ALREADY_PAID],
    ["Stripe says it is still open", { cs_live_1: "open" as const }, TRY_AGAIN],
  ])("refuses to retake a canceled order's claim when %s", async (_what, refuse, sentence) => {
    await cartWithTee();
    stripePages(refuse);
    const first = await startCheckout("ada", STANDARD);
    await printfulCanceled(first.orderId);

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(sentence);

    expect(printful.orders.size).toBe(1);
  });

  it("refuses to retake a canceled order's claim while Stripe can't be reached", async () => {
    await cartWithTee();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    await printfulCanceled(first.orderId);
    server.use(http.post(`${STRIPE}/:id/expire`, () => HttpResponse.json({}, { status: 502 })));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(TRY_AGAIN);
    expect(printful.orders.size).toBe(1);
  });

  it("asks Stripe about a closed page only once", async () => {
    await cartWithTee();
    withExpress();
    stripePages();
    await startCheckout("ada", STANDARD);
    await startCheckout("ada", EXPRESS);
    expect(expireCalls()).toHaveLength(1);

    // Back to the first bag: its order was canceled by our own close, which already shut the page.
    await startCheckout("ada", STANDARD);
    expect(expireCalls().map((call) => call.url.split("/").at(-2))).toEqual(["cs_live_1", "cs_live_2"]);
  });

  it("hands back no link when a newer checkout closed this page before it was published", async () => {
    await cartWithTee();
    stripePages();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sql = await getSql();
    // Stands in for another tab's close landing between storing the session and publishing its link.
    await sql.query(`create function close_on_store() returns trigger language plpgsql as $$
      begin
        if new.payment_session_id is not null and old.payment_session_id is null then new.status := 'canceled'; end if;
        return new;
      end $$`);
    await sql.query(`create trigger close_on_store before update on orders
      for each row execute function close_on_store()`);
    try {
      await expect(startCheckout("ada", STANDARD)).rejects.toThrow(TRY_AGAIN);
    } finally {
      await sql.query("drop trigger close_on_store on orders");
      await sql.query("drop function close_on_store()");
    }
    expect(await statuses()).toEqual([{ status: "canceled", payment_session_id: "cs_live_1" }]);
    expect((await sql<{ checkout_url: string | null }>`select checkout_url from orders`)[0]?.checkout_url).toBeNull();
  });

  it("closes the first page before a second checkout with another shipping method opens a draft", async () => {
    await cartWithTee();
    withExpress();
    const pages = stripePages();
    const first = await startCheckout("ada", STANDARD);

    const second = await startCheckout("ada", EXPRESS);

    expect(pages.get("cs_live_1")).toBe("expired");
    expect(await order(first.orderId)).toMatchObject({ status: "canceled" });
    expect(await order(second.orderId)).toMatchObject({ status: "awaiting_payment", payment_session_id: "cs_live_2" });
    const printfulCalls = seenTo("api.printful.com");
    const canceledAt = printfulCalls.findIndex((call) => call.method === "DELETE");
    const drafts = printfulCalls.flatMap((call, index) =>
      call.method === "POST" && call.url.endsWith("/v2/orders") ? [index] : [],
    );
    expect(canceledAt).toBeGreaterThan(drafts[0] ?? Infinity);
    expect(canceledAt).toBeLessThan(drafts[1] ?? -1);
    expect([...pages.values()].filter((state) => state === "open")).toHaveLength(1);
  });

  it("refuses a second checkout before any draft when the first page was already paid", async () => {
    await cartWithTee();
    withExpress();
    stripePages({ cs_live_1: "complete" });
    await startCheckout("ada", STANDARD);

    await expect(startCheckout("ada", EXPRESS)).rejects.toThrow(STILL_PAYING);

    expect(printful.orders.size).toBe(1);
    expect(await statuses()).toEqual([{ status: "awaiting_payment", payment_session_id: "cs_live_1" }]);
    // The refused start let go of its own claim, so a retry is not stuck behind it.
    const sql = await getSql();
    expect(await sql`select order_id from checkout_claims`).toHaveLength(1);
  });

  it("lets the newest start win while an older one is held at Stripe, however long, and the older closes its own page", async () => {
    await cartWithTee();
    withExpress();
    const pages = stripePages();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // Hold the older start just before Stripe makes its page: its order exists, with no page yet.
    let reached: () => void = () => undefined;
    const atStripe = new Promise<void>((resolve) => (reached = resolve));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held = false;
    server.use(
      http.post(STRIPE, async () => {
        const id = `cs_live_${pages.size + 1}`;
        pages.set(id, "open");
        if (!held) {
          held = true;
          reached();
          await gate;
        }
        return HttpResponse.json({ id, url: `https://checkout.stripe.com/c/pay/${id}` });
      }),
    );

    const older = startCheckout("ada", STANDARD).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await atStripe;
    // The older start has been stuck for longer than any time limit could allow for.
    const sql = await getSql();
    await sql`update orders set created_at = now() - interval '10 minutes'`;
    const newer = await startCheckout("ada", EXPRESS);
    release();
    const lost = await older;

    expect(lost.ok).toBe(false);
    expect(lost.ok ? "" : String(lost.error)).toContain(TRY_AGAIN);
    expect(pages.get("cs_live_1")).toBe("expired");
    const open = [...pages].filter(([, state]) => state === "open").map(([id]) => id);
    expect(open).toEqual(["cs_live_2"]);
    expect(await order(newer.orderId)).toMatchObject({ status: "awaiting_payment", payment_session_id: "cs_live_2" });
    expect((await statuses()).filter((row) => row.status === "awaiting_payment")).toHaveLength(1);
    expect((await sql<{ checkout_url: string | null }>`select checkout_url from orders where payment_session_id = 'cs_live_1'`)[0]?.checkout_url).toBeNull();
  });

  describe("an older start that resumes after a newer one published", () => {
    /**
     * Stands in for a newer start that took the fence and published while the older one was
     * paused. Fires on the older start's own fence write: on its bump ("bump") or on its
     * still-holding check ("check"), and moves the fence to 3, the number the newer order holds.
     */
    async function newerStartLandsOn(moment: "bump" | "check") {
      const sql = await getSql();
      await sql`update orders set fence_gen = 3`;
      const when = moment === "bump" ? "new.gen <> old.gen" : "new.gen = old.gen";
      await sql.query(`create function newer_start() returns trigger language plpgsql as $$
        begin
          if pg_trigger_depth() = 1 and ${when} then
            update checkout_fences set gen = 3 where user_id = new.user_id;
          end if;
          return null;
        end $$`);
      await sql.query(`create trigger newer_start after update on checkout_fences
        for each row execute function newer_start()`);
    }

    async function dropTrigger() {
      const sql = await getSql();
      await sql.query("drop trigger newer_start on checkout_fences");
      await sql.query("drop function newer_start()");
    }

    it("never closes the newer page, and gives up before any draft once it sees it lost", async () => {
      await cartWithTee();
      withExpress();
      const pages = stripePages();
      const newer = await startCheckout("ada", EXPRESS);
      await newerStartLandsOn("bump");
      try {
        await expect(startCheckout("ada", STANDARD)).rejects.toThrow(TRY_AGAIN);
      } finally {
        await dropTrigger();
      }

      expect(pages.get("cs_live_1")).toBe("open");
      expect([...pages.values()].filter((state) => state === "open")).toHaveLength(1);
      expect(expireCalls()).toEqual([]);
      expect(printful.orders.size).toBe(1);
      expect(await order(newer.orderId)).toMatchObject({ status: "awaiting_payment", checkout_url: newer.mode === "stripe" ? newer.url : "" });
    });

    it("never closes the newer page even when the newer start lands just after its check", async () => {
      await cartWithTee();
      withExpress();
      const pages = stripePages();
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const newer = await startCheckout("ada", EXPRESS);
      await newerStartLandsOn("check");
      try {
        await expect(startCheckout("ada", STANDARD)).rejects.toThrow(TRY_AGAIN);
      } finally {
        await dropTrigger();
      }

      expect(pages.get("cs_live_1")).toBe("open");
      // The older start made its own page, failed to publish it, and closed it.
      expect(pages.get("cs_live_2")).toBe("expired");
      expect([...pages.values()].filter((state) => state === "open")).toHaveLength(1);
      expect(await order(newer.orderId)).toMatchObject({ status: "awaiting_payment" });
    });
  });

  it("keeps one counter per account, made on first use and bumped by every start", async () => {
    await cartWithTee();
    withExpress();
    stripePages();
    const sql = await getSql();
    const gen = async () => (await sql<{ gen: number }>`select gen from checkout_fences where user_id = 'ada'`)[0]?.gen;
    expect(await gen()).toBeUndefined();
    await startCheckout("ada", STANDARD);
    expect(await gen()).toBe(1);
    await startCheckout("ada", EXPRESS);
    expect(await gen()).toBe(2);
    // A replay of the same bag is not a new start.
    await startCheckout("ada", EXPRESS);
    expect(await gen()).toBe(2);
  });

  it("closes a published page whose order Printful moved to canceled or failed before a newer start publishes", async () => {
    await cartWithTee();
    withExpress();
    const pages = stripePages();
    const first = await startCheckout("ada", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'failed' where id = ${first.orderId}`;

    const second = await startCheckout("ada", EXPRESS);

    expect(pages.get("cs_live_1")).toBe("expired");
    expect([...pages].filter(([, state]) => state === "open").map(([id]) => id)).toEqual(["cs_live_2"]);
    expect(await order(second.orderId)).toMatchObject({ status: "awaiting_payment" });
  });

  it.each(["paid", "submitted", "failed", "needs_review"])(
    "refuses a new page for a bag whose last order is %s and not yet dealt with",
    async (status) => {
      await cartWithTee();
      stripePages();
      const first = await startCheckout("ada", STANDARD);
      const sql = await getSql();
      await sql`update orders set status = ${status}, payment_status = 'paid' where id = ${first.orderId}`;

      await expect(startCheckout("ada", STANDARD)).rejects.toThrow(ALREADY_PAID);

      expect(printful.orders.size).toBe(1);
      expect(seenTo("api.stripe.com").filter((call) => call.method === "POST" && call.url === STRIPE)).toHaveLength(1);
    },
  );

  it.each(["failed", "needs_review"])(
    "lets the same bag check out again once the page is closed, when the order is %s but was never paid",
    async (status) => {
      await cartWithTee();
      const pages = stripePages();
      const first = await startCheckout("ada", STANDARD);
      // Printful reported the draft failed while the buyer had not paid yet.
      const sql = await getSql();
      await sql`update orders set status = ${status} where id = ${first.orderId}`;

      const second = await startCheckout("ada", STANDARD);

      expect(second.orderId).not.toBe(first.orderId);
      expect(pages.get("cs_live_1")).toBe("expired");
      expect(await order(first.orderId)).toMatchObject({ status, payment_status: "unpaid" });
    },
  );

  it("still refuses the same bag when its failed order was paid", async () => {
    await cartWithTee();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'failed', payment_status = 'paid' where id = ${first.orderId}`;
    await holdRunsOut();

    await expect(startCheckout("ada", STANDARD)).rejects.toThrow(ALREADY_PAID);
    expect(printful.orders.size).toBe(1);
  });

  it("closes the live page of a failed, never-paid order before another bag checks out", async () => {
    await cartWithTee();
    withExpress();
    const pages = stripePages();
    const first = await startCheckout("ada", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'failed' where id = ${first.orderId}`;

    await startCheckout("ada", EXPRESS);

    expect(pages.get("cs_live_1")).toBe("expired");
  });

  it("opens a new page for the same bag once the shop has dealt with the failed order", async () => {
    await cartWithTee();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'failed', payment_status = 'paid', shop_handled_at = now() where id = ${first.orderId}`;

    const second = await startCheckout("ada", STANDARD);

    expect(second.orderId).not.toBe(first.orderId);
  });

  it.each([
    ["Stripe has no such session", () => server.use(http.post(`${STRIPE}/:id/expire`, () => HttpResponse.json({ error: { message: "No such checkout.session" } }, { status: 404 })))],
    ["the page was made with test keys before the shop went live", async () => {
      const sql = await getSql();
      await sql`update orders set payment_session_id = 'cs_test_old'`;
    }],
  ])("treats an old page as closed when %s, for the same bag and for another", async (_what, arrange) => {
    await cartWithTee();
    withExpress();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    await arrange();
    await holdRunsOut();

    // The same bag: the claim path.
    const second = await startCheckout("ada", STANDARD);
    expect(await order(first.orderId)).toMatchObject({ status: "canceled" });
    expect(printful.canceled).toHaveLength(1);

    // Another bag: the close-other path, with the page the first retry opened.
    await arrange();
    const third = await startCheckout("ada", EXPRESS);
    expect(await order(second.orderId)).toMatchObject({ status: "canceled" });
    expect(await order(third.orderId)).toMatchObject({ status: "awaiting_payment" });
    expect(printful.canceled).toHaveLength(2);
    // A test-mode page is never sent to Stripe with the live key.
    expect(expireCalls().filter((call) => call.url.includes("cs_test_"))).toEqual([]);
  });

  it("never cancels an old order when Stripe answers with a server error", async () => {
    await cartWithTee();
    withExpress();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    server.use(http.post(`${STRIPE}/:id/expire`, () => HttpResponse.json({}, { status: 503 })));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(startCheckout("ada", EXPRESS)).rejects.toThrow(TRY_AGAIN);

    expect(await order(first.orderId)).toMatchObject({ status: "awaiting_payment" });
    expect(printful.orders.size).toBe(1);
  });

  describe("orders made before Stripe pages had a closing time", () => {
    async function madeBefore(orderId: string, age: string) {
      const sql = await getSql();
      await sql`
        update orders set payment_expires_at = null, created_at = now() - ${age}::interval where id = ${orderId}
      `;
    }

    it("closes one made within 24 hours before another checkout opens, and leaves an older one", async () => {
      await cartWithTee();
      withExpress();
      const pages = stripePages();
      const recent = await startCheckout("ada", STANDARD);
      await madeBefore(recent.orderId, "23 hours");
      await startCheckout("ada", EXPRESS);
      expect(pages.get("cs_live_1")).toBe("expired");
      expect(await order(recent.orderId)).toMatchObject({ status: "canceled" });

      const sql = await getSql();
      const [latest] = await sql<{ id: string }>`select id from orders where status = 'awaiting_payment'`;
      await madeBefore(String(latest?.id), "25 hours");
      await sql`delete from checkout_claims`;
      await startCheckout("ada", STANDARD);
      expect(pages.get("cs_live_2")).toBe("open");
    });

    it("closes one whose cart hold ran out before the same bag checks out again", async () => {
      await cartWithTee();
      const pages = stripePages();
      const first = await startCheckout("ada", STANDARD);
      await madeBefore(first.orderId, "40 minutes");
      await holdRunsOut();

      const second = await startCheckout("ada", STANDARD);

      expect(second.orderId).not.toBe(first.orderId);
      expect(pages.get("cs_live_1")).toBe("expired");
      expect(await order(first.orderId)).toMatchObject({ status: "canceled" });
    });
  });

  it("lets go of the draft only when its own close canceled the order", async () => {
    await cartWithTee();
    stripePages();
    const first = await startCheckout("ada", STANDARD);
    await holdRunsOut();
    // Something else (an expiry webhook, say) canceled the order while Stripe was closing the page.
    server.use(
      http.post(`${STRIPE}/:id/expire`, async ({ params }) => {
        const sql = await getSql();
        await sql`update orders set status = 'canceled' where id = ${first.orderId}`;
        return HttpResponse.json({ id: String(params.id), status: "expired" });
      }),
    );

    const second = await startCheckout("ada", STANDARD);

    expect(second.orderId).not.toBe(first.orderId);
    expect(printful.canceled).toEqual([]);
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

  it("refuses checkout before any draft when Stripe can't say whether tax is on", async () => {
    await cartWithTee();
    stripeCheckout();
    taxSettings(null);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const thrown = await startCheckout("ada", STANDARD).catch((error: unknown) => error);

    expect(thrown).toMatchObject({ name: "PublicError", message: TAX_UNKNOWN_MESSAGE, status: 503 });
    const sql = await getSql();
    expect(await sql`select id from orders`).toEqual([]);
    expect(printful.orders.size).toBe(0);
    expect(seenTo("api.stripe.com").filter((entry) => entry.url === STRIPE)).toEqual([]);
    expect(logged).toHaveBeenCalledWith("[stripe-tax] lookup failed; checkout refused", expect.objectContaining({ status: 500 }));
  });

  it("sells without tax when the key may not read Stripe's tax setting, and says why in the log", async () => {
    await cartWithTee();
    stripeCheckout();
    server.use(
      http.get("https://api.stripe.com/v1/tax/settings", () =>
        HttpResponse.json(
          { error: { type: "invalid_request_error", message: "The provided key does not have the required permissions" } },
          { status: 403 },
        ),
      ),
    );
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const started = await startCheckout("ada", STANDARD);

    expect(started.mode).toBe("stripe");
    expect(sessionBody().get("automatic_tax[enabled]")).toBeNull();
    expect(logged).toHaveBeenCalledWith(
      "[stripe-tax] tax settings unreadable: key lacks permission; checkout runs without tax",
      expect.objectContaining({ status: 403 }),
    );
  });

  it("fails the checkout in plain words when Stripe can't place the address for tax", async () => {
    await cartWithTee();
    taxSettings("active");
    server.use(
      http.post(STRIPE, () =>
        HttpResponse.json(
          { error: { type: "invalid_request_error", code: "customer_tax_location_invalid", message: "Unrecognized location" } },
          { status: 400 },
        ),
      ),
    );
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await expect(startCheckout("ada", STANDARD)).rejects.toMatchObject({
      name: "PublicError",
      message: "We couldn't work out tax for that address. Check the street, city, state and ZIP.",
    });
    const [draft] = [...printful.orders.values()];
    expect(draft?.status).toBe("canceled");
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

describe("whether checkout adds tax", () => {
  const MINUTE = 60_000;
  const answer = (status: number, body: unknown) => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      calls.push(String(input));
      return Response.json(body, { status });
    }) as typeof fetch;
    return { calls, fetchImpl };
  };
  const remember = (active: boolean, ageMs: number) => {
    (globalThis as Record<string, unknown>).__srStripeTax = { key: "live_key".slice(-8), at: Date.now() - ageMs, active };
  };

  beforeEach(() => {
    delete process.env.STRIPE_TAX;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("never asks with STRIPE_TAX=off", async () => {
    process.env.STRIPE_TAX = "off";
    const stripe = answer(200, { status: "active" });
    expect(await collectsTax("sk_live_key", { fetchImpl: stripe.fetchImpl })).toBe(false);
    expect(stripe.calls).toEqual([]);
  });

  it("taxes once Stripe Tax is active", async () => {
    expect(await collectsTax("sk_live_key", { fetchImpl: answer(200, { status: "active" }).fetchImpl })).toBe(true);
  });

  it("sells without tax while Stripe Tax is pending, warning once a period in live mode", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const stripe = answer(200, { status: "pending" });
    expect(await collectsTax("sk_live_key", { fetchImpl: stripe.fetchImpl })).toBe(false);
    expect(await collectsTax("sk_live_key", { fetchImpl: stripe.fetchImpl })).toBe(false);
    expect(warned).toHaveBeenCalledTimes(1);
    expect(warned).toHaveBeenCalledWith("[stripe-tax] Stripe Tax is not active; live checkout runs without tax");
    warned.mockClear();
    expect(await collectsTax("sk_test_key", { live: false, fetchImpl: stripe.fetchImpl })).toBe(false);
    expect(warned).not.toHaveBeenCalled();
  });

  it("uses a reading from the last hour when Stripe can't be asked", async () => {
    remember(true, 10 * MINUTE);
    expect(await collectsTax("sk_live_key", { fetchImpl: answer(500, {}).fetchImpl })).toBe(true);
  });

  it("refuses with no reading, or one over an hour old", async () => {
    await expect(collectsTax("sk_live_key", { fetchImpl: answer(503, {}).fetchImpl })).rejects.toMatchObject({
      name: "PublicError",
      message: TAX_UNKNOWN_MESSAGE,
      status: 503,
    });
    remember(true, 120 * MINUTE);
    await expect(collectsTax("sk_live_key", { fetchImpl: answer(500, {}).fetchImpl })).rejects.toMatchObject({ status: 503 });
  });

  it("refuses when a 401 or 403 is someone else's page, not Stripe's", async () => {
    for (const status of [401, 403]) {
      const page = (async () => new Response("<html>Access denied</html>", { status })) as typeof fetch;
      await expect(collectsTax("sk_live_key", { fetchImpl: page })).rejects.toMatchObject({ status: 503 });
    }
  });

  it("refuses when Stripe still says slow down after the retry", async () => {
    const stripe = answer(429, { error: { message: "Too many requests" } });
    await expect(collectsTax("sk_live_key", { fetchImpl: stripe.fetchImpl })).rejects.toMatchObject({ status: 503 });
    expect(stripe.calls).toHaveLength(2);
  });

  it("sells without tax, and logs it, when Stripe refuses the read as a bad request", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await collectsTax("sk_live_key", { fetchImpl: answer(400, { error: { type: "invalid_request_error", message: "Bad request" } }).fetchImpl })).toBe(false);
    expect(logged).toHaveBeenCalledWith("[stripe-tax] lookup refused; checkout runs without tax", expect.objectContaining({ status: 400 }));
  });

  it("sells without tax when the key may not read the setting", async () => {
    remember(true, 120 * MINUTE);
    expect(await collectsTax("sk_live_key", { fetchImpl: answer(401, { error: { type: "invalid_request_error", message: "Invalid API Key" } }).fetchImpl })).toBe(false);
  });
});
