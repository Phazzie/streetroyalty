import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedOrderRow } from "../../test/seed-order.ts";
import { seedUser } from "../../test/seed.ts";

/**
 * Mark handled reads the order, then writes. A refund or a dispute that lands between the two
 * must not let the write end a hold on what the read saw. The read is caught, and the money
 * lands right after it, as a Stripe webhook would.
 */

const between = vi.hoisted(() => ({ run: null as null | ((sql: Sql) => Promise<void>) }));

vi.mock("../db.ts", async (original) => {
  const real = await original<typeof import("../db.ts")>();
  const wrap = (sql: Sql): Sql => {
    const tagged = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const rows = await sql(strings, ...values);
      const hook = between.run;
      if (hook && strings.join("?").includes("from orders where id = ? and payment_status = 'paid'")) {
        between.run = null;
        await hook(sql);
      }
      return rows;
    }) as Sql;
    tagged.query = sql.query.bind(sql);
    return tagged;
  };
  return { ...real, getSql: async () => wrap(await real.getSql()) };
});

const { getSql } = await import("../db.ts");
const { dbStore } = await import("./orders.server.ts");
const { listShopOrders, markShopOrderHandled } = await import("./shop-orders.server.ts");

beforeEach(async () => {
  between.run = null;
  await truncateAll();
  await seedUser("boss", "boss@example.com");
  process.env.STUDIO_ADMIN_EMAILS = "boss@example.com";
  await seedOrderRow({ id: "h1", status: "submitted", paymentStatus: "paid", totalCents: 3500, providerOrderId: "pf-h1" });
  await dbStore(await getSql()).applyHold("h1", { at: "2026-12-01T10:00:00.000Z", reason: "Approve", statusOnly: true });
});

describe("marking a held order handled while money goes back", () => {
  it.each([
    ["a part refund", (sql: Sql) => dbStore(sql).recordRefund("h1", { amountRefundedCents: 500, chargeAmountCents: 3500 })],
    ["a dispute", (sql: Sql) => dbStore(sql).recordDispute("h1", { status: "open", disputeId: "dp_h1" })],
  ])("refuses, and leaves it on the rail as money back (%s)", async (_name, money) => {
    between.run = money;
    await expect(markShopOrderHandled("boss", "h1")).rejects.toThrow(/not waiting/);
    expect((await listShopOrders("boss")).stuck.map((row) => [row.id, row.stuck])).toEqual([["h1", "refunded"]]);
  });
});
