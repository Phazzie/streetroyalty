import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BrandChoicesRead } from "../brand/brand-choices.server.ts";

// Runs after the save has read the store row and before it writes, like a newer server
// saving the same store in between.
const between = vi.hoisted(() => ({ write: null as null | (() => Promise<void>) }));
vi.mock("./stores.server.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("./stores.server.ts")>();
  return {
    ...real,
    ensureStore: async (ownerId: string) => {
      const row = await real.ensureStore(ownerId);
      const write = between.write;
      between.write = null;
      if (write) await write();
      return row;
    },
  };
});

// The choices are the practice ones unless a test says the printer fell back.
const choices = vi.hoisted(() => ({ read: null as null | BrandChoicesRead }));
vi.mock("../brand/brand-choices.server.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../brand/brand-choices.server.ts")>();
  return {
    ...real,
    brandChoices: async () => choices.read ?? real.brandChoices(),
  };
});

const { getSql } = await import("../db.ts");
const { CHEY_MAKER } = await import("../label/launch.ts");
const { mergeChoices } = await import("../brand/brand-choices.ts");
const { CHEY_KIT } = await import("../brand/kits/chey.ts");
const { parseKit } = await import("../brand/kit.ts");
const { storeKit, storeOwner } = await import("../brand/store-kit.ts");
const { readStoreKit } = await import("../brand/store-kit.server.ts");
const { HOUSE_BLANKS } = await import("../pod/house-blanks.ts");
const { ensureProfile } = await import("../social/makers.server.ts");
const { truncateAll } = await import("../../test/db.ts");
const { seedDesign, seedUser } = await import("../../test/seed.ts");
const { cleanLook, readLook } = await import("./look.ts");
const { myStore, saveKit, saveLook } = await import("./my-store.server.ts");
const { ensureStore, storeIdFor } = await import("./stores.server.ts");

const LOOK = { ground: "wine", accent: "#ff5a6a", font: "loud", banner: "Look A." };

const KIT = {
  extra: [
    { name: "Evil", hex: "#E3262F" },
    { name: "Mine", hex: "#123456" },
    { name: "Whatever", hex: "#f5e8ce" },
  ],
  garmentColors: ["black", "bone", "neon-plaid"],
  typeBody: "serif",
  tagline: "Same woman at 2 a.m.",
  avoidWords: ["boss", "hustle"],
  markSpots: ["back", "label_inside", "under_the_hood"],
  front: "corner",
};

type Columns = { look_json: string | null; kit_json: string | null };

async function columns(ownerId: string): Promise<Columns> {
  const sql = await getSql();
  const rows =
    await sql<Columns>`select look_json, kit_json from stores where id = ${storeIdFor(ownerId)}`;
  if (!rows[0]) throw new Error(`no store for ${ownerId}`);
  return rows[0];
}

async function setKitJson(ownerId: string, kitJson: string) {
  const sql = await getSql();
  await sql`update stores set kit_json = ${kitJson} where id = ${storeIdFor(ownerId)}`;
}

/** The kit as the store page's reader sees it, straight from the row. */
async function readBack(ownerId: string) {
  const profile = await ensureProfile(ownerId);
  const store = await ensureStore(ownerId);
  return storeKit(await columns(ownerId), storeOwner(ownerId, store.name, profile));
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
  between.write = null;
  choices.read = null;
});

afterEach(() => {
  between.write = null;
  choices.read = null;
});

describe("saving the whole brand", () => {
  it("writes both columns and reads every field back, touching nobody else's store", async () => {
    await myStore("bo");
    const before = await columns("bo");
    const mine = await seedDesign("ada", { published: true });
    const theirs = await seedDesign("bo", { published: true });

    const saved = await saveKit("ada", {
      look: { ...LOOK, lead: [mine.id, theirs.id] },
      kit: KIT,
    });

    expect(saved.kitSaved).toBe(true);
    expect(saved.look.lead).toEqual([mine.id]);
    const after = await columns("ada");
    expect(readLook(after.look_json)).toStrictEqual({ ...cleanLook(LOOK), lead: [mine.id] });
    expect(readLook(after.look_json)).toStrictEqual(saved.look);
    const { kit } = await readBack("ada");
    expect(kit).toMatchObject({
      palette: {
        extra: [
          { name: "Red", hex: "#e3262f" },
          { name: "Bone", hex: "#f5e8ce" },
        ],
      },
      garmentColors: ["black", "bone"],
      type: { display: "loud", body: "serif" },
      voice: { tagline: "Same woman at 2 a.m.", avoidWords: ["boss", "hustle"] },
      rules: { markSpots: ["back", "label_inside"] },
      front: "corner",
      store: { ground: "wine", lead: [mine.id] },
    });
    expect(saved.kit).toStrictEqual(kit);
    expect((await readStoreKit("ada"))?.kit).toStrictEqual(kit);
    expect(await columns("bo")).toEqual(before);
  });

  it("stores the cleaned kit itself, so the row never holds what the browser typed", async () => {
    await saveKit("ada", {
      look: LOOK,
      kit: {
        tagline: "  Same   woman\n at 2 a.m.  ",
        avoidWords: ["  boss ", "", "x".repeat(60), 7, "hustle"],
      },
    });
    const raw = (await columns("ada")).kit_json;
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw ?? "null");
    // The row is already a parsed kit: parsing it again changes nothing.
    expect(stored).toStrictEqual(parseKit(stored, "user"));
    expect(stored.voice).toStrictEqual({
      tagline: "Same woman at 2 a.m.",
      avoidWords: ["boss", "x".repeat(40), "hustle"],
    });
  });

  it("names colours from the list, drops ones that aren't real, and keeps five", async () => {
    const six = ["#e3262f", "#d4a017", "#f5ebdd", "#d6ff3c", "#a5dccb", "#2b3fd6"];
    const { kit } = await saveKit("ada", {
      look: LOOK,
      kit: { extra: [{ name: "Evil", hex: "#E3262F" }, { hex: "#abcdef" }, ...six.slice(1)] },
    });
    expect(kit.palette.extra).toEqual([
      { name: "Red", hex: "#e3262f" },
      { name: "Gold", hex: "#d4a017" },
      { name: "Cream", hex: "#f5ebdd" },
      { name: "Lime", hex: "#d6ff3c" },
      { name: "Mint", hex: "#a5dccb" },
    ]);
  });

  it("keeps a field left out, replaces one sent, and never throws on junk", async () => {
    await saveKit("ada", { look: LOOK, kit: KIT });
    const { kit } = await saveKit("ada", { look: LOOK, kit: { tagline: "New line." } });
    expect(kit.voice).toEqual({ tagline: "New line.", avoidWords: ["boss", "hustle"] });
    expect(kit).toMatchObject({
      garmentColors: ["black", "bone"],
      rules: { markSpots: ["back", "label_inside"] },
      front: "corner",
      type: { body: "serif" },
    });
    expect(kit.palette.extra).toHaveLength(2);

    const cleared = await saveKit("ada", { look: LOOK, kit: { garmentColors: [], extra: [] } });
    expect(cleared.kit.garmentColors).toEqual([]);
    expect(cleared.kit.palette.extra).toEqual([]);

    const junk = {
      extra: "red",
      garmentColors: { 0: "black" },
      typeBody: "toString",
      tagline: 42,
      avoidWords: [null, 3, "  ", "x".repeat(400)],
      markSpots: null,
      front: "nope",
    };
    const after = await saveKit("ada", { look: LOOK, kit: junk });
    expect(after.kitSaved).toBe(true);
    expect(after.kit).toMatchObject({
      garmentColors: [],
      type: { body: "serif" },
      voice: { tagline: "New line.", avoidWords: ["x".repeat(40)] },
      rules: { markSpots: ["back", "label_inside"] },
      front: "corner",
    });
    for (const input of [null, {}, { look: "x", kit: "y" }, { kit: [1] }]) {
      await expect(saveKit("ada", input as never)).resolves.toMatchObject({ kitSaved: true });
    }
  });

  it("keeps a picked body face through both readers and an old-path look save", async () => {
    await saveKit("ada", { look: { ...LOOK, font: "loud" }, kit: { typeBody: "serif" } });
    expect((await readBack("ada")).kit.type).toEqual({ display: "loud", body: "serif" });
    expect((await readStoreKit("ada"))?.kit.type).toEqual({ display: "loud", body: "serif" });

    await saveLook("ada", { ...LOOK, font: "mono" });
    expect((await readBack("ada")).kit.type).toEqual({ display: "mono", body: "serif" });
    expect((await readStoreKit("ada"))?.kit.type).toEqual({ display: "mono", body: "serif" });
  });

  it("lets a body face that matched the headline follow the look", async () => {
    await saveKit("ada", { look: { ...LOOK, font: "narrow" }, kit: { tagline: "x" } });
    expect((await readBack("ada")).kit.type).toEqual({ display: "narrow", body: "narrow" });
    await saveLook("ada", { ...LOOK, font: "mono" });
    expect((await readBack("ada")).kit.type).toEqual({ display: "mono", body: "mono" });
  });

  it("is kept whole by a later old-path look save", async () => {
    await saveKit("ada", { look: LOOK, kit: KIT });
    const before = (await readBack("ada")).kit;
    await saveLook("ada", { ground: "bone", accent: "#b0101f", font: "serif", banner: "B." });
    const { kit, look } = await readBack("ada");
    expect(look).toMatchObject({ ground: "bone", font: "serif", banner: "B." });
    expect(kit.palette.extra).toEqual(before.palette.extra);
    expect(kit.voice).toEqual(before.voice);
    expect(kit.rules).toEqual(before.rules);
    expect(kit.garmentColors).toEqual(before.garmentColors);
    expect(kit.front).toBe("corner");
  });
});

describe("when the printer's colours couldn't all be read", () => {
  const stored = JSON.stringify({
    version: 1,
    garmentColors: ["heather-midnight-navy", "black"],
    palette: { extra: [{ name: "Midnight", hex: "#22263a" }] },
    rules: { markSpots: ["left_chest_stitched", "back"] },
  });

  it("still keeps the extras, blank colours and spots the kit already had", async () => {
    await ensureStore("ada");
    await setKitJson("ada", stored);
    choices.read = { choices: mergeChoices(HOUSE_BLANKS), complete: false };
    const { kit } = await saveKit("ada", {
      look: LOOK,
      kit: {
        extra: [{ hex: "#22263a" }, { hex: "#e3262f" }, { hex: "#010101" }],
        garmentColors: ["heather-midnight-navy", "black", "neon-plaid"],
        markSpots: ["left_chest_stitched", "back", "under_the_hood"],
      },
    });
    expect(kit.palette.extra).toEqual([
      { name: "Midnight", hex: "#22263a" },
      { name: "Red", hex: "#e3262f" },
    ]);
    expect(kit.garmentColors).toEqual(["heather-midnight-navy", "black"]);
    expect(kit.rules.markSpots).toEqual(["left_chest_stitched", "back"]);
  });

  it("drops them once the full list says they aren't real", async () => {
    await ensureStore("ada");
    await setKitJson("ada", stored);
    const { kit } = await saveKit("ada", {
      look: LOOK,
      kit: {
        extra: [{ hex: "#22263a" }],
        garmentColors: ["heather-midnight-navy", "black"],
        markSpots: ["left_chest_stitched", "back"],
      },
    });
    expect(kit.palette.extra).toEqual([]);
    expect(kit.garmentColors).toEqual(["black"]);
    expect(kit.rules.markSpots).toEqual(["back"]);
  });
});

describe("a kit this code may not write", () => {
  it("saves a house shop's look only and hands back its file", async () => {
    await seedUser(CHEY_MAKER.id);
    await ensureStore(CHEY_MAKER.id);
    const before = await columns(CHEY_MAKER.id);
    const saved = await saveKit(CHEY_MAKER.id, { look: LOOK, kit: KIT });
    expect(saved).toMatchObject({ kitSaved: false, kit: CHEY_KIT });
    expect(saved.kit).toStrictEqual(CHEY_KIT);
    expect(await columns(CHEY_MAKER.id)).toEqual({
      look_json: JSON.stringify(cleanLook(LOOK)),
      kit_json: before.kit_json,
    });
  });

  it("leaves a newer version's kit byte for byte and saves the look", async () => {
    await ensureStore("ada");
    const newer = '{"version": 2,  "sparkle": true}';
    await setKitJson("ada", newer);
    const saved = await saveKit("ada", { look: LOOK, kit: KIT });
    expect(saved.kitSaved).toBe(false);
    expect(await columns("ada")).toEqual({
      look_json: JSON.stringify(cleanLook(LOOK)),
      kit_json: newer,
    });
  });

  it("keeps a kit written after the save read the row, and still saves the look", async () => {
    await saveKit("ada", { look: LOOK, kit: KIT });
    const newer = JSON.stringify({ version: 2, sparkle: true });
    between.write = async () => setKitJson("ada", newer);
    const saved = await saveKit("ada", { look: { ...LOOK, banner: "Later." }, kit: KIT });
    expect(between.write).toBeNull();
    expect(saved.kitSaved).toBe(false);
    expect(await columns("ada")).toEqual({
      look_json: JSON.stringify(saved.look),
      kit_json: newer,
    });
    expect(saved.look.banner).toBe("Later.");
  });
});

describe("whose kit it is", () => {
  it("only ever reads and writes the signed-in owner's own store", async () => {
    await saveKit("ada", { look: LOOK, kit: KIT });
    const adas = await columns("ada");

    const bo = await saveKit("bo", { look: { ground: "steel" }, kit: { tagline: "Bo's." } });
    expect(bo.kit.voice.tagline).toBe("Bo's.");
    expect(bo.kit.palette.extra).toEqual([]);
    expect(await columns("ada")).toEqual(adas);
    expect((await myStore("bo")).kit.voice.tagline).toBe("Bo's.");
    expect((await myStore("ada")).kit.voice.tagline).toBe(KIT.tagline);
  });
});

describe("the Your store page", () => {
  it("hands over the kit, whether it is locked, and the choices, with the look as before", async () => {
    await saveKit("ada", { look: LOOK, kit: KIT });
    const ada = await myStore("ada");
    expect(ada.look).toStrictEqual(readLook((await columns("ada")).look_json));
    expect(ada.kit).toStrictEqual((await readStoreKit("ada"))?.kit);
    expect(ada.kitLocked).toBeNull();
    expect(ada.choices.inks.map((ink) => ink.name)).toContain("Red");
    expect(ada.choices.garments.map((garment) => garment.code)).toEqual(
      expect.arrayContaining(["black", "bone"]),
    );
    expect(ada.choices.spots.map((spot) => spot.placement)).toEqual(
      expect.arrayContaining(["front", "back", "label_inside"]),
    );

    await seedUser(CHEY_MAKER.id);
    const chey = await myStore(CHEY_MAKER.id);
    expect(chey.kitLocked).toBe("house");
    expect(chey.kit).toStrictEqual(CHEY_KIT);

    await ensureStore("bo");
    await setKitJson("bo", JSON.stringify({ version: 2 }));
    const bo = await myStore("bo");
    expect(bo.kitLocked).toBe("newer");
    expect(bo.look).toStrictEqual(readLook((await columns("bo")).look_json));
  });
});
