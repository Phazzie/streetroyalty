import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { handleSkeleton, RESERVED_HANDLES } from "./handles.ts";

beforeEach(async () => {
  await truncateAll();
});

// The look-alikes the rules refuse, the handles they keep, and every digit and swap.
const HANDLES = [
  "ADM1N",
  "adm1n",
  "admin_",
  "a_d_m_i_n",
  "0wner",
  "r00t",
  "supp0rt",
  "str33t_royalty",
  "streetr0yalty2",
  "ch3y_s0ciety",
  "adm1n2",
  "ada",
  "martin",
  "maker2",
  "lil_ada",
  "t_rizzy",
  "tr1zzy",
  "trizzy_",
  "corn_vvave",
  "rrnvvv",
  "_0123456789_",
  "iiii",
  ...RESERVED_HANDLES,
];

describe("the database reads a handle the way the site does", () => {
  it("stores the same skeleton on a profile as handleSkeleton gives", async () => {
    const sql = await getSql();
    for (const [index, handle] of HANDLES.entries()) {
      await sql`
        insert into profiles (user_id, handle, display_name)
        values (${`u${index}`}, ${handle}, 'Maker')
      `;
    }
    const rows = await sql<{ handle: string; handle_skeleton: string }>`
      select handle, handle_skeleton from profiles
    `;
    expect(rows).toHaveLength(HANDLES.length);
    for (const row of rows)
      expect(row.handle_skeleton, row.handle).toBe(handleSkeleton(row.handle));
  });

  it("stores the same skeleton on a held handle", async () => {
    const sql = await getSql();
    for (const handle of HANDLES) {
      await sql`
        insert into handle_holds (handle, user_id, held_until)
        values (${handle}, 'u1', now() + interval '1 day')
      `;
    }
    const rows = await sql<{ handle: string; skeleton: string }>`
      select handle, skeleton from handle_holds
    `;
    expect(rows).toHaveLength(HANDLES.length);
    for (const row of rows) expect(row.skeleton, row.handle).toBe(handleSkeleton(row.handle));
  });
});
