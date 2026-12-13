import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign, seedUser } from "../../test/seed.ts";
import { recomputeRetailCents } from "./retail.server.ts";

beforeEach(truncateAll);

describe("rack price refresh", () => {
  it("continues after the last design a deadline left unfinished", async () => {
    await seedUser("ada");
    const one = await seedDesign("ada", { title: "One" });
    const two = await seedDesign("ada", { title: "Two" });
    const sql = await getSql();
    await sql`update designs set retail_cents = 1`;
    const ordered = [one.id, two.id].sort();

    let checks = 0;
    const updated = await recomputeRetailCents(5_000, () => {
      checks += 1;
      return checks === 1 ? 0 : 10_000;
    });
    expect(updated).toBe(1);

    const mid = await sql<{ id: string; retail_cents: number }>`
      select id, retail_cents from designs order by id
    `;
    expect(Number(mid.find((row) => row.id === ordered[0])?.retail_cents)).not.toBe(1);
    expect(Number(mid.find((row) => row.id === ordered[1])?.retail_cents)).toBe(1);

    const cursor = await sql<{ after_id: string | null }>`
      select after_id from retail_recompute where id = 1
    `;
    expect(cursor[0]?.after_id).toBe(ordered[0]);

    await recomputeRetailCents(5_000, () => 0);
    const done = await sql<{ id: string; retail_cents: number }>`
      select id, retail_cents from designs order by id
    `;
    expect(Number(done.find((row) => row.id === ordered[1])?.retail_cents)).not.toBe(1);
    const cleared = await sql<{ after_id: string | null }>`
      select after_id from retail_recompute where id = 1
    `;
    expect(cleared[0]?.after_id).toBeNull();
  });
});
