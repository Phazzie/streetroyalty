import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { TEE, seedDesign, seedUser } from "../../test/seed.ts";
import { addToCart } from "./cart.server.ts";
import { publishDesign } from "./designs.server.ts";

const MIGRATION = readFileSync(
  new URL("../../../migrations/0030_delete_dec4_test_data.sql", import.meta.url),
  "utf8",
);

async function runMigration() {
  const sql = await getSql();
  // The migration ran on the empty test database already. Run it again on these rows, a statement at a time.
  const statements = MIGRATION.replace(/^--.*$/gm, "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  for (const statement of statements) await sql.query(statement);
}

async function count(table: string, where: string): Promise<number> {
  const sql = await getSql();
  const rows = await sql.query(`select count(*)::int as n from ${table} where ${where}`);
  return Number((rows as unknown as { rows?: { n: number }[] }).rows?.[0]?.n ?? (rows as unknown as { n: number }[])[0]?.n);
}

beforeEach(async () => {
  await truncateAll();
});

describe("deleting the Dec 4 test data", () => {
  it("deletes the wc-*@example.com accounts and everything they made, and nobody else's", async () => {
    await seedUser("wc", "WC-stores-ab12cd@example.com");
    await seedUser("real", "maker@example.com");
    await seedUser("near", "wcfan@example.com");
    await seedUser("shopper", "shopper@example.com");
    const test = await seedDesign("wc");
    const draft = await seedDesign("wc");
    const real = await seedDesign("real");
    const near = await seedDesign("near");
    await publishDesign("wc", test.id);
    await publishDesign("real", real.id);
    await publishDesign("near", near.id);
    await addToCart("shopper", test.id, TEE.variantId);
    await addToCart("shopper", real.id, TEE.variantId);
    await addToCart("wc", draft.id, TEE.variantId);

    const sql = await getSql();
    await sql`insert into session ("id", "expiresAt", "token", "userId", "createdAt", "updatedAt")
      values ('s-wc', now() + interval '1 day', 'tok-wc', 'wc', now(), now())`;
    await sql`insert into follows (follower_id, maker_id) values ('shopper', 'wc'), ('shopper', 'real')`;
    await sql`insert into profiles (user_id, handle, display_name) values ('wc', 'wc', 'WC'), ('real', 'real', 'Real')`;

    await runMigration();

    expect(await count(`"user"`, `id = 'wc'`)).toBe(0);
    expect(await count("session", `"userId" = 'wc'`)).toBe(0);
    expect(await count("designs", `user_id = 'wc'`)).toBe(0);
    expect(await count("print_files", `user_id = 'wc'`)).toBe(0);
    expect(await count("cart_items", `user_id = 'wc' or design_id = '${test.id}'`)).toBe(0);
    expect(await count("follows", `maker_id = 'wc'`)).toBe(0);
    expect(await count("profiles", `user_id = 'wc'`)).toBe(0);

    // Everyone else, including an address that only starts with "wc", keeps everything.
    for (const id of ["real", "near", "shopper"]) expect(await count(`"user"`, `id = '${id}'`)).toBe(1);
    expect(await count("designs", `id in ('${real.id}', '${near.id}') and status = 'published'`)).toBe(2);
    expect(await count("cart_items", `user_id = 'shopper' and design_id = '${real.id}'`)).toBe(1);
    expect(await count("follows", `maker_id = 'real'`)).toBe(1);
    expect(await count("profiles", `user_id = 'real'`)).toBe(1);
    expect(await count("print_files", `user_id = 'real'`)).toBeGreaterThan(0);
  });

  it("keeps a live order as a record, even one a test account placed", async () => {
    await seedUser("wc", "wc-buyer@example.com");
    const sql = await getSql();
    for (const [id, sandbox] of [
      ["o-sandbox", true],
      ["o-live", false],
    ] as const) {
      await sql`insert into orders (id, user_id, status, subtotal_cents, shipping_cents, total_cents, shipping_method,
          recipient_json, items_json, provider, sandbox)
        values (${id}, 'wc', 'paid', 100, 0, 100, 'STANDARD', '{}', '[]', 'sandbox', ${sandbox})`;
    }
    await runMigration();
    const left = await sql<{ id: string }>`select id from orders`;
    expect(left.map((row) => row.id)).toEqual(["o-live"]);
  });

  it("keeps a test account's artwork while a live order still points at it", async () => {
    await seedUser("wc", "wc-maker@example.com");
    await seedUser("buyer", "buyer@example.com");
    const sql = await getSql();
    for (const id of ["pf-live", "pf-sandbox", "pf-unused"]) {
      await sql`insert into print_files (id, user_id, mime, data_base64) values (${id}, 'wc', 'image/png', 'AA==')`;
    }
    for (const [id, sandbox, file] of [
      ["o-live", false, "pf-live"],
      ["o-sandbox", true, "pf-sandbox"],
    ] as const) {
      const items = JSON.stringify([{ files: [{ url: `https://streetroyalty.com/api/print-files/${file}?sig=x` }] }]);
      await sql`insert into orders (id, user_id, status, subtotal_cents, shipping_cents, total_cents, shipping_method,
          recipient_json, items_json, provider, sandbox)
        values (${id}, 'buyer', 'paid', 100, 0, 100, 'STANDARD', '{}', ${items}, 'printful', ${sandbox})`;
    }
    await runMigration();
    const left = await sql<{ id: string }>`select id from print_files order by id`;
    expect(left.map((row) => row.id)).toEqual(["pf-live"]);
  });
});
