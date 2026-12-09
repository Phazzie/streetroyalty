import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { TEE, seedDesign, seedUser } from "../../test/seed.ts";
import { addToCart } from "./cart.server.ts";
import { publishDesign } from "./designs.server.ts";

const MIGRATION = readFileSync(
  new URL("../../../migrations/0027_take_down_dec4_test_pieces.sql", import.meta.url),
  "utf8",
);

async function statusOf(id: string): Promise<string> {
  const sql = await getSql();
  const rows = await sql<{ status: string }>`select status from designs where id = ${id}`;
  return rows[0]?.status ?? "";
}

beforeEach(async () => {
  await truncateAll();
});

describe("taking the Dec 4 test pieces off the rack", () => {
  it("drafts only pieces by wc-*@example.com accounts, and keeps everyone else's", async () => {
    await seedUser("wc", "wc-stores-ab12cd@example.com");
    await seedUser("real", "maker@example.com");
    await seedUser("near", "wcfan@example.com");
    await seedUser("shopper", "shopper@example.com");
    const test = await seedDesign("wc");
    const real = await seedDesign("real");
    const near = await seedDesign("near");
    for (const [owner, design] of [
      ["wc", test],
      ["real", real],
      ["near", near],
    ] as const) {
      await publishDesign(owner, design.id);
    }
    await addToCart("shopper", test.id, TEE.variantId);
    await addToCart("shopper", real.id, TEE.variantId);
    // A piece the test account never published is not touched, nor is its own cart line.
    const kept = await seedDesign("wc");
    await addToCart("wc", kept.id, TEE.variantId);

    const sql = await getSql();
    // The migration ran on the empty test database already. Run it again on these rows, a statement at a time.
    const statements = MIGRATION.replace(/^--.*$/gm, "")
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean);
    for (const statement of statements) await sql.query(statement);

    expect(await statusOf(test.id)).toBe("draft");
    expect(await statusOf(real.id)).toBe("published");
    expect(await statusOf(near.id)).toBe("published");
    const cart = await sql<{
      design_id: string;
    }>`select design_id from cart_items where user_id = 'shopper'`;
    expect(cart.map((row) => row.design_id)).toEqual([real.id]);
    expect(await statusOf(kept.id)).toBe("draft");
    const own = await sql<{
      design_id: string;
    }>`select design_id from cart_items where user_id = 'wc'`;
    expect(own.map((row) => row.design_id)).toEqual([kept.id]);
    // Nothing is deleted: the account and its piece are still there.
    expect(await sql`select id from "user" where id = 'wc'`).toHaveLength(1);
    expect(await sql`select id from designs where id = ${test.id}`).toHaveLength(1);
  });
});
