import { describe, expect, it } from "vitest";
import { buyerOrderNote, heldNow } from "./shop-orders.ts";

const order = (patch: Partial<Parameters<typeof buyerOrderNote>[0]>) => ({
  status: "submitted",
  paymentStatus: "paid",
  onHold: false,
  refundedInFull: false,
  ...patch,
});

describe("the note a buyer reads on an order", () => {
  it("keeps the words it had for a failed or held-for-review order", () => {
    expect(buyerOrderNote(order({ status: "failed", onHold: true }))).toMatch(/^This one hit a snag at the printer\./);
    expect(buyerOrderNote(order({ status: "needs_review" }))).toMatch(/^Something didn't add up with the payment/);
  });

  it("says Printful paused it, in plain words, while it is held", () => {
    expect(buyerOrderNote(order({ onHold: true }))).toBe(
      "Printful paused this one to check something before making it. The shop is on it, and you don't need to do anything.",
    );
  });

  it("says the printer canceled a paid order until it is refunded in full", () => {
    expect(buyerOrderNote(order({ status: "canceled" }))).toBe(
      "The printer canceled this one, so it won't ship. The shop has been told and will refund you.",
    );
    expect(buyerOrderNote(order({ status: "canceled", refundedInFull: true }))).toBeNull();
    expect(buyerOrderNote(order({ status: "canceled", paymentStatus: "unpaid" }))).toBeNull();
  });

  it("promises no refund on a printer-canceled order the buyer disputed", () => {
    const note = buyerOrderNote(order({ status: "canceled", disputed: true })) ?? "";
    expect(note).toBe(
      "The printer canceled this one, so it won't ship. The payment is being sorted out with your bank, and the shop is on it.",
    );
    expect(note).not.toMatch(/refund/);
  });

  it("says nothing about an order that is fine", () => {
    for (const status of ["submitted", "shipped", "delivered", "awaiting_payment"]) {
      expect(buyerOrderNote(order({ status }))).toBeNull();
    }
  });
});

describe("whether a hold still counts", () => {
  it("counts only while the order can still be made", () => {
    expect(heldNow(true, "submitted")).toBe(true);
    expect(heldNow("t", "failed")).toBe(true);
    for (const status of ["canceled", "shipped", "delivered"]) expect(heldNow(true, status)).toBe(false);
    expect(heldNow(false, "submitted")).toBe(false);
    expect(heldNow(null, "submitted")).toBe(false);
  });
});
