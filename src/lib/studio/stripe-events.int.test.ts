import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "./cart.server.ts";
import {
  listOrders,
  receiveStripeWebhook,
  startCheckout,
  syncStripeReturn,
} from "./orders.server.ts";
import { listShopOrders, retryFulfillment } from "./shop-orders.server.ts";
import { truncateAll } from "../../test/db.ts";
import { PRINTFUL_TEE, fakePrintful } from "../../test/msw/printful.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { RECIPIENT, seedCatalogPiece, seedDesign, seedUser } from "../../test/seed.ts";
import {
  STRIPE_WEBHOOK_SECRET,
  stripeChargeEvent,
  stripeDisputeEvent,
  stripeSessionEvent,
  type SignedWebhook,
} from "../../test/webhooks.ts";

/**
 * Refunds, disputes and closed pages, live mode, through the database. Stripe and Printful
 * are stood in for at the network; every event is signed the way Stripe signs it.
 */

const STRIPE = "https://api.stripe.com/v1/checkout/sessions";
const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };
// 13.95 wholesale at the default 2.2 markup, plus 4.75 shipping.
const TOTAL = 3100 + 475;

let printful: ReturnType<typeof fakePrintful>;

async function started() {
  await seedUser("ada", "ada@example.com");
  await seedCatalogPiece();
  const design = await seedDesign("ada", PRINTFUL_TEE);
  await addToCart("ada", design.id, PRINTFUL_TEE.variantId);
  server.use(
    http.post(STRIPE, () =>
      HttpResponse.json({ id: "cs_live_1", url: "https://checkout.stripe.com/c/pay/cs_live_1" }),
    ),
  );
  return startCheckout("ada", STANDARD);
}

async function order(orderId: string) {
  const sql = await getSql();
  const rows = await sql<Record<string, unknown>>`select * from orders where id = ${orderId}`;
  return rows[0];
}

async function claims() {
  const sql = await getSql();
  return sql<{ order_id: string }>`select order_id from checkout_claims`;
}

async function recorded(id: string) {
  const sql = await getSql();
  return (await sql`select id from webhook_events where id = ${id}`).length === 1;
}

const send = (event: SignedWebhook) => receiveStripeWebhook(event.raw, event.signature);

function paidEvent(orderId: string, id = "evt_paid") {
  return stripeSessionEvent({
    id,
    type: "checkout.session.completed",
    sessionId: "cs_live_1",
    orderId,
    paymentStatus: "paid",
    amountCents: TOTAL,
    paymentIntentId: "pi_1",
    livemode: true,
  });
}

function refund(
  id: string,
  refunded: number,
  input: Partial<Parameters<typeof stripeChargeEvent>[0]> = {},
) {
  return stripeChargeEvent({
    id,
    paymentIntentId: "pi_1",
    amountCents: TOTAL,
    amountRefundedCents: refunded,
    livemode: true,
    ...input,
  });
}

async function setStatus(orderId: string, status: string) {
  const sql = await getSql();
  await sql`update orders set status = ${status}, payment_status = 'paid' where id = ${orderId}`;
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
  process.env.STRIPE_TAX = "off";
  printful = fakePrintful();
});

describe("a Stripe page that closed unpaid", () => {
  it.each(["checkout.session.expired", "checkout.session.async_payment_failed"])(
    "%s cancels the order, frees its claim, cancels its draft once, and a repeat changes nothing",
    async (type) => {
      const { orderId } = await started();
      expect(await claims()).toHaveLength(1);
      const event = stripeSessionEvent({
        id: "evt_x",
        type,
        sessionId: "cs_live_1",
        orderId,
        livemode: true,
      });

      expect((await send(event)).body).toEqual({ ok: true, orderId, action: "canceled" });
      expect(await order(orderId)).toMatchObject({ status: "canceled", payment_status: "unpaid" });
      expect(await claims()).toEqual([]);
      expect(printful.canceled).toHaveLength(1);
      expect(await recorded("evt_x")).toBe(true);

      expect((await send(event)).body).toEqual({ duplicate: true });
      const again = stripeSessionEvent({
        id: "evt_y",
        type,
        sessionId: "cs_live_1",
        orderId,
        livemode: true,
      });
      expect((await send(again)).body).toMatchObject({ action: "unchanged" });
      expect(printful.canceled).toHaveLength(1);
    },
  );

  it("leaves a paid order, and an order whose page is a different one, alone", async () => {
    const { orderId } = await started();
    const other = stripeSessionEvent({
      id: "evt_o",
      type: "checkout.session.expired",
      sessionId: "cs_live_old",
      orderId,
      livemode: true,
    });
    expect((await send(other)).body).toMatchObject({ action: "unchanged" });
    expect((await order(orderId))?.status).toBe("awaiting_payment");

    await send(paidEvent(orderId));
    expect((await order(orderId))?.status).toBe("submitted");
    const late = stripeSessionEvent({
      id: "evt_e",
      type: "checkout.session.expired",
      sessionId: "cs_live_1",
      orderId,
      livemode: true,
    });
    expect((await send(late)).body).toMatchObject({ action: "unchanged" });
    expect(await order(orderId)).toMatchObject({ status: "submitted", payment_status: "paid" });
    expect(printful.canceled).toEqual([]);
  });

  it("holds a late payment for an order its closed page canceled, prints nothing and keeps the cart", async () => {
    const { orderId } = await started();
    await send(
      stripeSessionEvent({
        id: "evt_e",
        type: "checkout.session.expired",
        sessionId: "cs_live_1",
        orderId,
        livemode: true,
      }),
    );

    expect((await send(paidEvent(orderId))).body).toEqual({ ok: false, reason: "canceled" });

    const row = await order(orderId);
    expect(row).toMatchObject({
      status: "needs_review",
      payment_status: "paid",
      payment_intent_id: "pi_1",
    });
    expect(String(row?.failure_reason)).toMatch(/Refund the charge in Stripe/);
    expect(printful.confirms).toEqual([]);
    expect(await listCart("ada")).toHaveLength(1);
  });
});

describe("a paid order keeps its payment", () => {
  it("from the webhook and from the buyer's return", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));
    expect((await order(orderId))?.payment_intent_id).toBe("pi_1");

    const sql = await getSql();
    await sql`update orders set payment_intent_id = null where id = ${orderId}`;
    server.use(
      http.get(`${STRIPE}/:id`, () =>
        HttpResponse.json({
          id: "cs_live_1",
          status: "complete",
          payment_status: "paid",
          amount_total: TOTAL,
          metadata: { order_id: orderId },
          payment_intent: "pi_back",
        }),
      ),
    );
    await syncStripeReturn("ada", "cs_live_1");
    expect((await order(orderId))?.payment_intent_id).toBe("pi_back");
  });
});

describe("refunds", () => {
  it("records a full refund on a delivered order and shows it to the buyer, status unchanged", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));
    await setStatus(orderId, "delivered");

    expect((await send(refund("evt_r", TOTAL, { orderId }))).body).toEqual({
      ok: true,
      orderId,
      action: "refund",
    });

    const row = await order(orderId);
    expect(row).toMatchObject({
      status: "delivered",
      refunded_cents: TOTAL,
      charged_cents: TOTAL,
      shop_handled_at: null,
    });
    expect(row?.refunded_at).toBeTruthy();
    expect((await listOrders("ada"))[0]?.refundedCents).toBe(TOTAL);
  });

  it("takes a failed order refunded in full off the printer and the shop's rail", async () => {
    await seedUser("boss", "boss@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "boss@example.com";
    const { orderId } = await started();
    await send(paidEvent(orderId));
    await setStatus(orderId, "failed");

    await send(refund("evt_r", TOTAL, { orderId }));

    expect((await order(orderId))?.shop_handled_at).toBeTruthy();
    await expect(retryFulfillment("boss", orderId)).rejects.toThrow(/marked handled/);
    expect((await listShopOrders("boss")).stuck).toEqual([]);
  });

  it("keeps a submitted order refunded in full on the board, not marked handled", async () => {
    await seedUser("boss", "boss@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "boss@example.com";
    const { orderId } = await started();
    await send(paidEvent(orderId));

    await send(refund("evt_r", TOTAL, { orderId }));

    expect(await order(orderId)).toMatchObject({
      status: "submitted",
      refunded_cents: TOTAL,
      shop_handled_at: null,
    });
    expect((await listShopOrders("boss")).recent.map((row) => row.id)).toContain(orderId);
  });

  it("keeps the larger total when a smaller one arrives late, and never retries a refunded or disputed print", async () => {
    await seedUser("boss", "boss@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "boss@example.com";
    const { orderId } = await started();
    await send(paidEvent(orderId));
    await setStatus(orderId, "failed");

    await send(refund("evt_r2", 1500));
    await send(refund("evt_r1", 500));

    expect(await order(orderId)).toMatchObject({ refunded_cents: 1500, shop_handled_at: null });
    await expect(retryFulfillment("boss", orderId)).rejects.toThrow(/refund/);

    const sql = await getSql();
    await sql`update orders set refunded_cents = 0, dispute_status = 'open' where id = ${orderId}`;
    await expect(retryFulfillment("boss", orderId)).rejects.toThrow(/disputed/);
    expect(printful.confirms).toHaveLength(1);
  });

  it("finds an order made before payment ids were kept by asking Stripe, and ignores one nobody knows", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));
    const sql = await getSql();
    await sql`update orders set payment_intent_id = null, status = 'delivered' where id = ${orderId}`;
    server.use(
      http.get(STRIPE, ({ request }) => {
        const asked = new URL(request.url).searchParams.get("payment_intent");
        return HttpResponse.json({
          data: asked === "pi_1" ? [{ id: "cs_live_1", metadata: { order_id: orderId } }] : [],
        });
      }),
    );

    expect((await send(refund("evt_r", 1000))).body).toMatchObject({ ok: true, orderId });
    expect(await order(orderId)).toMatchObject({ refunded_cents: 1000, payment_intent_id: "pi_1" });
    expect(seenTo("api.stripe.com").some((call) => call.url.includes("payment_intent=pi_1"))).toBe(
      true,
    );

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await send(refund("evt_n", 1000, { paymentIntentId: "pi_nobody" }))).toEqual({
      status: 200,
      body: { ignored: true },
    });
    expect(await recorded("evt_n")).toBe(true);
    warn.mockRestore();
  });

  it("answers 500 unrecorded when Stripe can't be asked, so the event comes again", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));
    const sql = await getSql();
    await sql`update orders set payment_intent_id = null where id = ${orderId}`;
    server.use(
      http.get(STRIPE, () =>
        HttpResponse.json({ error: { message: "Stripe is down" } }, { status: 500 }),
      ),
    );

    expect((await send(refund("evt_r", 1000))).status).toBe(500);
    expect(await recorded("evt_r")).toBe(false);
    expect((await order(orderId))?.refunded_cents).toBe(0);
  });
});

describe("a stopped order never prints", () => {
  it("does not call the printer for a paid event or a buyer's return after a lost dispute on a failed order", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));
    expect(printful.confirms).toHaveLength(1);
    await setStatus(orderId, "failed");
    await send(
      stripeDisputeEvent({
        id: "evt_d",
        type: "charge.dispute.closed",
        status: "lost",
        disputeId: "dp_1",
        paymentIntentId: "pi_1",
        livemode: true,
      }),
    );

    expect((await send(paidEvent(orderId, "evt_paid_again"))).body).toEqual({
      ok: false,
      reason: "stopped",
    });
    server.use(
      http.get(`${STRIPE}/:id`, () =>
        HttpResponse.json({
          id: "cs_live_1",
          status: "complete",
          payment_status: "paid",
          amount_total: TOTAL,
          metadata: { order_id: orderId },
          payment_intent: "pi_1",
        }),
      ),
    );
    expect(await syncStripeReturn("ada", "cs_live_1")).toEqual({ ok: false, reason: "stopped" });

    expect(printful.confirms).toHaveLength(1);
    expect(await order(orderId)).toMatchObject({ status: "failed", dispute_status: "lost" });
  });

  it("stores the dispute's own created time as disputed_at", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));
    await send(
      stripeDisputeEvent({
        id: "evt_d",
        type: "charge.dispute.created",
        status: "needs_response",
        disputeId: "dp_1",
        paymentIntentId: "pi_1",
        created: 1_765_000_000,
        livemode: true,
      }),
    );
    expect(new Date(String((await order(orderId))?.disputed_at)).getTime()).toBe(1_765_000_000_000);
  });
});

describe("a partial refund before the payment arrives", () => {
  it("keeps the payment, holds the order on the shop board with a note, and prints nothing", async () => {
    await seedUser("boss", "boss@example.com");
    process.env.STUDIO_ADMIN_EMAILS = "boss@example.com";
    const { orderId } = await started();
    await send(refund("evt_r", 1000, { orderId }));

    expect((await send(paidEvent(orderId))).body).toEqual({
      ok: false,
      reason: "refunded_before_paid",
    });

    const row = await order(orderId);
    expect(row).toMatchObject({
      status: "needs_review",
      payment_status: "paid",
      refunded_cents: 1000,
      shop_handled_at: null,
    });
    expect(String(row?.failure_reason)).toMatch(
      /Refunded in part or disputed before its payment reached the site/,
    );
    expect(printful.confirms).toEqual([]);
    expect((await listShopOrders("boss")).stuck.map((stuck) => stuck.id)).toEqual([orderId]);
  });
});

describe("disputes", () => {
  const dispute = (id: string, type: string, status: string, livemode = true) =>
    stripeDisputeEvent({ id, type, status, disputeId: "dp_1", paymentIntentId: "pi_1", livemode });

  it("open then won ends won; lost then a late opening ends lost; the dispute is kept", async () => {
    const { orderId } = await started();
    await send(paidEvent(orderId));

    await send(dispute("evt_1", "charge.dispute.created", "needs_response"));
    expect(await order(orderId)).toMatchObject({ dispute_status: "open", dispute_id: "dp_1" });
    await send(dispute("evt_2", "charge.dispute.closed", "won"));
    expect((await order(orderId))?.dispute_status).toBe("won");

    const sql = await getSql();
    await sql`update orders set dispute_status = null, dispute_id = null where id = ${orderId}`;
    await send(dispute("evt_3", "charge.dispute.closed", "lost"));
    await send(dispute("evt_4", "charge.dispute.created", "needs_response"));
    expect((await order(orderId))?.dispute_status).toBe("lost");
    expect((await order(orderId))?.disputed_at).toBeTruthy();
  });

  it("changes nothing for a refund, dispute or closed page from the other mode, and records each", async () => {
    const { orderId } = await started();
    const events = [
      stripeSessionEvent({
        id: "evt_a",
        type: "checkout.session.expired",
        sessionId: "cs_live_1",
        orderId,
        livemode: false,
      }),
      refund("evt_b", TOTAL, { orderId, livemode: false }),
      dispute("evt_c", "charge.dispute.created", "needs_response", false),
    ];
    for (const event of events) {
      expect((await send(event)).body).toEqual({ ok: false, reason: "mode_mismatch" });
    }
    expect(await order(orderId)).toMatchObject({
      status: "awaiting_payment",
      refunded_cents: 0,
      dispute_status: null,
      shop_handled_at: null,
    });
    expect(printful.canceled).toEqual([]);
    for (const id of ["evt_a", "evt_b", "evt_c"]) expect(await recorded(id)).toBe(true);
  });
});
