import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign } from "../../test/seed.ts";
import { handleSkeleton } from "./handles.ts";
import {
  ensureProfile,
  makerPage,
  myProfile,
  saveProfileFrom,
  updateProfile,
} from "./makers.server.ts";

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

/** A day and an hour go by for this maker: every time on their rows moves back. */
async function dayPasses(id: string): Promise<void> {
  const sql = await getSql();
  await sql`
    update profiles
    set created_at = created_at - interval '25 hours',
      handle_changed_at = handle_changed_at - interval '25 hours'
    where user_id = ${id}
  `;
  await sql`update designs set updated_at = updated_at - interval '25 hours' where user_id = ${id}`;
  await sql`
    update handle_holds
    set created_at = created_at - interval '25 hours', held_until = held_until - interval '25 hours'
    where user_id = ${id}
  `;
}

/** A rename a day after the last one. */
async function rename(id: string, handle: string) {
  await dayPasses(id);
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

  it("is free again once the hold runs out, and no longer leads anywhere", async () => {
    const sql = await getSql();
    await sql`update handle_holds set held_until = now() - interval '1 second' where handle = 'ada'`;
    await expect(makerPage(null, "ada")).rejects.toThrow("No maker goes by that handle.");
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
    await rename("a", "ada_two");
    await rename("a", "ada_three");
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

/** Whether each of a maker's holds is kept for good, by handle. */
async function forGood(id: string): Promise<Record<string, boolean>> {
  const sql = await getSql();
  const rows = await sql<{ handle: string; forever: boolean }>`
    select handle, held_until = 'infinity'::timestamptz as forever
    from handle_holds where user_id = ${id} order by handle
  `;
  return Object.fromEntries(rows.map((row) => [row.handle, row.forever]));
}

describe("a maker with pieces on the rack", () => {
  beforeEach(async () => {
    await makerAt("a", "ada");
    await makerAt("b", "bo_k");
  });

  it("keeps a handle for good when a piece went up under it, since tags carry it", async () => {
    await seedDesign("a", { title: "Tagged Tee", published: true });
    await rename("a", "ada_k");
    expect(await forGood("a")).toEqual({ ada: true });
    await expect(rename("b", "ada")).rejects.toThrow(TOO_CLOSE);
    expect(await makerPage(null, "ada")).toEqual({ moved: "ada_k" });
  });

  it("can't squat handles: one piece, then a rename a day, holds only the first for good", async () => {
    await seedDesign("a", { title: "Tagged Tee", published: true });
    for (const wanted of ["want_one", "want_two", "want_three", "want_four", "want_five"])
      await rename("a", wanted);
    // ada had the piece; the rest never did, so they run out, and only three are kept.
    expect(await forGood("a")).toEqual({
      ada: true,
      want_four: false,
      want_three: false,
      want_two: false,
    });
    expect((await rename("b", "want_one")).handle).toBe("want_one");
  });

  it("keeps three for good at most: a fourth turns the oldest into a 90-day hold", async () => {
    for (const [index, next] of ["h_two", "h_three", "h_four", "h_five"].entries()) {
      await seedDesign("a", { title: `Tee ${index}`, published: true });
      await rename("a", next);
    }
    expect(await forGood("a")).toEqual({ ada: false, h_two: true, h_three: true, h_four: true });
    const sql = await getSql();
    const rows = await sql<{ days: number }>`
      select round(extract(epoch from held_until - now()) / 86400)::int as days
      from handle_holds where handle = 'ada'
    `;
    expect(rows[0]?.days).toBe(90);
    // Still held from anyone else for now.
    await expect(rename("b", "ada")).rejects.toThrow(TOO_CLOSE);
  });

  it("leads to the new handle for 90 days only, and still keeps it after that", async () => {
    await seedDesign("a", { title: "Tagged Tee", published: true });
    await rename("a", "ada_k");
    const sql = await getSql();
    await sql`update handle_holds set created_at = now() - interval '91 days' where handle = 'ada'`;
    await expect(makerPage(null, "ada")).rejects.toThrow("No maker goes by that handle.");
    await expect(rename("b", "ada")).rejects.toThrow(TOO_CLOSE);
  });
});

describe("another maker's hold", () => {
  it("is never taken over while it is live, and is once it has run out", async () => {
    await makerAt("a", "zed");
    await makerAt("c", "cy_k");
    const sql = await getSql();
    // A handle made before holds, with a live hold that is someone else's.
    await sql`
      insert into handle_holds (handle, user_id, held_until)
      values ('zed', 'c', now() + interval '10 days')
    `;
    await rename("a", "zed_k");
    let rows = await sql<{
      user_id: string;
    }>`select user_id from handle_holds where handle = 'zed'`;
    expect(rows).toEqual([{ user_id: "c" }]);

    await sql`update handle_holds set held_until = now() - interval '1 second' where handle = 'zed'`;
    await sql`update profiles set handle = 'zed', handle_changed_at = null where user_id = 'a'`;
    await rename("a", "zed_j");
    rows = await sql<{ user_id: string }>`select user_id from handle_holds where handle = 'zed'`;
    expect(rows).toEqual([{ user_id: "a" }]);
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
    await sql`update profiles set handle_changed_at = now() - interval '23 hours'`;
    await expect(updateProfile("a", { name: "Ada K", handle: "ada_j" })).rejects.toThrow(
      ONCE_A_DAY,
    );
    await sql`update profiles set handle_changed_at = now() - interval '25 hours'`;
    expect((await updateProfile("a", { name: "Ada K", handle: "ada_j" })).handle).toBe("ada_j");
  });

  it("a bio save that read the old handle never undoes a rename that landed first", async () => {
    const stale = await ensureProfile("a");
    await updateProfile("a", { name: "Ada", handle: "ada_k", bio: "" });
    await expect(saveProfileFrom("a", stale, { bio: "Late." })).rejects.toThrow(
      "Your profile changed in another window. Reload and try again.",
    );
    expect(await myProfile("a")).toMatchObject({ handle: "ada_k", bio: "" });
    const sql = await getSql();
    const holds = await sql<{ handle: string }>`select handle from handle_holds where user_id = 'a'`;
    expect(holds.map((row) => row.handle)).toContain("ada");
  });
});
