/** Said to anyone who opens the shop orders board without running the shop. Shared by server and page. */
export const SHOP_ONLY = "Only the people who run the shop can see this.";

/** What a buyer reads about an order that has hit a problem. The printer's own note stays with the shop. */
export function buyerOrderNote(order: {
  status: string;
  paymentStatus: string;
  onHold: boolean;
  refundedInFull: boolean;
  /** The buyer disputed the charge and it isn't settled for the shop: no refund is promised on top. */
  disputed?: boolean;
}): string | null {
  if (order.status === "failed") {
    return "This one hit a snag at the printer. The shop has been told and will sort it out: it either goes to print again or you get your money back. You don't need to do anything.";
  }
  if (order.status === "needs_review") {
    return "Something didn't add up with the payment, so this one was held and not printed. The shop will refund it.";
  }
  if (order.onHold) {
    return "Printful paused this one to check something before making it. The shop is on it, and you don't need to do anything.";
  }
  if (order.status === "canceled" && order.paymentStatus === "paid" && !order.refundedInFull && order.disputed) {
    return "The printer canceled this one, so it won't ship. The payment is being sorted out with your bank, and the shop is on it.";
  }
  if (order.status === "canceled" && order.paymentStatus === "paid" && !order.refundedInFull) {
    return "The printer canceled this one, so it won't ship. The shop has been told and will refund you.";
  }
  return null;
}

/** What a hold means, word for word the same on the shop's board and in its email. */
export const HELD_WORDS =
  "The buyer paid and Printful took the order, then put it on hold. Nothing is made until it is sorted out in the Printful dashboard (approve the stitch sheet, fix the address, or check billing). It comes off the shop orders page when Printful lets it go.";

/** A printer cancel whose buyer disputed the charge: Stripe settles the money, so no refund on top. */
export const DISPUTED_CANCEL_WORDS =
  "The buyer paid and then disputed the charge, and Printful canceled the order. Nothing will ship. Don't refund it too: answer the dispute in Stripe, then mark it handled.";

/** What a printer cancel of a paid order means, on the board and in the email. */
export const CANCELED_WORDS =
  "The buyer paid, then Printful canceled the order. Nothing will ship. Refund it in Stripe, then mark it handled.";

/** Printful's hold is on and the order can still be made: once canceled or shipped, a hold means nothing. */
export function heldNow(held: unknown, status: string): boolean {
  return (held === true || held === "t" || held === "true") && !["canceled", "shipped", "delivered"].includes(status);
}

/** The short order number the emails use, so the shop can match an email to a ticket. */
export function shortOrderId(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toUpperCase();
}

/**
 * Printful already holds a confirmed order once its status moved past draft. Sending it
 * again would be refused, so that kind of failure is fixed in Printful, not retried here.
 */
export function sentToPrinter(providerStatus: unknown): boolean {
  const value = String(providerStatus ?? "").toLowerCase();
  return value !== "" && value !== "draft";
}

/** A link from Printful or a buyer is only followed when it is plain web. Anything else (javascript:, data:) is shown as text. */
export function webLink(url: string | null | undefined): string | null {
  const value = String(url ?? "").trim();
  return /^https?:\/\/[^\s]+$/i.test(value) ? value : null;
}

/** A buyer's address is only made a mail link when it is one plain address, so it cannot add recipients. */
export function mailLink(email: string, subject: string): string | null {
  const value = email.trim();
  if (!/^[^\s@?&,;:<>"']+@[^\s@?&,;:<>"']+\.[^\s@?&,;:<>"']+$/.test(value)) return null;
  return `mailto:${value}?subject=${encodeURIComponent(subject)}`;
}
