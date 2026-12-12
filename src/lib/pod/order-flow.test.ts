import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createSandboxProvider } from "./sandbox.ts";
import { signPrintfulBody } from "./signature.ts";
import {
  parsePrintfulEvent,
  holdChange,
  assertFulfillmentAllowed,
  assertLivePaymentHasPrinter,
  canTransition,
  decidePaymentFulfillment,
  recordPaidTax,
  fulfillPaidOrder,
  processPrintfulWebhook,
  processStripeWebhook,
  purchasedLineKeys,
  type FulfillmentOrder,
} from "./order-flow.ts";
import { memoryStore } from "../../test/fakes/memory-store.ts";
import { sharedSandboxOrders } from "./sandbox.ts";
import { signStripeBody } from "../payments/stripe.ts";

const awaiting: FulfillmentOrder = {
  id: "ord-1",
  status: "awaiting_payment",
  paymentStatus: "unpaid",
  totalCents: 4000,
  providerOrderId: "sb-9",
};

describe("payment fulfillment", () => {
  it("refuses to confirm an unpaid or mismatched order", () => {
    assert.equal(decidePaymentFulfillment(awaiting, { paid: false }).ok, false);
    assert.equal(decidePaymentFulfillment(awaiting, { paid: true, amountCents: 10 }).ok, false);
    assert.equal(decidePaymentFulfillment(null, { paid: true }).ok, false);
    assert.equal(
      decidePaymentFulfillment(
        { ...awaiting, providerOrderId: null },
        { paid: true, amountCents: 4000 },
      ).ok,
      false,
    );
  });

  it("takes sales tax off what was paid before matching it to the order", () => {
    const pay = (amountCents: number, taxCents?: number) =>
      decidePaymentFulfillment(awaiting, { paid: true, amountCents, taxCents });
    assert.deepEqual(pay(4320, 320), { ok: true, action: "confirmed" });
    assert.deepEqual(pay(4320), { ok: false, reason: "amount_mismatch" });
    assert.deepEqual(pay(4321, 320), { ok: false, reason: "amount_mismatch" });
    assert.deepEqual(pay(3900, -100), { ok: false, reason: "amount_mismatch" });
    assert.deepEqual(pay(4000.5, 0.5), { ok: false, reason: "amount_mismatch" });
  });

  it("keeps the tax of a paid payment only, and only a whole positive amount", async () => {
    const store = memoryStore([awaiting]);
    await recordPaidTax(store, "ord-1", { paid: false, taxCents: 300 });
    await recordPaidTax(store, "ord-1", { paid: true });
    await recordPaidTax(store, "ord-1", { paid: true, taxCents: 0 });
    await recordPaidTax(store, "ord-1", { paid: true, taxCents: 2.5 });
    assert.equal(store.taxes.size, 0);
    await recordPaidTax(store, "ord-1", { paid: true, taxCents: 300 });
    await recordPaidTax(store, "nope", { paid: true, taxCents: 300 });
    assert.deepEqual([...store.taxes], [["ord-1", 300]]);
  });

  it("ignores a second confirmation", () => {
    const decision = decidePaymentFulfillment(
      { ...awaiting, status: "submitted", paymentStatus: "paid" },
      { paid: true, amountCents: 4000 },
    );
    assert.equal(decision.ok && decision.action, "ignored");
  });

  it("blocks sandbox payment from confirming a live print order", () => {
    assert.throws(() => assertFulfillmentAllowed("live", "sandbox"), /Practice payment/);
    assert.doesNotThrow(() => assertFulfillmentAllowed("sandbox", "sandbox"));
    assert.doesNotThrow(() => assertFulfillmentAllowed("live", "live"));
  });

  it("blocks live payment while printing is sandboxed", () => {
    assert.throws(() => assertLivePaymentHasPrinter("sandbox", "live"), /sandboxed/);
    assert.doesNotThrow(() => assertLivePaymentHasPrinter("live", "live"));
    assert.doesNotThrow(() => assertLivePaymentHasPrinter("sandbox", "sandbox"));
  });

  it("reads cart keys stored on the order", () => {
    assert.deepEqual(
      purchasedLineKeys([
        { title: "Tee", designId: "d1", variantId: "v1" },
        { title: "Hat" },
        null,
      ]),
      [{ designId: "d1", variantId: "v1" }],
    );
  });

  it("confirms the provider draft only after a paid event", async () => {
    const orders = new Map();
    const provider = createSandboxProvider(orders);
    const draft = await provider.createDraftOrder({
      externalId: "ord-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: {
        name: "Ada",
        address1: "1 Main",
        city: "Austin",
        stateCode: "TX",
        countryCode: "US",
        zip: "78701",
      },
      items: [
        {
          externalId: "line",
          variantId: "tee-heavy-black-m",
          quantity: 1,
          retailCents: 2790,
          name: "Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "http://local/print.png",
        },
      ],
    });
    const store = memoryStore([{ ...awaiting, providerOrderId: draft.id }]);
    const unpaid = await fulfillPaidOrder(store, provider, {
      orderId: "ord-1",
      paid: false,
      podMode: "sandbox",
      paymentsMode: "sandbox",
    });
    assert.equal(unpaid.ok, false);
    assert.equal((await provider.getOrder(draft.id)).confirmed, false);

    const paid = await fulfillPaidOrder(store, provider, {
      orderId: "ord-1",
      paid: true,
      amountCents: 4000,
      podMode: "sandbox",
      paymentsMode: "sandbox",
    });
    assert.equal(paid.ok && paid.action, "confirmed");
    assert.equal(store.orders.get("ord-1")?.status, "submitted");
    assert.equal((await provider.getOrder(draft.id)).confirmed, true);

    const again = await fulfillPaidOrder(store, provider, {
      orderId: "ord-1",
      paid: true,
      amountCents: 4000,
      podMode: "sandbox",
      paymentsMode: "sandbox",
    });
    assert.equal(again.ok && again.action, "ignored");
  });

  it("does not move a delivered or shipped order backwards", () => {
    assert.equal(canTransition("delivered", "submitted"), false);
    assert.equal(canTransition("shipped", "canceled"), false);
    assert.equal(canTransition("submitted", "shipped"), true);
    assert.equal(canTransition("submitted", "failed"), true);
    assert.equal(canTransition("failed", "submitted"), true);
    assert.equal(canTransition("needs_review", "submitted"), false);
  });
});

describe("webhooks", () => {
  it("rejects a bad Printful signature before touching the order", async () => {
    const store = memoryStore([awaiting]);
    const raw = JSON.stringify({
      type: "shipment_sent",
      occurred_at: "2026-11-11T00:00:00Z",
      data: {
        order: { id: 9, external_id: "ord-1", status: "fulfilled" },
        shipment: { id: 3, tracking_number: "1Z" },
      },
    });
    const bad = await processPrintfulWebhook({
      rawBody: raw,
      signature: "nope",
      secret: "sandbox-secret",
      store,
    });
    assert.equal(bad.status, 401);
    assert.equal(store.orders.get("ord-1")?.status, "awaiting_payment");

    const good = await processPrintfulWebhook({
      rawBody: raw,
      signature: signPrintfulBody(raw, "sandbox-secret"),
      secret: "sandbox-secret",
      store,
    });
    assert.equal(good.status, 200);
    assert.equal(store.orders.get("ord-1")?.status, "shipped");

    const duplicate = await processPrintfulWebhook({
      rawBody: raw,
      signature: signPrintfulBody(raw, "sandbox-secret"),
      secret: "sandbox-secret",
      store,
    });
    assert.equal(duplicate.body.duplicate, true);
  });

  it("confirms a draft from a signed Stripe event and ignores a replay", async () => {
    const orders = new Map();
    const provider = createSandboxProvider(orders);
    const draft = await provider.createDraftOrder({
      externalId: "ord-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: {
        name: "Ada",
        address1: "1 Main",
        city: "Austin",
        stateCode: "TX",
        countryCode: "US",
        zip: "78701",
      },
      items: [
        {
          externalId: "line",
          variantId: "tee-heavy-black-m",
          quantity: 1,
          retailCents: 2790,
          name: "Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "http://local/print.png",
        },
      ],
    });
    const store = memoryStore([{ ...awaiting, providerOrderId: draft.id }]);
    const raw = JSON.stringify({
      id: "evt_1",
      type: "checkout.session.completed",
      data: {
        object: { payment_status: "paid", amount_total: 4000, metadata: { order_id: "ord-1" } },
      },
    });
    const now = 1_700_000_000_000;
    const signature = signStripeBody(raw, "whsec_test", now / 1000);
    const forged = await processStripeWebhook({
      rawBody: raw,
      signature: signStripeBody(raw, "other", now / 1000),
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(forged.status, 401);
    assert.equal((await provider.getOrder(draft.id)).confirmed, false);

    const ok = await processStripeWebhook({
      rawBody: raw,
      signature,
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(ok.status, 200);
    assert.equal(store.orders.get("ord-1")?.status, "submitted");
    assert.equal(store.events.includes("cart:ord-1"), true);

    const replay = await processStripeWebhook({
      rawBody: raw,
      signature,
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(replay.body.duplicate, true);
  });

  it("does not record a stripe event when fulfillment throws, so a retry can confirm", async () => {
    // A printer that cannot be reached throws something that is not a refusal.
    const provider = {
      ...createSandboxProvider(),
      confirmOrder: async () => {
        throw new Error("printer unreachable");
      },
    };
    const store = memoryStore([awaiting]);
    const raw = JSON.stringify({
      id: "evt_live",
      type: "checkout.session.completed",
      data: {
        object: { payment_status: "paid", amount_total: 4000, metadata: { order_id: "ord-1" } },
      },
    });
    const now = 1_700_000_000_000;
    const result = await processStripeWebhook({
      rawBody: raw,
      signature: signStripeBody(raw, "whsec_test", now / 1000),
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(result.status, 500);
    assert.equal(store.events.length, 0);
  });

  it("flags a paid order when the printer rejects it, and a later retry can confirm", async () => {
    let calls = 0;
    const provider = createSandboxProvider();
    const draft = await provider.createDraftOrder({
      externalId: "ord-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: {
        name: "Ada",
        address1: "1 Main",
        city: "Austin",
        stateCode: "TX",
        countryCode: "US",
        zip: "78701",
      },
      items: [
        {
          externalId: "line",
          variantId: "tee-heavy-black-m",
          quantity: 1,
          retailCents: 2790,
          name: "Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "http://local/print.png",
        },
      ],
    });
    const realConfirm = provider.confirmOrder.bind(provider);
    provider.confirmOrder = async (id) => {
      calls += 1;
      if (calls === 1) throw new Error("printer wallet declined");
      return realConfirm(id);
    };
    const store = memoryStore([{ ...awaiting, providerOrderId: draft.id }]);
    const raw = JSON.stringify({
      id: "evt_fail",
      type: "checkout.session.completed",
      data: {
        object: { payment_status: "paid", amount_total: 4000, metadata: { order_id: "ord-1" } },
      },
    });
    const now = 1_700_000_000_000;
    const signature = signStripeBody(raw, "whsec_test", now / 1000);
    const failed = await processStripeWebhook({
      rawBody: raw,
      signature,
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(failed.status, 500);
    assert.equal(store.orders.get("ord-1")?.status, "failed");
    assert.equal(store.orders.get("ord-1")?.paymentStatus, "paid");
    assert.equal(store.events.length, 0);
    assert.equal((await provider.getOrder(draft.id)).confirmed, false);

    const retry = await processStripeWebhook({
      rawBody: raw,
      signature,
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(retry.status, 200);
    assert.equal(store.orders.get("ord-1")?.status, "submitted");
    assert.equal((await provider.getOrder(draft.id)).confirmed, true);
  });

  it("does not print when Stripe captured a different amount", async () => {
    const orders = new Map();
    const provider = createSandboxProvider(orders);
    const draft = await provider.createDraftOrder({
      externalId: "ord-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: {
        name: "Ada",
        address1: "1 Main",
        city: "Austin",
        stateCode: "TX",
        countryCode: "US",
        zip: "78701",
      },
      items: [
        {
          externalId: "line",
          variantId: "tee-heavy-black-m",
          quantity: 1,
          retailCents: 2790,
          name: "Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "http://local/print.png",
        },
      ],
    });
    const store = memoryStore([{ ...awaiting, providerOrderId: draft.id }]);
    const raw = JSON.stringify({
      id: "evt_mismatch",
      type: "checkout.session.completed",
      data: {
        object: { payment_status: "paid", amount_total: 100, metadata: { order_id: "ord-1" } },
      },
    });
    const now = 1_700_000_000_000;
    const result = await processStripeWebhook({
      rawBody: raw,
      signature: signStripeBody(raw, "whsec_test", now / 1000),
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "sandbox",
      now,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, false);
    assert.equal(store.orders.get("ord-1")?.status, "needs_review");
    assert.equal((await provider.getOrder(draft.id)).confirmed, false);
  });

  it("ignores a late draft update after the package has shipped", async () => {
    const store = memoryStore([{ ...awaiting, status: "submitted", paymentStatus: "paid" }]);
    const secret = "sandbox-secret";
    const shipped = JSON.stringify({
      type: "shipment_sent",
      occurred_at: "2026-11-11T00:00:00Z",
      data: {
        order: { id: 9, external_id: "ord-1", status: "fulfilled" },
        shipment: { id: 3, tracking_number: "1Z" },
      },
    });
    await processPrintfulWebhook({
      rawBody: shipped,
      signature: signPrintfulBody(shipped, secret),
      secret,
      store,
    });
    assert.equal(store.orders.get("ord-1")?.status, "shipped");
    const late = JSON.stringify({
      type: "order_updated",
      occurred_at: "2026-11-11T00:05:00Z",
      data: { order: { id: 9, external_id: "ord-1", status: "draft" } },
    });
    await processPrintfulWebhook({
      rawBody: late,
      signature: signPrintfulBody(late, secret),
      secret,
      store,
    });
    assert.equal(store.orders.get("ord-1")?.status, "shipped");
  });

  it("does not print a sandbox order when Stripe is live", async () => {
    const orders = new Map();
    const provider = createSandboxProvider(orders);
    const draft = await provider.createDraftOrder({
      externalId: "ord-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: {
        name: "Ada",
        address1: "1 Main",
        city: "Austin",
        stateCode: "TX",
        countryCode: "US",
        zip: "78701",
      },
      items: [
        {
          externalId: "line",
          variantId: "tee-heavy-black-m",
          quantity: 1,
          retailCents: 2790,
          name: "Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "http://local/print.png",
        },
      ],
    });
    const store = memoryStore([{ ...awaiting, providerOrderId: draft.id }]);
    const raw = JSON.stringify({
      id: "evt_sandbox_print",
      type: "checkout.session.completed",
      data: {
        object: { payment_status: "paid", amount_total: 4000, metadata: { order_id: "ord-1" } },
      },
    });
    const now = 1_700_000_000_000;
    const result = await processStripeWebhook({
      rawBody: raw,
      signature: signStripeBody(raw, "whsec_test", now / 1000),
      secret: "whsec_test",
      store,
      provider,
      podMode: "sandbox",
      paymentsMode: "live",
      now,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.reason, "sandbox_print");
    assert.equal(store.orders.get("ord-1")?.status, "needs_review");
    assert.equal((await provider.getOrder(draft.id)).confirmed, false);
    assert.equal(store.events.includes("cart:ord-1"), false);
  });

  it("keeps sandbox order ids unique when a new provider shares the order map", async () => {
    const shared = sharedSandboxOrders();
    shared.clear();
    const first = createSandboxProvider(shared);
    const second = createSandboxProvider(shared);
    const item = {
      externalId: "line",
      variantId: "tee-heavy-black-m",
      quantity: 1,
      retailCents: 2790,
      name: "Tee",
      placement: "front" as const,
      technique: "dtg" as const,
      fileUrl: "http://local/print.png",
    };
    const recipient = {
      name: "Ada",
      address1: "1 Main",
      city: "Austin",
      stateCode: "TX",
      countryCode: "US",
      zip: "78701",
    };
    const a = await first.createDraftOrder({
      externalId: "ord-a",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient,
      items: [item],
    });
    const b = await second.createDraftOrder({
      externalId: "ord-b",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient,
      items: [{ ...item, externalId: "line-b" }],
    });
    assert.notEqual(a.id, b.id);
    assert.equal((await first.getOrder(a.id)).externalId, "ord-a");
    assert.equal((await second.getOrder(b.id)).externalId, "ord-b");
  });
});

describe("reading a Printful notice", () => {
  it("keeps Printful's reason for a failed order, and leaves it out when there is none", () => {
    const failed = parsePrintfulEvent(
      JSON.stringify({ type: "order_failed", data: { reason: " Address not valid ", order: { id: 7, external_id: "o1" } } }),
    );
    assert.equal(failed.failureReason, "Address not valid");
    const plain = parsePrintfulEvent(JSON.stringify({ type: "order_failed", data: { order: { id: 7 } } }));
    assert.equal(plain.failureReason, undefined);
  });

  it("reads when Printful says it happened, and falls back to now when it can't", () => {
    const at = parsePrintfulEvent(JSON.stringify({ type: "order_put_hold", occurred_at: "2026-12-12T10:00:00Z", data: {} }));
    assert.equal(at.occurredAt, "2026-12-12T10:00:00.000Z");
    for (const occurred of [undefined, "", "soon", 1765533600, "12345"]) {
      const before = Date.now();
      const read = parsePrintfulEvent(JSON.stringify({ type: "order_put_hold", occurred_at: occurred, data: {} }));
      assert.ok(Date.parse(read.occurredAt) >= before, `${String(occurred)} falls back to now`);
    }
  });

  it("keeps an approval sheet link only when it is https on printful.com", () => {
    const linkOf = (...sheets: unknown[]) =>
      parsePrintfulEvent(
        JSON.stringify({
          type: "order_put_hold_approval",
          data: { reason: "Check the stitch file", approval_files: sheets.map((approval_sheet) => ({ approval_sheet })), order: { id: 7 } },
        }),
      ).holdLink;
    assert.equal(linkOf("https://www.printful.com/dashboard/approval/123"), "https://www.printful.com/dashboard/approval/123");
    assert.equal(linkOf("https://printful.com/a.pdf"), "https://printful.com/a.pdf");
    assert.equal(linkOf("javascript:alert(1)"), undefined);
    assert.equal(linkOf("http://www.printful.com/a.pdf"), undefined);
    assert.equal(linkOf("https://printful.com.evil.example/a.pdf"), undefined);
    assert.equal(linkOf("https://evilprintful.com/a.pdf"), undefined);
    assert.equal(linkOf("https://user@printful.com/a.pdf"), undefined);
    assert.equal(linkOf(42, "not a url", "https://www.printful.com/second"), "https://www.printful.com/second");
    assert.equal(parsePrintfulEvent(JSON.stringify({ type: "order_put_hold", data: { approval_files: "nope" } })).holdLink, undefined);
  });

  it("reads an empty tracking number as none, so it never wipes a real one", () => {
    const held = parsePrintfulEvent(
      JSON.stringify({ type: "shipment_put_hold", data: { shipment: { id: 3, tracking_number: "", tracking_url: "" }, order: { id: 7 } } }),
    );
    assert.equal(held.trackingNumber, undefined);
    assert.equal(held.trackingUrl, undefined);
  });
});

describe("which Printful notices hold or let go of an order", () => {
  const event = (type: string, providerStatus?: string) => ({ id: type, type, occurredAt: "2026-12-12T10:00:00.000Z", providerStatus });

  it("holds on every hold notice, whatever status it carries", () => {
    for (const type of ["order_put_hold", "order_put_hold_approval", "shipment_put_hold", "shipment_put_hold_approval"]) {
      for (const status of [undefined, "onhold", "pending", "inprocess", "fulfilled", "canceled"]) {
        assert.equal(holdChange(event(type, status)), "hold", `${type} ${String(status)}`);
      }
    }
  });

  it("holds on an order update that says onhold", () => {
    assert.equal(holdChange(event("order_updated", "onhold")), "hold");
    assert.equal(holdChange(event("order_created", "on_hold")), "hold");
  });

  it("lets go on a hold's end, a shipment, or a status the order never comes back from", () => {
    for (const type of ["order_remove_hold", "shipment_remove_hold", "shipment_sent", "shipment_delivered", "order_canceled"]) {
      assert.equal(holdChange(event(type)), "release", type);
    }
    assert.equal(holdChange(event("order_updated", "fulfilled")), "release");
    assert.equal(holdChange(event("order_updated", "canceled")), "release");
  });

  it("leaves a hold alone on anything else, including an order still being made", () => {
    // A shipment can be held while its order reads inprocess, so that status never lets go.
    for (const status of ["inprocess", "partial", "pending", "draft", "failed", undefined]) {
      assert.equal(holdChange(event("order_updated", status)), null, String(status));
    }
    assert.equal(holdChange(event("order_failed", "failed")), null);
    assert.equal(holdChange(event("shipment_canceled")), null);
    assert.equal(holdChange(event("mockup_task_finished")), null);
  });
});

