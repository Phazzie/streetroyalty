import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign } from "../../test/seed.ts";
import { handleSkeleton } from "./handles.ts";
import { ensureProfile, makerPage, myProfile, updateProfile } from "./makers.server.ts";

const TOO_CLOSE = "That handle is too close to one that's taken. Try another.";
const ONCE_A_DAY = "You can change your handle once a day. Try again tomorrow.";

async function namedUser(id: string, name: string): Promise<void> {
  const sql = await getSql();
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified")
    values (${id}, ${name}, ${`${id}@example.com`}, true)
  `;
}

/** A maker with exactly this handle, inserted directly. */
async function makerAt(id: string, handle: string): Promise<void> {
  await namedUser(id, id);
  const sql = await getSql();
  await sql`insert into profiles (user_id, handle, display_name) values (${id}, ${handle}, ${`Maker ${id}`})`;
}

/** A rename as if the last one was over a day ago. */
async function rename(id: string, handle: string) {
  const sql = await getSql();
  await sql`update profiles set handle_changed_at = null where user_id = ${id}`;
  const current = await myProfile(id);
  return updateProfile(id, { name: current.name, handle, bio: current.bio });
}

async function holds(id: string): Promise<string[]> {
  const sql = await getSql();
  const rows = await sql<{ handle: string }>`
    select handle from handle_holds where user_id = ${id} order by handle
  `;
  return rows.map((row) => row.handle);
}

beforeEach(async () => {
  await truncateAll();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a handle that reads like another maker's", () => {
  beforeEach(async () => {
    await makerAt("tz", "trizzy");
    await makerAt("bo", "bo_k");
  });

  it("is refused to anyone else", async () => {
    for (const handle of ["tr1zzy", "trizzy_", "t_rizzy", "TRlZZY"])
      await expect(rename("bo", handle), handle).rejects.toThrow(TOO_CLOSE);
    expect((await myProfile("bo")).handle).toBe("bo_k");
  });

  it("is the owner's to take", async () => {
    expect((await rename("tz", "trizzy_")).handle).toBe("trizzy_");
  });

  it("never comes out of a starting handle", async () => {
    await namedUser("tr", "Tr1zzy");
    await namedUser("sh", "Shop");
    const tr = await ensureProfile("tr");
    expect(handleSkeleton(tr.handle)).not.toBe("trlzzy");
    expect(tr.handle).toBe("tr1zzy2");
    const sh = await ensureProfile("sh");
    expect(sh.handle).toMatch(/^maker\d+$/);
  });

  it("is left alone when it was there before the rule, while the handle stays", async () => {
    await makerAt("old", "tr1zzy");
    const saved = await updateProfile("old", { name: "Old", handle: "tr1zzy", bio: "Still here." });
    expect(saved).toMatchObject({ handle: "tr1zzy", bio: "Still here." });
  });
});

describe("a handle its maker left", () => {
  beforeEach(async () => {
    await makerAt("a", "ada");
    await makerAt("b", "bo_k");
    await rename("a", "ada_k");
  });

  it("is held for them, and its page leads to the new handle", async () => {
    await expect(rename("b", "ada")).rejects.toThrow(TOO_CLOSE);
    await expect(rename("b", "ad4")).rejects.toThrow(TOO_CLOSE);
    expect(await makerPage(null, "ada")).toEqual({ moved: "ada_k" });
    expect(await makerPage(null, "@ADA")).toEqual({ moved: "ada_k" });
    const sql = await getSql();
    const rows = await sql<{ days: number }>`
      select round(extract(epoch from held_until - now()) / 86400)::int as days
      from handle_holds where handle = 'ada'
    `;
    expect(rows[0]?.days).toBe(90);
  });

  it("comes back to them, and that ends the hold", async () => {
    expect((await rename("a", "ada")).handle).toBe("ada");
    expect(await holds("a")).toEqual(["ada_k"]);
    // ada_k is held now, and ada is a live page again.
    expect(await makerPage(null, "ada_k")).toEqual({ moved: "ada" });
  });

  it("is free again once the hold runs out", async () => {
    const sql = await getSql();
    await sql`update handle_holds set held_until = now() - interval '1 second' where handle = 'ada'`;
    expect((await rename("b", "ada")).handle).toBe("ada");
    await expect(makerPage("b", "ada")).resolves.toMatchObject({
      maker: { handle: "ada", isMe: true },
    });
  });

  it("always leads to where the maker is now", async () => {
    await rename("a", "ada_c");
    expect(await makerPage(null, "ada")).toEqual({ moved: "ada_c" });
    expect(await makerPage(null, "ada_k")).toEqual({ moved: "ada_c" });
  });

  it("is one of three at most; a fourth rename drops the oldest", async () => {
    const sql = await getSql();
    await rename("a", "ada_two");
    await rename("a", "ada_three");
    // Make the order plain, whatever the clock did between statements.
    await sql`update handle_holds set created_at = now() - interval '3 days' where handle = 'ada'`;
    await sql`update handle_holds set created_at = now() - interval '2 days' where handle = 'ada_k'`;
    await sql`update handle_holds set created_at = now() - interval '1 day' where handle = 'ada_two'`;
    await rename("a", "ada_four");
    expect(await holds("a")).toEqual(["ada_k", "ada_three", "ada_two"]);
    await expect(makerPage(null, "ada")).rejects.toThrow("No maker goes by that handle.");
  });

  it("logs a hold it could not write, and the rename still lands", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sql = await getSql();
    await sql`alter table handle_holds add constraint no_ada_k check (handle <> 'ada_k')`;
    try {
      expect((await rename("a", "ada_x")).handle).toBe("ada_x");
    } finally {
      await sql`alter table handle_holds drop constraint no_ada_k`;
    }
    // Nothing personal: not the handle, not the account. Just the database's error code.
    expect(errors.mock.calls).toEqual([["[makers] an old handle's hold was not written (23514)"]]);
  });
});

describe("a maker with pieces on the rack", () => {
  it("keeps every handle they leave for good, since tags carry it", async () => {
    await makerAt("a", "ada");
    await makerAt("b", "bo_k");
    await seedDesign("a", { title: "Tagged Tee", published: true });
    await rename("a", "ada_k");
    const sql = await getSql();
    const forever = await sql<{ forever: boolean }>`
      select held_until = 'infinity'::timestamptz as forever from handle_holds where handle = 'ada'
    `;
    expect(forever[0]?.forever).toBe(true);
    // Three more renames would drop a hold that runs out. This one stays.
    await rename("a", "ada_two");
    await rename("a", "ada_three");
    await rename("a", "ada_four");
    await rename("a", "ada_five");
    expect(await holds("a")).toContain("ada");
    expect(await makerPage(null, "ada")).toEqual({ moved: "ada_five" });
    await expect(rename("b", "ada")).rejects.toThrow(TOO_CLOSE);
  });
});

describe("renaming", () => {
  beforeEach(async () => {
    await makerAt("a", "ada");
  });

  it("changes the handle at most once a day, and still saves the rest", async () => {
    await updateProfile("a", { name: "Ada", handle: "ada_k", bio: "" });
    await expect(updateProfile("a", { name: "Ada", handle: "ada_j", bio: "" })).rejects.toThrow(
      ONCE_A_DAY,
    );
    expect((await myProfile("a")).handle).toBe("ada_k");
    // Taking the old one back counts as a change too.
    await expect(updateProfile("a", { name: "Ada", handle: "ada", bio: "" })).rejects.toThrow(
      ONCE_A_DAY,
    );
    // The name and bio still save while the handle stays.
    expect(await updateProfile("a", { name: "Ada K", handle: "ada_k", bio: "New." })).toMatchObject(
      { name: "Ada K", handle: "ada_k", bio: "New." },
    );
    const sql = await getSql();
    await sql`update profiles set handle_changed_at = now() - interval '25 hours'`;
    expect((await updateProfile("a", { name: "Ada K", handle: "ada_j" })).handle).toBe("ada_j");
  });
});
