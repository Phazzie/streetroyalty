import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign, seedUser } from "../../test/seed.ts";
import {
  ensureProfile,
  makerPage,
  myProfile,
  toggleFollow,
  updateProfile,
} from "./makers.server.ts";
import { toggleCrown } from "./rack.server.ts";
import { storeFace } from "./store-face.ts";
import { DEFAULT_KIT, kitFromLook } from "../brand/kit.ts";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import { CHEY_MAKER } from "../label/launch.ts";
import { DEFAULT_LOOK } from "../stores/look.ts";
import { ensureStore, storeIdFor } from "../stores/stores.server.ts";

/** The shop at a handle that has not moved. */
async function shopAt(viewerId: string | null, handle: string) {
  const page = await makerPage(viewerId, handle);
  if ("moved" in page) throw new Error(`${handle} moved to ${page.moved}`);
  return page;
}

async function namedUser(id: string, name: string): Promise<void> {
  const sql = await getSql();
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified")
    values (${id}, ${name}, ${`${id}@example.com`}, true)
  `;
}

beforeEach(async () => {
  await truncateAll();
});

describe("a maker profile made on first need", () => {
  it("takes its handle and name from the account, once", async () => {
    await namedUser("u1", "Ada Royal");
    const first = await ensureProfile("u1");
    expect(first).toMatchObject({ handle: "ada_royal", display_name: "Ada Royal", bio: "" });
    const again = await ensureProfile("u1");
    expect(again.handle).toBe("ada_royal");
    const sql = await getSql();
    expect(await sql`select user_id from profiles`).toHaveLength(1);
  });

  it("adds digits when the handle is taken", async () => {
    await namedUser("u1", "Ada Royal");
    await namedUser("u2", "ada royal");
    await namedUser("u3", "ADA-ROYAL");
    expect((await ensureProfile("u1")).handle).toBe("ada_royal");
    expect((await ensureProfile("u2")).handle).toBe("ada_royal2");
    expect((await ensureProfile("u3")).handle).toBe("ada_royal3");
  });

  it("never hands out a reserved word", async () => {
    await namedUser("u1", "Admin");
    await namedUser("u2", "Rack");
    await namedUser("u3", "");
    // An account called Admin does not become @admin2. It starts as a plain maker.
    expect(await ensureProfile("u1")).toMatchObject({ handle: "maker2", display_name: "Maker" });
    // A kept-back word starts as a plain maker too, keeping its name: Rack is not @rack2.
    expect(await ensureProfile("u2")).toMatchObject({ handle: "maker3", display_name: "Rack" });
    // "maker" is kept back too, so a nameless account starts at the next free maker number.
    expect(await ensureProfile("u3")).toMatchObject({ handle: "maker4", display_name: "Maker" });
  });

  it("never passes an account off as the house", async () => {
    await namedUser("u1", "Street Royalty");
    await namedUser("u2", "STREET-ROYALTY official");
    expect(await ensureProfile("u1")).toMatchObject({ handle: "maker2", display_name: "Maker" });
    expect(await ensureProfile("u2")).toMatchObject({ handle: "maker3", display_name: "Maker" });
  });

  it("never turns a sign-up email into a public name or handle", async () => {
    const sql = await getSql();
    // The login page names an account after the mailbox when no name is typed.
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified")
      values ('u1', 'jane.doe', 'Jane.Doe@example.com', true),
             ('u2', 'someone@example.com', 'someone@example.com', true)
    `;
    for (const id of ["u1", "u2"]) {
      const profile = await ensureProfile(id);
      expect(profile.display_name).toBe("Maker");
      expect(profile.handle).toMatch(/^maker\d+$/);
    }
  });

  it("still finds a handle when the counted ones are all gone", async () => {
    const sql = await getSql();
    for (let index = 0; index < 12; index += 1) {
      await namedUser(`crowd${index}`, "Ada Royal");
      await sql`
        insert into profiles (user_id, handle, display_name)
        values (${`crowd${index}`}, ${index === 0 ? "ada_royal" : `ada_royal${index + 1}`}, 'Ada Royal')
      `;
    }
    await namedUser("late", "Ada Royal");
    const profile = await ensureProfile("late");
    expect(profile.handle).toMatch(/^ada_royal\d{3,}$/);
    expect(profile.handle.length).toBeLessThanOrEqual(20);
  });

  it("refuses an account that does not exist", async () => {
    await expect(ensureProfile("ghost")).rejects.toThrow("That account does not exist.");
  });
});

describe("editing a profile", () => {
  beforeEach(async () => {
    await namedUser("u1", "Ada Royal");
    await namedUser("u2", "Bo Second");
    await ensureProfile("u1");
    await ensureProfile("u2");
  });

  it("changes the name, handle and bio", async () => {
    const saved = await updateProfile("u1", {
      name: "Ada R.",
      handle: "@Ada_R",
      bio: "Loud colours.",
    });
    expect(saved).toMatchObject({
      name: "Ada R.",
      handle: "ada_r",
      bio: "Loud colours.",
      isMe: true,
    });
    expect((await shopAt(null, "ada_r")).maker.name).toBe("Ada R.");
    // The old handle is held for her and leads to the new one.
    expect(await makerPage(null, "ada_royal")).toEqual({ moved: "ada_r" });
  });

  it("says so kindly when the handle is taken, and changes nothing", async () => {
    await expect(
      updateProfile("u1", { name: "Ada Royal", handle: "bo_second", bio: "" }),
    ).rejects.toThrow("That handle is taken. Try another.");
    expect((await myProfile("u1")).handle).toBe("ada_royal");
  });

  it("refuses reserved words, bad shapes, a short name and a long bio", async () => {
    const base = { name: "Ada Royal", handle: "ada_royal", bio: "" };
    await expect(updateProfile("u1", { ...base, handle: "admin" })).rejects.toThrow("kept back");
    await expect(updateProfile("u1", { ...base, handle: "streetroyalty" })).rejects.toThrow(
      "kept back",
    );
    await expect(updateProfile("u1", { ...base, handle: "a b" })).rejects.toThrow("letters");
    await expect(updateProfile("u1", { ...base, handle: "admin_2" })).rejects.toThrow("kept back");
    await expect(updateProfile("u1", { ...base, name: "A" })).rejects.toThrow("at least 2");
    await expect(updateProfile("u1", { ...base, name: "Street Royalty" })).rejects.toThrow(
      "belongs to the house",
    );
    expect(await myProfile("u1")).toMatchObject({ name: "Ada Royal", handle: "ada_royal" });
    await expect(updateProfile("u1", { ...base, bio: "x".repeat(161) })).rejects.toThrow("160");
  });

  it("keeps markup in a bio as plain text", async () => {
    const saved = await updateProfile("u1", {
      name: "Ada Royal",
      handle: "ada_royal",
      bio: '<a href="https://example.com">buy</a>',
    });
    expect(saved.bio).toBe('<a href="https://example.com">buy</a>');
  });

  it("only ever writes the caller's own row", async () => {
    // There is no way to name another maker: the row is picked by the caller's id alone.
    await updateProfile("u2", { name: "Bo Changed", handle: "bo_changed", bio: "Mine." });
    expect(await myProfile("u1")).toMatchObject({
      name: "Ada Royal",
      handle: "ada_royal",
      bio: "",
    });
    // Asking for another maker's handle is refused, not treated as editing them.
    await expect(
      updateProfile("u2", { name: "Ada Royal", handle: "ada_royal", bio: "Taken over." }),
    ).rejects.toThrow("That handle is taken.");
    expect((await myProfile("u1")).bio).toBe("");
  });
});

describe("following", () => {
  beforeEach(async () => {
    await namedUser("u1", "Ada Royal");
    await namedUser("u2", "Bo Second");
    await ensureProfile("u1");
    await ensureProfile("u2");
  });

  it("flips, and counts followers", async () => {
    expect(await toggleFollow("u2", "ada_royal")).toEqual({ following: true, followers: 1 });
    expect((await shopAt("u2", "ada_royal")).maker).toMatchObject({
      followers: 1,
      followedByMe: true,
      isMe: false,
    });
    expect((await shopAt(null, "ada_royal")).maker.followedByMe).toBe(false);
    expect((await myProfile("u2")).following).toBe(1);
    expect(await toggleFollow("u2", "ada_royal")).toEqual({ following: false, followers: 0 });
  });

  it("lands on the asked state however often it is sent", async () => {
    await toggleFollow("u2", "ada_royal", true);
    expect(await toggleFollow("u2", "ada_royal", true)).toEqual({ following: true, followers: 1 });
    await toggleFollow("u2", "ada_royal", false);
    expect(await toggleFollow("u2", "ada_royal", false)).toEqual({
      following: false,
      followers: 0,
    });
  });

  it("will not let you follow yourself, or nobody", async () => {
    await expect(toggleFollow("u1", "ada_royal")).rejects.toThrow("You cannot follow yourself.");
    await expect(toggleFollow("u1", "@Ada_Royal", true)).rejects.toThrow(
      "You cannot follow yourself.",
    );
    await expect(toggleFollow("u1", "nobody_here")).rejects.toThrow(
      "No maker goes by that handle.",
    );
  });
});

describe("a maker's page", () => {
  it("counts published pieces and the crowns on them, and lists no drafts", async () => {
    await seedUser("ada", "a1@example.com");
    await seedUser("bo", "b1@example.com");
    await ensureProfile("ada");
    await ensureProfile("bo");
    const one = await seedDesign("ada", { title: "On The Rack", published: true });
    await seedDesign("ada", { title: "Still A Draft" });
    await seedDesign("bo", { title: "Bo Piece", published: true });
    await toggleCrown("bo", one.id);

    const page = await shopAt("bo", "ada");
    expect(page.maker).toMatchObject({ handle: "ada", pieces: 1, crowns: 1, followers: 0 });
    expect(page.pieces.map((piece) => piece.title)).toEqual(["On The Rack"]);
    expect(page.pieces[0]).toMatchObject({
      crowns: 1,
      crownedByMe: true,
      maker: { handle: "ada", name: "ada" },
    });
  });

  it("comes 48 pieces to a page by default, fewer when asked, and carries on from a key", async () => {
    await seedUser("ada", "a1@example.com");
    await ensureProfile("ada");
    const first = await seedDesign("ada", { title: "Many", published: true });
    const sql = await getSql();
    await sql`
      insert into designs
      select (jsonb_populate_record(
        null::designs,
        to_jsonb(d) || jsonb_build_object(
          'id', d.id || '-' || n, 'slug', d.slug || '-' || n,
          'updated_at', d.updated_at - (n * interval '1 second')
        )
      )).*
      from designs d, generate_series(1, 49) n
      where d.id = ${first.id}
    `;
    const page = await shopAt(null, "ada");
    expect(page.maker.pieces).toBe(50);
    expect(page.pieces).toHaveLength(48);
    expect(page.more).toBe(true);
    const four = await makerPage(null, "ada", { limit: 4 });
    if ("moved" in four) throw new Error("moved");
    expect(four.pieces).toHaveLength(4);
    expect(four.pieces.map((piece) => piece.id)).toEqual(page.pieces.slice(0, 4).map((p) => p.id));
    const rest = await makerPage(null, "ada", { after: page.next });
    if ("moved" in rest) throw new Error("moved");
    expect(rest.pieces).toHaveLength(2);
    expect(rest.more).toBe(false);
    const all = new Set([...page.pieces, ...rest.pieces].map((piece) => piece.id));
    expect(all.size).toBe(50);
  });

  it("checks the label's stock for a label shop on its first page only", async () => {
    const stock = await import("../label/stock.server.ts");
    const spy = vi.spyOn(stock, "ensureLabelStock").mockResolvedValue(undefined as never);
    const quiet = (page: Promise<unknown>) => page.catch(() => undefined);
    try {
      // With the stock check stubbed the shop has no profile yet; only the check counts here.
      await quiet(makerPage(null, CHEY_MAKER.handle, { after: "0.1.abc" }));
      await quiet(makerPage(null, CHEY_MAKER.handle, { offset: 48 }));
      expect(spy).not.toHaveBeenCalled();
      await quiet(makerPage(null, CHEY_MAKER.handle, { limit: 4 }));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("has a clear answer for a handle nobody has", async () => {
    await expect(makerPage(null, "nope")).rejects.toThrow("No maker goes by that handle.");
    await expect(makerPage(null, "")).rejects.toThrow("No maker goes by that handle.");
  });
});

describe("a maker's store face", () => {
  async function storeRow(ownerId: string, look: object, kit: object | null) {
    await ensureStore(ownerId);
    const sql = await getSql();
    await sql`
      update stores set look_json = ${JSON.stringify(look)},
        kit_json = ${kit ? JSON.stringify(kit) : null}
      where id = ${storeIdFor(ownerId)}
    `;
  }

  it("wears the front its kit names, in the look's colours", async () => {
    await seedUser("ada", "a1@example.com");
    await ensureProfile("ada");
    const look = { ...DEFAULT_LOOK, ground: "bone", accent: "#b0101f", banner: "Hi." };
    const kit = { ...kitFromLook(look as typeof DEFAULT_LOOK, { name: "", handle: "" }) };
    await storeRow("ada", look, {
      ...kit,
      front: "corner",
      voice: { tagline: "Hey.", avoidWords: ["x"] },
    });
    const page = await shopAt(null, "ada");
    expect(page.face).toMatchObject({
      front: "corner",
      ground: "#efe6d8",
      accent: "#b0101f",
      tagline: "Hey.",
    });
    expect(page.look).toMatchObject({ ground: "bone", banner: "Hi." });
  });

  it("is the default face for a maker with no store", async () => {
    await seedUser("bo", "b1@example.com");
    const { handle } = await ensureProfile("bo");
    const page = await shopAt(null, handle);
    expect(page.face).toStrictEqual(storeFace(DEFAULT_KIT));
    expect(page.look).toStrictEqual(DEFAULT_LOOK);
  });

  it("is Chey Society's kit on her shop, whatever her row holds", async () => {
    await seedUser(CHEY_MAKER.id);
    const sql = await getSql();
    await sql`
      insert into profiles (user_id, handle, display_name, bio)
      values (${CHEY_MAKER.id}, ${CHEY_MAKER.handle}, ${CHEY_MAKER.name}, '')
    `;
    expect((await shopAt(null, CHEY_MAKER.handle)).face).toStrictEqual(storeFace(CHEY_KIT));
    await storeRow(
      CHEY_MAKER.id,
      { ...DEFAULT_LOOK, ground: "bone", font: "mono" },
      { ...DEFAULT_KIT, front: "corner" },
    );
    expect((await shopAt(null, CHEY_MAKER.handle)).face).toStrictEqual(storeFace(CHEY_KIT));
  });
});
