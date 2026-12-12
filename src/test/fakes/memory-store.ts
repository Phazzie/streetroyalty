import {
  CLAIMABLE,
  CLAIM_HOLD_MS,
  HOLDABLE,
  canTransition,
  chargeRefundedInFull,
  type DisputeStatus,
  type FulfillmentOrder,
  type OrderStatus,
  type OrderStore,
} from "@/lib/pod/order-flow.ts";

const IN_THE_PRINTERS_HANDS: OrderStatus[] = ["submitted", "shipped", "delivered"];

export type MemoryStore = OrderStore & {
  orders: Map<string, FulfillmentOrder>;
  /** Sales tax recorded per order. */
  taxes: Map<string, number>;
  events: string[];
  /** When each order was claimed for printing. Tests rewind this to let a claim go stale. */
  claims: Map<string, number>;
  /** Stripe's side of each order: its page, payment, refunds and dispute. */
  money: Map<string, OrderMoney>;
  /** Printful's holds, by Printful's own event times (ms). */
  holds: Map<string, { heldAt?: number; clearedAt?: number; reason: string | null; link: string | null }>;
  /** Held now: the last hold is newer than the last release. */
  isHeld(id: string): boolean;
};

export type OrderMoney = {
  sessionId?: string;
  paymentIntentId?: string;
  chargedCents?: number;
  refundedCents: number;
  handled: boolean;
  /** Derived from `disputes`: lost if any is lost, else open if any is open, else won. */
  disputeStatus?: DisputeStatus;
  /** One entry per Stripe dispute on the charge. */
  disputes: Map<string, { status: DisputeStatus; createdAt?: number }>;
};

/**
 * The order store with no database behind it. The contract in
 * src/test/contracts/order-store.contract.ts runs against this and against the
 * SQL store, so a rule one of them has is a rule both have.
 */
export function memoryStore(seed: FulfillmentOrder[]): MemoryStore {
  const orders = new Map(seed.map((order) => [order.id, { ...order }]));
  const events: string[] = [];
  const claims = new Map<string, number>();
  const taxes = new Map<string, number>();
  const money = new Map<string, OrderMoney>();
  const holds: MemoryStore["holds"] = new Map();
  const isHeld = (id: string) => {
    const hold = holds.get(id);
    return hold?.heldAt != null && (hold.clearedAt == null || hold.clearedAt < hold.heldAt);
  };
  const moneyOf = (id: string): OrderMoney => {
    const known = money.get(id) ?? { refundedCents: 0, handled: false, disputes: new Map() };
    money.set(id, known);
    return known;
  };
  /** The same stop rule as the SQL claim: handled, any refund, or an open or lost dispute. */
  const stopped = (id: string) => {
    const known = money.get(id);
    return Boolean(
      known &&
        (known.handled || known.refundedCents > 0 || known.disputeStatus === "open" || known.disputeStatus === "lost"),
    );
  };
  return {
    orders,
    events,
    claims,
    taxes,
    money,
    holds,
    isHeld,
    async getOrder(id) {
      const order = orders.get(id);
      if (!order) return null;
      return stopped(id) ? { ...order, stopped: true } : { ...order };
    },
    async findByExternalId(externalId) {
      return this.getOrder(externalId);
    },
    async findByProviderOrderId(providerOrderId) {
      const order = [...orders.values()].find((item) => item.providerOrderId === providerOrderId);
      return order ? this.getOrder(order.id) : null;
    },
    async claimForPrint(id) {
      const order = orders.get(id);
      if (!order || stopped(id)) return false;
      const held = claims.get(id);
      const stale = order.status === "paid" && held != null && Date.now() - held >= CLAIM_HOLD_MS;
      if (!CLAIMABLE.includes(order.status) && !stale) return false;
      order.status = "paid";
      order.paymentStatus = "paid";
      claims.set(id, Date.now());
      return true;
    },
    async markSubmitted(id) {
      const order = orders.get(id);
      if (!order) return;
      order.status = "submitted";
      order.paymentStatus = "paid";
      const known = money.get(id);
      if (known && known.refundedCents > 0) known.handled = false;
    },
    async markFulfillmentFailed(id) {
      const order = orders.get(id);
      if (!order || IN_THE_PRINTERS_HANDS.includes(order.status)) return;
      order.status = "failed";
      order.paymentStatus = "paid";
    },
    async markNeedsReview(id) {
      const order = orders.get(id);
      if (!order || !HOLDABLE.includes(order.status)) return;
      order.status = "needs_review";
      order.paymentStatus = "paid";
    },
    async recordTax(id, taxCents) {
      if (orders.has(id)) taxes.set(id, taxCents);
    },
    async applyProviderUpdate(id, patch) {
      const order = orders.get(id);
      if (!order) return;
      if (patch.status && canTransition(order.status, patch.status)) {
        // A cancel after the shop handled the order is news: it goes back on the rail.
        const known = money.get(id);
        const owed = order.totalCents + (taxes.get(id) ?? 0);
        if (patch.status === "canceled" && order.status !== "canceled" && order.paymentStatus === "paid" && known && known.refundedCents < owed) {
          known.handled = false;
        }
        order.status = patch.status;
      }
    },
    async hasEvent(id) {
      return events.includes(id);
    },
    async recordEvent(id) {
      events.push(id);
    },
    async clearPurchasedLines(orderId) {
      events.push(`cart:${orderId}`);
    },
    async recordPaymentIntent(id, paymentIntentId) {
      if (!orders.has(id)) return;
      const known = moneyOf(id);
      known.paymentIntentId ??= paymentIntentId;
    },
    async findByPaymentIntent(paymentIntentId) {
      const id = [...money.entries()].find(([, known]) => known.paymentIntentId === paymentIntentId)?.[0];
      return id ? this.getOrder(id) : null;
    },
    async expireCheckout(id, sessionId) {
      const order = orders.get(id);
      if (!order || order.status !== "awaiting_payment" || order.paymentStatus !== "unpaid") return false;
      const page = money.get(id)?.sessionId;
      if (page && page !== sessionId) return false;
      order.status = "canceled";
      return true;
    },
    async recordRefund(id, refund) {
      const order = orders.get(id);
      if (!order) return;
      const known = moneyOf(id);
      const full = chargeRefundedInFull(
        { ...refund, amountRefundedCents: Math.max(known.refundedCents, refund.amountRefundedCents) },
        known.chargedCents,
      );
      known.chargedCents = refund.chargeAmountCents ?? known.chargedCents ??
        (refund.refundedInFull ? refund.amountRefundedCents : undefined);
      known.refundedCents = Math.max(known.refundedCents, refund.amountRefundedCents);
      if (!full) return;
      if (!IN_THE_PRINTERS_HANDS.includes(order.status)) known.handled = true;
      if (order.paymentStatus === "unpaid" && HOLDABLE.includes(order.status)) {
        order.status = "needs_review";
        order.paymentStatus = "paid";
      }
    },
    async recordDispute(id, dispute) {
      if (!orders.has(id)) return;
      const known = moneyOf(id);
      const row = known.disputes.get(dispute.disputeId);
      if (!row) {
        known.disputes.set(dispute.disputeId, { status: dispute.status, createdAt: dispute.createdAt });
      } else {
        if (dispute.status !== "open" && row.status !== "lost") row.status = dispute.status;
        row.createdAt ??= dispute.createdAt;
      }
      const statuses = [...known.disputes.values()].map((entry) => entry.status);
      known.disputeStatus = statuses.includes("lost")
        ? "lost"
        : statuses.includes("open")
          ? "open"
          : statuses.length > 0
            ? "won"
            : undefined;
    },
    async applyHold(id, hold) {
      const order = orders.get(id);
      if (!order || order.paymentStatus !== "paid") return;
      const at = Date.parse(hold.at);
      const known = holds.get(id) ?? { reason: null, link: null };
      const open = isHeld(id);
      if (known.clearedAt != null && known.clearedAt >= at) return;
      if (known.heldAt != null && known.heldAt > at && !open) return;
      // An open hold keeps its words and sheet unless a newer notice brings its own; a notice no
      // newer than the hold only fills in blanks.
      const fillOnly = open && (known.heldAt ?? at) >= at;
      holds.set(id, {
        ...known,
        heldAt: Math.max(known.heldAt ?? at, at),
        reason: fillOnly || (open && !hold.reason) ? known.reason || hold.reason : hold.reason,
        link: fillOnly || (open && !hold.link) ? (known.link ?? hold.link ?? null) : (hold.link ?? null),
      });
    },
    async clearHold(id, at) {
      if (!orders.has(id)) return;
      const known = holds.get(id) ?? { reason: null, link: null };
      holds.set(id, { ...known, clearedAt: Math.max(known.clearedAt ?? -Infinity, Date.parse(at)) });
    },
  };
}
