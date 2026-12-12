import { beforeEach } from "vitest";
import { getSql } from "../db.ts";
import { dbStore } from "./orders.server.ts";
import { orderStoreContract } from "../../test/contracts/order-store.contract.ts";
import { truncateAll } from "../../test/db.ts";
import { seedOrderRow } from "../../test/seed-order.ts";

beforeEach(truncateAll);

orderStoreContract("SQL", async () => {
  const sql = await getSql();
  return {
    store: dbStore(sql),
    seed: (order) => seedOrderRow(order),
    async ageClaim(id) {
      await sql`update orders set updated_at = now() - interval '1 hour' where id = ${id}`;
    },
    async setSession(id, sessionId) {
      await sql`update orders set payment_session_id = ${sessionId} where id = ${id}`;
    },
    async money(id) {
      const [row] = await sql<{
        payment_intent_id: string | null;
        refunded_cents: number;
        handled: boolean;
        dispute_status: string | null;
      }>`
        select payment_intent_id, refunded_cents, shop_handled_at is not null as handled, dispute_status
        from orders where id = ${id}
      `;
      return {
        paymentIntentId: row?.payment_intent_id ?? null,
        refundedCents: Number(row?.refunded_cents ?? 0),
        handled: row?.handled === true,
        disputeStatus: row?.dispute_status ?? null,
      };
    },
    async handle(id) {
      await sql`update orders set shop_handled_at = now() where id = ${id}`;
    },
    async hold(id) {
      const [row] = await sql<{ held: boolean; hold_reason: string | null; hold_link: string | null }>`
        select coalesce(held_at > hold_cleared_at or (held_at is not null and hold_cleared_at is null), false) as held,
          hold_reason, hold_link
        from orders where id = ${id}
      `;
      return { held: row?.held === true, reason: row?.hold_reason ?? null, link: row?.hold_link ?? null };
    },
  };
});
