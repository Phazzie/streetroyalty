import { CLAIM_HOLD_MS } from "./order-flow.ts";
import { orderStoreContract } from "../../test/contracts/order-store.contract.ts";
import { memoryStore } from "../../test/fakes/memory-store.ts";

orderStoreContract("in memory", async () => {
  const store = memoryStore([]);
  return {
    store,
    async seed(order) {
      store.orders.set(order.id, { ...order });
    },
    async ageClaim(id) {
      store.claims.set(id, Date.now() - CLAIM_HOLD_MS - 1);
    },
    async setSession(id, sessionId) {
      store.money.set(id, { refundedCents: 0, handled: false, disputes: new Map(), ...store.money.get(id), sessionId });
    },
    async money(id) {
      const known = store.money.get(id);
      return {
        paymentIntentId: known?.paymentIntentId ?? null,
        refundedCents: known?.refundedCents ?? 0,
        handled: known?.handled ?? false,
        disputeStatus: known?.disputeStatus ?? null,
      };
    },
    async handle(id) {
      store.money.set(id, { refundedCents: 0, disputes: new Map(), ...store.money.get(id), handled: true });
    },
    async hold(id) {
      const known = store.holds.get(id);
      return { held: store.isHeld(id), reason: known?.reason ?? null, link: known?.link ?? null };
    },
  };
});
