import { afterEach, describe, expect, it, vi } from "vitest";
import { processStripeWebhook, type FulfillmentOrder, type OrderStatus } from "./order-flow.ts";
import type { PaymentsMode } from "./types.ts";
import { memoryStore } from "../../test/fakes/memory-store.ts";
import { fakePrinter } from "../../test/fakes/printer.ts";
import {
  STRIPE_WEBHOOK_SECRET,
  stripeChargeEvent,
  stripeDisputeEvent,
  stripeSessionEvent,
  type SignedWebhook,
} from "../../test/webhooks.ts";

const TOTAL = 4000;

function setup(status: OrderStatus = "awaiting_payment", paymentsMode: PaymentsMode = "test") {
  const order: FulfillmentOrder = {
    id: "ord-1",
    status,
    paymentStatus: status === "awaiting_payment" || status === "canceled" ? "unpaid" : "paid",
    totalCents: TOTAL,
    providerOrderId: "pf-1",
  };
  const store = memoryStore([order]);
  store.money.set("ord-1", {
    refundedCents: 0,
    handled: false,
    sessionId: "cs_1",
    disputes: new Map(),
  });
  const printer = fakePrinter();
  const canceled: string[] = [];
  printer.cancelOrder = async (id: string) => {
    canceled.push(id);
  };
  const lookup = vi.fn(async (_pi: string): Promise<string | undefined> => undefined);
  const send = (event: SignedWebhook) =>
    processStripeWebhook({
      rawBody: event.raw,
      signature: event.signature,
      secret: STRIPE_WEBHOOK_SECRET,
      store,
      provider: printer,
      podMode: "sandbox",
      paymentsMode,
      findOrderForPaymentIntent: lookup,
    });
  const money = () => store.money.get("ord-1");
  const status_ = () => store.orders.get("ord-1")?.status;
  return { store, printer, canceled, lookup, send, money, status: status_ };
}

const expired = (id = "evt_e", input: Partial<Parameters<typeof stripeSessionEvent>[0]> = {}) =>
  stripeSessionEvent({
    id,
    type: "checkout.session.expired",
    sessionId: "cs_1",
    orderId: "ord-1",
    livemode: false,
    ...input,
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a Stripe page that closed unpaid", () => {
  it.each(["checkout.session.expired", "checkout.session.async_payment_failed"])(
    "%s cancels the order and its draft once, and a second delivery changes nothing",
    async (type) => {
      const { send, canceled, status, store } = setup();
      const event = expired("evt_e", { type });
      expect(await send(event)).toEqual({
        status: 200,
        body: { ok: true, orderId: "ord-1", action: "canceled" },
      });
      expect(status()).toBe("canceled");
      expect(canceled).toEqual(["pf-1"]);
      expect(store.events).toContain("evt_e");

      expect(await send(event)).toEqual({ status: 200, body: { duplicate: true } });
      // The same page reported again under a new event id: already canceled, draft not touched.
      expect((await send(expired("evt_e2", { type }))).body).toMatchObject({ action: "unchanged" });
      expect(canceled).toEqual(["pf-1"]);
    },
  );

  it.each(["paid", "submitted", "canceled"] as OrderStatus[])(
    "leaves a %s order alone",
    async (state) => {
      const { send, canceled, status } = setup(state);
      expect((await send(expired())).body).toMatchObject({ action: "unchanged" });
      expect(status()).toBe(state);
      expect(canceled).toEqual([]);
    },
  );

  it("leaves the order alone when the page is not the order's own", async () => {
    const { send, status, canceled } = setup();
    expect((await send(expired("evt_e", { sessionId: "cs_old" }))).body).toMatchObject({
      action: "unchanged",
    });
    expect(status()).toBe("awaiting_payment");
    expect(canceled).toEqual([]);
  });

  it("logs a draft that would not cancel, and still records the event", async () => {
    const { send, printer, store, status } = setup();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    printer.cancelOrder = async () => {
      throw new Error("Printful is down");
    };
    expect((await send(expired())).status).toBe(200);
    expect(status()).toBe("canceled");
    expect(store.events).toContain("evt_e");
    expect(error).toHaveBeenCalledWith("printful draft cancel failed", "Printful is down");
  });

  it("holds a late payment for an order the closed page canceled, and prints nothing", async () => {
    const { send, printer, status, store } = setup();
    await send(expired());
    const late = stripeSessionEvent({
      id: "evt_paid",
      type: "checkout.session.completed",
      sessionId: "cs_1",
      orderId: "ord-1",
      paymentStatus: "paid",
      amountCents: TOTAL,
      paymentIntentId: "pi_1",
      livemode: false,
    });
    expect((await send(late)).body).toEqual({ ok: false, reason: "canceled" });
    expect(status()).toBe("needs_review");
    expect(printer.asked).toEqual([]);
    expect(store.events).not.toContain("cart:ord-1");
    // The payment is kept, so its refund can find the order.
    expect(store.money.get("ord-1")?.paymentIntentId).toBe("pi_1");
  });
});

describe("refunds", () => {
  const refund = (
    id: string,
    refunded: number,
    input: Partial<Parameters<typeof stripeChargeEvent>[0]> = {},
  ) =>
    stripeChargeEvent({
      id,
      paymentIntentId: "pi_1",
      orderId: "ord-1",
      amountCents: TOTAL,
      amountRefundedCents: refunded,
      livemode: false,
      ...input,
    });

  it("keeps the larger total when a smaller refund total arrives late", async () => {
    const { send, money } = setup("delivered");
    await send(refund("evt_r2", 2500));
    await send(refund("evt_r1", 1000));
    expect(money()).toMatchObject({ refundedCents: 2500, handled: false, paymentIntentId: "pi_1" });
  });

  it("finds the order by the stored payment, then by asking Stripe, and records the event when neither knows it", async () => {
    const { send, store, lookup, money } = setup("delivered");
    await store.recordPaymentIntent("ord-1", "pi_1");
    expect((await send(refund("evt_a", 500, { orderId: undefined }))).body).toMatchObject({
      ok: true,
      orderId: "ord-1",
    });
    expect(lookup).not.toHaveBeenCalled();

    lookup.mockResolvedValueOnce("ord-1");
    store.money.set("ord-1", { ...money()!, paymentIntentId: undefined });
    expect(
      (await send(refund("evt_b", 700, { orderId: undefined, paymentIntentId: "pi_old" }))).body,
    ).toMatchObject({ ok: true });
    expect(lookup).toHaveBeenCalledWith("pi_old");
    expect(money()).toMatchObject({ refundedCents: 700, paymentIntentId: "pi_old" });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(
      await send(refund("evt_c", 900, { orderId: undefined, paymentIntentId: "pi_nobody" })),
    ).toEqual({
      status: 200,
      body: { ignored: true },
    });
    expect(store.events).toContain("evt_c");
    expect(warn).toHaveBeenCalledWith("stripe event for no known order", "evt_c", "pi_nobody");
  });

  it("answers 500 unrecorded when Stripe can't be asked, so Stripe sends it again", async () => {
    const { send, store, lookup } = setup("delivered");
    lookup.mockRejectedValueOnce(new Error("Stripe session search failed (500)"));
    const event = refund("evt_r", 500, { orderId: undefined });
    expect(await send(event)).toEqual({
      status: 500,
      body: { error: "Stripe session search failed (500)" },
    });
    expect(store.events).not.toContain("evt_r");
    lookup.mockResolvedValueOnce("ord-1");
    expect((await send(event)).status).toBe(200);
    expect(store.events).toContain("evt_r");
  });
});

describe("disputes", () => {
  const dispute = (id: string, type: string, status: string, disputeId = "dp_1") =>
    stripeDisputeEvent({ id, type, status, disputeId, paymentIntentId: "pi_1", livemode: false });

  it("opens, then closes won; a lost close then a late opening stays lost", async () => {
    const { send, store, money } = setup("delivered");
    await store.recordPaymentIntent("ord-1", "pi_1");
    expect(
      (await send(dispute("evt_1", "charge.dispute.created", "needs_response"))).body,
    ).toMatchObject({ action: "dispute_open" });
    expect(money()?.disputeStatus).toBe("open");
    await send(dispute("evt_2", "charge.dispute.closed", "won"));
    expect(money()?.disputeStatus).toBe("won");

    await send(dispute("evt_3", "charge.dispute.closed", "lost", "dp_2"));
    await send(dispute("evt_4", "charge.dispute.created", "needs_response", "dp_2"));
    expect(money()?.disputeStatus).toBe("lost");
  });

  it.each([["warning_closed"], ["prevented"]])(
    "counts a dispute closed %s as won",
    async (closed) => {
      const { send, store, money } = setup("delivered");
      await store.recordPaymentIntent("ord-1", "pi_1");
      await send(dispute("evt_1", "charge.dispute.created", "warning_needs_response"));
      await send(dispute("evt_2", "charge.dispute.closed", closed));
      expect(money()?.disputeStatus).toBe("won");
    },
  );

  it("records a close it can't read without changing anything", async () => {
    const { send, store, money } = setup("delivered");
    await store.recordPaymentIntent("ord-1", "pi_1");
    expect((await send(dispute("evt_1", "charge.dispute.closed", "under_review"))).body).toEqual({
      ignored: true,
      orderId: "ord-1",
    });
    expect(money()?.disputeStatus).toBeUndefined();
    expect(store.events).toContain("evt_1");
  });
});

describe("review follow-ups", () => {
  it("records a dispute that Stripe opens already lost as lost", async () => {
    const { send, store, money } = setup("delivered");
    await store.recordPaymentIntent("ord-1", "pi_1");
    await send(
      stripeDisputeEvent({
        id: "evt_1",
        type: "charge.dispute.created",
        status: "lost",
        paymentIntentId: "pi_1",
        livemode: false,
      }),
    );
    expect(money()?.disputeStatus).toBe("lost");
  });

  it("keeps no payment id from a paid event of the other mode", async () => {
    const { send, money, status } = setup();
    const otherMode = stripeSessionEvent({
      id: "evt_p",
      type: "checkout.session.completed",
      sessionId: "cs_1",
      orderId: "ord-1",
      paymentStatus: "paid",
      amountCents: TOTAL,
      paymentIntentId: "pi_live",
      livemode: true,
    });
    expect((await send(otherMode)).body).toEqual({ ok: false, reason: "mode_mismatch" });
    expect(status()).toBe("needs_review");
    expect(money()?.paymentIntentId).toBeUndefined();
  });
});

describe("a stopped order never prints", () => {
  it("answers a paid event for a failed order with a lost dispute without calling the printer", async () => {
    const { send, store, printer, status } = setup("failed");
    await store.recordPaymentIntent("ord-1", "pi_1");
    await send(
      stripeDisputeEvent({
        id: "evt_d",
        type: "charge.dispute.closed",
        status: "lost",
        paymentIntentId: "pi_1",
        livemode: false,
      }),
    );
    const paid = stripeSessionEvent({
      id: "evt_p",
      type: "checkout.session.completed",
      sessionId: "cs_1",
      orderId: "ord-1",
      paymentStatus: "paid",
      amountCents: TOTAL,
      paymentIntentId: "pi_1",
      livemode: false,
    });
    expect(await send(paid)).toEqual({ status: 200, body: { ok: false, reason: "stopped" } });
    expect(printer.asked).toEqual([]);
    expect(status()).toBe("failed");
    expect(store.events).toContain("evt_p");
  });

  it("passes the dispute's own created time to the store", async () => {
    const { send, store, money } = setup("delivered");
    await store.recordPaymentIntent("ord-1", "pi_1");
    await send(
      stripeDisputeEvent({
        id: "evt_1",
        type: "charge.dispute.created",
        status: "needs_response",
        paymentIntentId: "pi_1",
        created: 1_765_000_000,
        livemode: false,
      }),
    );
    expect(money()?.disputes.get("dp_1")?.createdAt).toBe(1_765_000_000_000);
  });
});

describe("a partial refund before the payment arrives", () => {
  it("records the payment and holds the order for a human, printing nothing", async () => {
    const { send, store, printer } = setup();
    await send(
      stripeChargeEvent({
        id: "evt_r",
        orderId: "ord-1",
        paymentIntentId: "pi_1",
        amountCents: TOTAL,
        amountRefundedCents: 1000,
        livemode: false,
      }),
    );
    const paid = stripeSessionEvent({
      id: "evt_p",
      type: "checkout.session.completed",
      sessionId: "cs_1",
      orderId: "ord-1",
      paymentStatus: "paid",
      amountCents: TOTAL,
      paymentIntentId: "pi_1",
      livemode: false,
    });
    expect((await send(paid)).body).toEqual({ ok: false, reason: "refunded_before_paid" });
    expect(store.orders.get("ord-1")).toMatchObject({
      status: "needs_review",
      paymentStatus: "paid",
    });
    expect(printer.asked).toEqual([]);
    expect(store.events).toContain("evt_p");
    expect(store.events).not.toContain("cart:ord-1");
  });
});

describe("every new event", () => {
  it.each([
    ["expired", () => expired("evt_m", { livemode: true })],
    [
      "refund",
      () =>
        stripeChargeEvent({
          id: "evt_m",
          orderId: "ord-1",
          paymentIntentId: "pi_1",
          amountCents: TOTAL,
          amountRefundedCents: TOTAL,
          livemode: true,
        }),
    ],
    [
      "dispute",
      () =>
        stripeDisputeEvent({
          id: "evt_m",
          type: "charge.dispute.created",
          status: "needs_response",
          paymentIntentId: "pi_1",
          livemode: true,
        }),
    ],
  ])("changes nothing from the other mode (%s), and is recorded", async (_name, make) => {
    const { send, store, status, money, canceled } = setup();
    await store.recordPaymentIntent("ord-1", "pi_1");
    expect(await send(make())).toEqual({
      status: 200,
      body: { ok: false, reason: "mode_mismatch" },
    });
    expect(status()).toBe("awaiting_payment");
    expect(money()).toMatchObject({ refundedCents: 0, handled: false });
    expect(money()?.disputeStatus).toBeUndefined();
    expect(canceled).toEqual([]);
    expect(store.events).toContain("evt_m");
  });

  it("records an event type it does not act on and changes nothing", async () => {
    const { send, store, status } = setup();
    const event = stripeSessionEvent({
      id: "evt_u",
      type: "charge.dispute.funds_withdrawn",
      sessionId: "cs_1",
      orderId: "ord-1",
    });
    expect(await send(event)).toEqual({ status: 200, body: { ignored: true } });
    expect(store.events).toContain("evt_u");
    expect(status()).toBe("awaiting_payment");
  });

  it("refuses an unsigned refund before touching anything", async () => {
    const { send, store, money } = setup("delivered");
    const event = stripeChargeEvent({
      id: "evt_f",
      orderId: "ord-1",
      amountCents: TOTAL,
      amountRefundedCents: TOTAL,
    });
    expect((await send({ raw: event.raw, signature: "t=1,v1=00" })).status).toBe(401);
    expect(money()?.refundedCents).toBe(0);
    expect(store.events).toEqual([]);
  });
});
