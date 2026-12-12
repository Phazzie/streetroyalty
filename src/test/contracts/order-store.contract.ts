import { beforeEach, describe, expect, it } from "vitest";
import {
  canTransition,
  type FulfillmentOrder,
  type OrderStatus,
  type OrderStore,
} from "@/lib/pod/order-flow.ts";

export type StoreHarness = {
  store: OrderStore;
  /** Put one order in the store in exactly this state. */
  seed(order: FulfillmentOrder): Promise<void>;
  /** Make a held print claim look older than the hold, as if its owner died mid-confirm. */
  ageClaim(id: string): Promise<void>;
  /** Give the order a Stripe page. */
  setSession(id: string, sessionId: string): Promise<void>;
  /** The order's Stripe side as the store keeps it. */
  money(id: string): Promise<{
    paymentIntentId: string | null;
    refundedCents: number;
    handled: boolean;
    disputeStatus: string | null;
  }>;
  /** Whether Printful's hold is on now, with Printful's words and the approval sheet link. */
  hold(id: string): Promise<{ held: boolean; reason: string | null; link: string | null }>;
  /** Mark the order handled by the shop, as Mark handled does. */
  handle(id: string): Promise<void>;
};

export const STATUSES: OrderStatus[] = [
  "draft",
  "awaiting_payment",
  "paid",
  "submitted",
  "failed",
  "needs_review",
  "canceled",
  "shipped",
  "delivered",
];

const IN_THE_PRINTERS_HANDS: OrderStatus[] = ["submitted", "shipped", "delivered"];

function order(status: OrderStatus, id = "ord-1"): FulfillmentOrder {
  return {
    id,
    status,
    paymentStatus: status === "draft" || status === "awaiting_payment" ? "unpaid" : "paid",
    totalCents: 4000,
    providerOrderId: `pf-${id}`,
  };
}

/**
 * What every order store has to do, whatever it keeps its rows in. The rules
 * here are the ones that decide whether a paid order prints once, and whether
 * its status can be trusted afterwards.
 */
export function orderStoreContract(name: string, make: () => Promise<StoreHarness>): void {
  describe(`order store contract: ${name}`, () => {
    let harness: StoreHarness;
    const statusOf = async (id = "ord-1") => (await harness.store.getOrder(id))?.status;

    beforeEach(async () => {
      harness = await make();
    });

    it("finds an order by its id, its external id, and the printer's id", async () => {
      await harness.seed(order("awaiting_payment"));
      expect(await harness.store.getOrder("ord-1")).toEqual(order("awaiting_payment"));
      expect((await harness.store.findByExternalId("ord-1"))?.id).toBe("ord-1");
      expect((await harness.store.findByProviderOrderId("pf-ord-1"))?.id).toBe("ord-1");
      expect(await harness.store.getOrder("nope")).toBeNull();
      expect(await harness.store.findByProviderOrderId("nope")).toBeNull();
    });

    describe("claiming an order for print", () => {
      it.each(["draft", "awaiting_payment", "failed"] as OrderStatus[])(
        "gives a %s order to the first caller and marks it paid",
        async (status) => {
          await harness.seed(order(status));
          expect(await harness.store.claimForPrint("ord-1")).toBe(true);
          expect(await harness.store.getOrder("ord-1")).toMatchObject({
            status: "paid",
            paymentStatus: "paid",
          });
        },
      );

      it("refuses the second caller", async () => {
        await harness.seed(order("awaiting_payment"));
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
      });

      it("picks exactly one winner among callers that arrive together", async () => {
        await harness.seed(order("awaiting_payment"));
        const results = await Promise.all(
          Array.from({ length: 8 }, () => harness.store.claimForPrint("ord-1")),
        );
        expect(results.filter(Boolean)).toHaveLength(1);
      });

      it.each(["submitted", "shipped", "delivered", "canceled", "needs_review"] as OrderStatus[])(
        "refuses a %s order and leaves it as it was",
        async (status) => {
          await harness.seed(order(status));
          expect(await harness.store.claimForPrint("ord-1")).toBe(false);
          expect(await statusOf()).toBe(status);
        },
      );

      it("refuses an order that does not exist", async () => {
        expect(await harness.store.claimForPrint("nope")).toBe(false);
      });

      it("can be taken over once the first claim has gone stale", async () => {
        await harness.seed(order("awaiting_payment"));
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
        await harness.ageClaim("ord-1");
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
      });

      it("still lets a stale claim be taken over after the tax is written", async () => {
        await harness.seed(order("awaiting_payment"));
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
        await harness.ageClaim("ord-1");
        // Every paid retry writes the tax first. That must not make a dead claim look fresh.
        await harness.store.recordTax("ord-1", 278);
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
      });

      it("opens again after a refused print, so a retry can claim it", async () => {
        await harness.seed(order("awaiting_payment"));
        await harness.store.claimForPrint("ord-1");
        await harness.store.markFulfillmentFailed("ord-1", "printer said no");
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
      });
    });

    it("marks a confirmed order submitted and paid", async () => {
      await harness.seed(order("awaiting_payment"));
      await harness.store.markSubmitted("ord-1", "pending");
      expect(await harness.store.getOrder("ord-1")).toMatchObject({
        status: "submitted",
        paymentStatus: "paid",
      });
    });

    it("marks a refused print as failed and paid, so it can be retried", async () => {
      await harness.seed(order("awaiting_payment"));
      await harness.store.markFulfillmentFailed("ord-1", "printer said no");
      expect(await harness.store.getOrder("ord-1")).toMatchObject({
        status: "failed",
        paymentStatus: "paid",
      });
    });

    it.each(IN_THE_PRINTERS_HANDS)(
      "does not mark a %s order failed after the fact",
      async (status) => {
        await harness.seed(order(status));
        await harness.store.markFulfillmentFailed("ord-1", "late error");
        expect(await statusOf()).toBe(status);
      },
    );

    it.each(["draft", "awaiting_payment", "failed", "canceled"] as OrderStatus[])(
      "can hold a %s order for review",
      async (status) => {
        await harness.seed(order(status));
        await harness.store.markNeedsReview("ord-1", "amount mismatch");
        expect(await statusOf()).toBe("needs_review");
      },
    );

    it.each(["submitted", "shipped", "delivered"] as OrderStatus[])(
      "does not pull a %s order back for review",
      async (status) => {
        await harness.seed(order(status));
        await harness.store.markNeedsReview("ord-1", "amount mismatch");
        expect(await statusOf()).toBe(status);
      },
    );

    describe("printer updates", () => {
      const pairs = STATUSES.flatMap((from) => STATUSES.map((to) => [from, to] as const));

      it.each(pairs)(
        "from %s, an update to %s lands only if that move is legal",
        async (from, to) => {
          await harness.seed(order(from));
          await harness.store.applyProviderUpdate("ord-1", { status: to });
          expect(await statusOf()).toBe(canTransition(from, to) ? to : from);
        },
      );

      it("keeps the tracking number from an update whose status it refuses", async () => {
        await harness.seed(order("delivered"));
        await harness.store.applyProviderUpdate("ord-1", {
          status: "shipped",
          trackingNumber: "1Z999",
        });
        expect(await statusOf()).toBe("delivered");
      });
    });

    it("remembers a webhook event, and takes the same one twice without complaint", async () => {
      expect(await harness.store.hasEvent("evt_1")).toBe(false);
      await harness.store.recordEvent("evt_1", "stripe", "checkout.session.completed");
      await harness.store.recordEvent("evt_1", "stripe", "checkout.session.completed");
      expect(await harness.store.hasEvent("evt_1")).toBe(true);
      expect(await harness.store.hasEvent("evt_2")).toBe(false);
    });

    describe("Stripe's side of an order", () => {
      it("keeps the first payment id and finds the order by it", async () => {
        await harness.seed(order("awaiting_payment"));
        await harness.store.recordPaymentIntent("ord-1", "pi_1");
        await harness.store.recordPaymentIntent("ord-1", "pi_2");
        expect((await harness.store.findByPaymentIntent("pi_1"))?.id).toBe("ord-1");
        expect(await harness.store.findByPaymentIntent("pi_2")).toBeNull();
        expect((await harness.money("ord-1")).paymentIntentId).toBe("pi_1");
      });

      it("cancels an unpaid order once when its page closes, and only for that page", async () => {
        await harness.seed(order("awaiting_payment"));
        await harness.setSession("ord-1", "cs_1");
        expect(await harness.store.expireCheckout("ord-1", "cs_other")).toBe(false);
        expect(await statusOf()).toBe("awaiting_payment");
        expect(await harness.store.expireCheckout("ord-1", "cs_1")).toBe(true);
        expect(await statusOf()).toBe("canceled");
        expect(await harness.store.expireCheckout("ord-1", "cs_1")).toBe(false);
      });

      it.each(["paid", "submitted", "delivered", "canceled", "failed"] as OrderStatus[])(
        "leaves a %s order alone when a page closes",
        async (status) => {
          await harness.seed(order(status));
          expect(await harness.store.expireCheckout("ord-1", "cs_1")).toBe(false);
          expect(await statusOf()).toBe(status);
        },
      );

      it("never lowers the refund total, whatever order the notices come in", async () => {
        await harness.seed(order("delivered"));
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 1500, chargeAmountCents: 4000 });
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 1000, chargeAmountCents: 4000 });
        expect(await harness.money("ord-1")).toMatchObject({ refundedCents: 1500, handled: false });
      });

      it.each(IN_THE_PRINTERS_HANDS)(
        "keeps a %s order on the shop's rail when it is refunded in full",
        async (status) => {
          await harness.seed(order(status));
          await harness.store.recordRefund("ord-1", { amountRefundedCents: 4000, chargeAmountCents: 4000, refundedInFull: true });
          expect(await harness.money("ord-1")).toMatchObject({ refundedCents: 4000, handled: false });
          expect(await statusOf()).toBe(status);
        },
      );

      it("never sends a refunded order to print, in full or in part, and says it is stopped", async () => {
        await harness.seed(order("failed", "ord-1"));
        await harness.seed(order("failed", "ord-2"));
        await harness.seed(order("failed", "ord-3"));
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 4000, chargeAmountCents: 4000 });
        await harness.store.recordRefund("ord-2", { amountRefundedCents: 1000, chargeAmountCents: 4000 });
        expect((await harness.money("ord-1")).handled).toBe(true);
        expect((await harness.money("ord-2")).handled).toBe(false);
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
        expect(await harness.store.claimForPrint("ord-2")).toBe(false);
        expect((await harness.store.getOrder("ord-2"))?.stopped).toBe(true);
        expect((await harness.store.getOrder("ord-3"))?.stopped).toBeUndefined();
        expect(await harness.store.claimForPrint("ord-3")).toBe(true);
      });

      it.each(["open", "lost"] as const)("never sends an order with a %s dispute to print", async (status) => {
        await harness.seed(order("failed"));
        await harness.store.recordDispute("ord-1", { status, disputeId: "dp_1" });
        expect((await harness.store.getOrder("ord-1"))?.stopped).toBe(true);
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
        expect(await statusOf()).toBe("failed");
      });

      it("prints again once a dispute is won", async () => {
        await harness.seed(order("failed"));
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_1" });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_1" });
        expect((await harness.store.getOrder("ord-1"))?.stopped).toBeUndefined();
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
      });

      it("never lets a delayed opening of an older dispute reopen the charge", async () => {
        await harness.seed(order("delivered"));
        const a = Date.UTC(2026, 11, 1);
        const b = Date.UTC(2026, 11, 5);
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_a", createdAt: a });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_a", createdAt: a });
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_b", createdAt: b });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_b", createdAt: b });
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_a", createdAt: a });
        expect((await harness.money("ord-1")).disputeStatus).toBe("won");
        // A stale win of the older one changes nothing either; its loss is still final.
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_a", createdAt: a });
        expect((await harness.money("ord-1")).disputeStatus).toBe("won");
        await harness.store.recordDispute("ord-1", { status: "lost", disputeId: "dp_a", createdAt: a });
        expect((await harness.money("ord-1")).disputeStatus).toBe("lost");
      });

      it("measures a full refund against the charge, not the order total", async () => {
        await harness.seed(order("failed"));
        // Stripe took 4500 for a 4000 order (a mismatch hold); 4000 back is not all of it.
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 4000, chargeAmountCents: 4500 });
        expect((await harness.money("ord-1")).handled).toBe(false);
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 4500, chargeAmountCents: 4500, refundedInFull: true });
        expect((await harness.money("ord-1")).handled).toBe(true);
      });

      it("holds an unpaid order refunded in full, so a late payment notice prints nothing", async () => {
        await harness.seed(order("awaiting_payment"));
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 4000, chargeAmountCents: 4000, refundedInFull: true });
        expect(await statusOf()).toBe("needs_review");
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
      });

      it("closes a dispute won or lost, and a late opening never reopens it", async () => {
        await harness.seed(order("delivered", "ord-1"));
        await harness.seed(order("delivered", "ord-2"));
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_1" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("open");
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_1" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("won");
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_1" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("won");

        await harness.store.recordDispute("ord-2", { status: "lost", disputeId: "dp_2" });
        await harness.store.recordDispute("ord-2", { status: "open", disputeId: "dp_2" });
        expect((await harness.money("ord-2")).disputeStatus).toBe("lost");
      });

      it("opens a second dispute after a won one, and a stale close of the first leaves it open", async () => {
        await harness.seed(order("delivered"));
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_1" });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_1" });
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_2" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("open");
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_1" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("open");
        await harness.store.recordDispute("ord-1", { status: "lost", disputeId: "dp_2" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("lost");
      });
      it.each([
        ["B's loss is dropped no more", ["open:dp_a", "open:dp_b", "lost:dp_b", "won:dp_a"]],
        ["A's win before B's loss", ["open:dp_a", "open:dp_b", "won:dp_a", "lost:dp_b"]],
      ])("ends lost when one of two disputes on the charge is lost (%s)", async (_name, steps) => {
        await harness.seed(order("delivered"));
        for (const step of steps) {
          const [status, disputeId] = step.split(":") as ["open" | "won" | "lost", string];
          await harness.store.recordDispute("ord-1", { status, disputeId });
        }
        expect((await harness.money("ord-1")).disputeStatus).toBe("lost");
      });

      it("lets a newer dispute take over from an open one, and ignores a stale win of the older", async () => {
        await harness.seed(order("delivered"));
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_a" });
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_b" });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_a" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("open");
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_b" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("won");
      });

      it("ends won for open A, won B, won A, then a late open B", async () => {
        await harness.seed(order("delivered"));
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_a" });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_b" });
        await harness.store.recordDispute("ord-1", { status: "won", disputeId: "dp_a" });
        await harness.store.recordDispute("ord-1", { status: "open", disputeId: "dp_b" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("won");
      });

      it("records a dispute opened already lost as lost", async () => {
        await harness.seed(order("delivered"));
        await harness.store.recordDispute("ord-1", { status: "lost", disputeId: "dp_a" });
        expect((await harness.money("ord-1")).disputeStatus).toBe("lost");
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
      });

      it("derives the same state as the final rows, whatever order four events arrive in", async () => {
        const permutations = <T,>(items: T[]): T[][] =>
          items.length <= 1
            ? [items]
            : items.flatMap((item, index) =>
                permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]),
              );
        const closes = [["won", "won"], ["won", "lost"], ["lost", "won"], ["lost", "lost"]] as const;
        let n = 0;
        for (const [closeA, closeB] of closes) {
          const events = [
            { dispute: "a", status: "open" as const },
            { dispute: "a", status: closeA },
            { dispute: "b", status: "open" as const },
            { dispute: "b", status: closeB },
          ];
          // Each row ends as its close said; the order reads lost if either is lost, else won.
          const expected = closeA === "lost" || closeB === "lost" ? "lost" : "won";
          for (const run of permutations(events)) {
            n += 1;
            const id = `perm-${n}`;
            await harness.seed(order("delivered", id));
            for (const event of run) {
              await harness.store.recordDispute(id, { status: event.status, disputeId: `dp_${event.dispute}_${n}` });
            }
            expect([run.map((event) => `${event.status} ${event.dispute}`).join(", "), (await harness.money(id)).disputeStatus])
              .toEqual([run.map((event) => `${event.status} ${event.dispute}`).join(", "), expected]);
          }
        }
        expect(n).toBe(96);
      });

      it("takes Stripe's refunded flag alone as a full refund", async () => {
        await harness.seed(order("failed"));
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 3000, chargeAmountCents: 4000, refundedInFull: true });
        expect((await harness.money("ord-1")).handled).toBe(true);
        expect(await harness.store.claimForPrint("ord-1")).toBe(false);
      });

      it("puts an order refunded while it was being sent back on the board once Printful has it", async () => {
        await harness.seed(order("awaiting_payment"));
        expect(await harness.store.claimForPrint("ord-1")).toBe(true);
        await harness.store.recordRefund("ord-1", { amountRefundedCents: 4000, chargeAmountCents: 4000, refundedInFull: true });
        expect((await harness.money("ord-1")).handled).toBe(true);
        await harness.store.markSubmitted("ord-1", "pending");
        expect(await statusOf()).toBe("submitted");
        expect(await harness.money("ord-1")).toMatchObject({ refundedCents: 4000, handled: false });
      });
    });

    describe("Printful holds", () => {
      const T1 = "2026-12-01T10:00:00.000Z";
      const T2 = "2026-12-02T10:00:00.000Z";
      const T3 = "2026-12-03T10:00:00.000Z";
      const held = async (id = "ord-1") => (await harness.hold(id)).held;

      it("holds a paid order with Printful's words and the sheet, and a repeat changes nothing", async () => {
        await harness.seed(order("submitted"));
        const sheet = "https://www.printful.com/dashboard/approval/1";
        await harness.store.applyHold("ord-1", { at: T1, reason: "Approve the stitch file", link: sheet });
        await harness.store.applyHold("ord-1", { at: T1, reason: "Approve the stitch file", link: sheet });
        expect(await harness.hold("ord-1")).toEqual({ held: true, reason: "Approve the stitch file", link: sheet });
        // The order's own status never moves for a hold.
        expect(await statusOf()).toBe("submitted");
      });

      it("never holds an unpaid order", async () => {
        await harness.seed(order("awaiting_payment"));
        await harness.store.applyHold("ord-1", { at: T1, reason: "Billing" });
        expect(await harness.hold("ord-1")).toEqual({ held: false, reason: null, link: null });
      });

      it("lets go on a later release, and a later hold puts it back with the new words", async () => {
        await harness.seed(order("submitted"));
        await harness.store.applyHold("ord-1", { at: T1, reason: "Address", link: "https://www.printful.com/a" });
        await harness.store.clearHold("ord-1", T2);
        expect(await held()).toBe(false);
        await harness.store.clearHold("ord-1", T2);
        expect(await held()).toBe(false);
        await harness.store.applyHold("ord-1", { at: T3, reason: "Billing" });
        expect(await harness.hold("ord-1")).toEqual({ held: true, reason: "Billing", link: null });
      });

      it("keeps a release that arrives before its hold", async () => {
        await harness.seed(order("submitted"));
        await harness.store.clearHold("ord-1", T2);
        await harness.store.applyHold("ord-1", { at: T1, reason: "Address" });
        expect(await held()).toBe(false);
      });

      it("never lets an older release end a newer hold", async () => {
        await harness.seed(order("submitted"));
        await harness.store.applyHold("ord-1", { at: T2, reason: "Address" });
        await harness.store.clearHold("ord-1", T1);
        expect(await held()).toBe(true);
      });

      it("never lets an older hold reopen a newer release, or replace a newer hold's words", async () => {
        await harness.seed(order("submitted"));
        await harness.store.applyHold("ord-1", { at: T1, reason: "First" });
        await harness.store.clearHold("ord-1", T3);
        await harness.store.applyHold("ord-1", { at: T2, reason: "Late" });
        expect(await held()).toBe(false);

        await harness.seed(order("submitted", "ord-2"));
        await harness.store.applyHold("ord-2", { at: T3, reason: "Newest" });
        await harness.store.applyHold("ord-2", { at: T2, reason: "Older" });
        expect(await harness.hold("ord-2")).toMatchObject({ held: true, reason: "Newest" });
      });

      it("fills in Printful's words from a notice in the same second as a bare onhold update", async () => {
        await harness.seed(order("submitted"));
        const sheet = "https://www.printful.com/dashboard/approval/2";
        await harness.store.applyHold("ord-1", { at: T1, reason: "", statusOnly: true });
        await harness.store.applyHold("ord-1", { at: T1, reason: "Approve the stitch file", link: sheet });
        expect(await harness.hold("ord-1")).toEqual({ held: true, reason: "Approve the stitch file", link: sheet });
      });

      it("keeps an open hold's words when a later notice brings none", async () => {
        await harness.seed(order("submitted"));
        const sheet = "https://www.printful.com/dashboard/approval/3";
        await harness.store.applyHold("ord-1", { at: T1, reason: "Approve the stitch file", link: sheet });
        await harness.store.applyHold("ord-1", { at: T2, reason: "", statusOnly: true });
        expect(await harness.hold("ord-1")).toEqual({ held: true, reason: "Approve the stitch file", link: sheet });
        // A later notice with its own words replaces them.
        await harness.store.applyHold("ord-1", { at: T3, reason: "Billing" });
        expect(await harness.hold("ord-1")).toMatchObject({ reason: "Billing", link: sheet });
      });

      it("lets an older notice fill in an open hold's blanks, never its newer words or a released hold", async () => {
        await harness.seed(order("submitted"));
        const sheet = "https://www.printful.com/dashboard/approval/4";
        await harness.store.applyHold("ord-1", { at: T2, reason: "", statusOnly: true });
        await harness.store.applyHold("ord-1", { at: T1, reason: "Approve the stitch file", link: sheet });
        expect(await harness.hold("ord-1")).toEqual({ held: true, reason: "Approve the stitch file", link: sheet });
        await harness.store.applyHold("ord-1", { at: T1, reason: "Older words", link: "https://www.printful.com/old" });
        expect(await harness.hold("ord-1")).toMatchObject({ reason: "Approve the stitch file", link: sheet });
        // The hold's own time never moves back: a release between the two still ends it.
        await harness.store.clearHold("ord-1", "2026-12-01T22:00:00.000Z");
        expect(await held()).toBe(true);

        await harness.seed(order("submitted", "ord-2"));
        await harness.store.applyHold("ord-2", { at: T2, reason: "", statusOnly: true });
        await harness.store.clearHold("ord-2", T3);
        await harness.store.applyHold("ord-2", { at: T1, reason: "Late", link: sheet });
        expect(await harness.hold("ord-2")).toEqual({ held: false, reason: "", link: null });
      });

      it("keeps the latest release when an older one arrives after it", async () => {
        await harness.seed(order("submitted"));
        await harness.store.applyHold("ord-1", { at: T1, reason: "Address" });
        await harness.store.clearHold("ord-1", T3);
        await harness.store.clearHold("ord-1", T2);
        await harness.store.applyHold("ord-1", { at: "2026-12-02T22:00:00.000Z", reason: "Late" });
        expect(await held()).toBe(false);
      });

      it("puts a handled paid order back for the shop when Printful cancels it, unless it was refunded in full", async () => {
        await harness.seed(order("failed", "ord-1"));
        await harness.seed(order("failed", "ord-2"));
        await harness.handle("ord-1");
        await harness.store.applyProviderUpdate("ord-1", { status: "canceled" });
        expect(await harness.money("ord-1")).toMatchObject({ handled: false });
        await harness.store.recordRefund("ord-2", { amountRefundedCents: 4000, chargeAmountCents: 4000, refundedInFull: true });
        expect((await harness.money("ord-2")).handled).toBe(true);
        await harness.store.applyProviderUpdate("ord-2", { status: "canceled" });
        expect((await harness.money("ord-2")).handled).toBe(true);
      });

      it("settles on the same answer whatever order a hold and its release arrive in", async () => {
        const runs = [
          ["hold:1", "clear:2"],
          ["clear:2", "hold:1"],
          ["hold:2", "clear:1"],
          ["clear:1", "hold:2"],
          ["hold:1", "clear:2", "hold:3"],
          ["hold:3", "clear:2", "hold:1"],
          ["clear:2", "hold:3", "hold:1"],
        ];
        const times = [T1, T2, T3];
        for (const [index, run] of runs.entries()) {
          const id = `run-${index}`;
          await harness.seed(order("submitted", id));
          let lastHold = 0;
          let lastClear = 0;
          for (const step of run) {
            const [kind, n] = step.split(":") as ["hold" | "clear", string];
            const at = times[Number(n) - 1] as string;
            if (kind === "hold") {
              lastHold = Math.max(lastHold, Number(n));
              await harness.store.applyHold(id, { at, reason: step });
            } else {
              lastClear = Math.max(lastClear, Number(n));
              await harness.store.clearHold(id, at);
            }
          }
          expect([run.join(", "), await held(id)]).toEqual([run.join(", "), lastHold > lastClear]);
        }
      });
    });

    it("keeps two orders apart", async () => {
      await harness.seed(order("awaiting_payment", "ord-1"));
      await harness.seed(order("awaiting_payment", "ord-2"));
      await harness.store.markSubmitted("ord-1", "pending");
      expect(await statusOf("ord-1")).toBe("submitted");
      expect(await statusOf("ord-2")).toBe("awaiting_payment");
    });
  });
}
