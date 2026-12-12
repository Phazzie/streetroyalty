import { describe, expect, it } from "vitest";
import { processPrintfulWebhook, type OrderStatus } from "./order-flow.ts";
import { memoryStore } from "../../test/fakes/memory-store.ts";
import { PRINTFUL_WEBHOOK_SECRET, printfulEvent } from "../../test/webhooks.ts";

/** Printful's holds, end to end through the webhook, on the store with no database. */

const SHEET = "https://www.printful.com/dashboard/approval-sheets/123";

function shop(status: OrderStatus = "submitted", paymentStatus: "paid" | "unpaid" = "paid") {
  const store = memoryStore([{ id: "ord-1", status, paymentStatus, totalCents: 4000, providerOrderId: "pf-1" }]);
  const post = (type: string, at: string, more: { status?: string; reason?: string; approvalFiles?: string[] } = {}) => {
    const signed = printfulEvent({ type, orderId: "ord-1", providerOrderId: "pf-1", at, ...more });
    return processPrintfulWebhook({ rawBody: signed.raw, signature: signed.signature, secret: PRINTFUL_WEBHOOK_SECRET, store });
  };
  return { store, post, held: () => store.isHeld("ord-1"), hold: () => store.holds.get("ord-1") };
}

describe("Printful holding a paid order", () => {
  it("holds it on an approval hold with Printful's words and the sheet, and leaves its status alone", async () => {
    const { store, post, held, hold } = shop();
    expect((await post("order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: "Approve the stitch file", approvalFiles: [SHEET] })).status).toBe(200);
    expect(held()).toBe(true);
    expect(hold()).toMatchObject({ reason: "Approve the stitch file", link: SHEET });
    expect((await store.getOrder("ord-1"))?.status).toBe("submitted");
  });

  it("never lets a hold notice end a hold, whatever status it carries", async () => {
    const { post, held } = shop();
    await post("order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold" });
    await post("shipment_put_hold", "2026-12-02T10:00:00Z", { status: "inprocess" });
    await post("order_put_hold_approval", "2026-12-03T10:00:00Z", { status: "pending" });
    expect(held()).toBe(true);
  });

  it("lets go when Printful lifts it, and a newer hold puts it back", async () => {
    const { post, held } = shop();
    await post("order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold", reason: "Address" });
    await post("order_remove_hold", "2026-12-02T10:00:00Z", { status: "pending" });
    expect(held()).toBe(false);
    await post("order_put_hold", "2026-12-03T10:00:00Z", { status: "onhold", reason: "Billing" });
    expect(held()).toBe(true);
  });

  it("keeps a lift that arrives before the hold it ends", async () => {
    const { post, held } = shop();
    await post("order_remove_hold", "2026-12-02T10:00:00Z", { status: "pending" });
    await post("order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(held()).toBe(false);
  });

  it("never lets an older lift end a newer hold", async () => {
    const { post, held } = shop();
    await post("order_put_hold", "2026-12-02T10:00:00Z", { status: "onhold" });
    await post("order_remove_hold", "2026-12-01T10:00:00Z", { status: "pending" });
    expect(held()).toBe(true);
  });

  it("reads an order update that says onhold as a hold, and only a finished order as its end", async () => {
    const { post, held } = shop();
    await post("order_updated", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(held()).toBe(true);
    // A parcel can be held while the order reads inprocess, so that never lets go.
    await post("order_updated", "2026-12-02T10:00:00Z", { status: "inprocess" });
    expect(held()).toBe(true);
    await post("order_updated", "2026-12-03T10:00:00Z", { status: "fulfilled" });
    expect(held()).toBe(false);
  });

  it("holds and lets go of a parcel the same way", async () => {
    const { post, held } = shop();
    await post("shipment_put_hold_approval", "2026-12-01T10:00:00Z", { status: "inprocess", approvalFiles: [SHEET] });
    expect(held()).toBe(true);
    await post("shipment_remove_hold", "2026-12-02T10:00:00Z", { status: "inprocess" });
    expect(held()).toBe(false);
    await post("shipment_put_hold", "2026-12-03T10:00:00Z", { status: "inprocess" });
    await post("shipment_sent", "2026-12-04T10:00:00Z", { status: "inprocess" });
    expect(held()).toBe(false);
  });

  it("never holds an unpaid order", async () => {
    const { post, held } = shop("awaiting_payment", "unpaid");
    await post("order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(held()).toBe(false);
  });

  it("drops a sheet link that is not https on printful.com", async () => {
    const { post, hold } = shop();
    await post("order_put_hold_approval", "2026-12-01T10:00:00Z", { approvalFiles: ["javascript:alert(1)", "http://www.printful.com/x"] });
    expect(hold()?.link).toBeNull();
  });
});
