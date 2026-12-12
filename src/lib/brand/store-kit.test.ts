import { describe, expect, it } from "vitest";
import { CHEY_MAKER, LABEL_MAKER } from "../label/launch.ts";
import { cleanLook, DEFAULT_LOOK, readLook } from "../stores/look.ts";
import { kitFromLook, lookFromKit } from "./kit.ts";
import { CHEY_KIT } from "./kits/chey.ts";
import { storeKit, storeOwner } from "./store-kit.ts";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ADA = { id: "ada", name: "Moth & Rust", handle: "moth_rust" };

const lookA = cleanLook({
  ground: "wine",
  accent: "#ff5a6a",
  font: "serif",
  banner: "A.",
  logo: LOGO,
});
const lookB = cleanLook({
  ground: "bone",
  accent: "#b0101f",
  font: "mono",
  awning: "plain",
  banner: "B.",
});

/** A v1 kit with the extras a look doesn't hold. */
function richKit(look = lookA) {
  return {
    ...kitFromLook(look, ADA),
    palette: { ...kitFromLook(look, ADA).palette, extra: [{ name: "Rust", hex: "#8a3b12" }] },
    garmentColors: ["black", "bone"],
    voice: { tagline: "Rust never sleeps.", avoidWords: ["boss"] },
  };
}

describe("storeKit, the one reader for a store's kit", () => {
  it("reads look_json when kit_json is null or empty", () => {
    for (const kit_json of [null, undefined, "", "  "]) {
      const read = storeKit({ look_json: JSON.stringify(lookA), kit_json }, ADA);
      expect(read.look).toStrictEqual(lookA);
      expect(read.kit).toStrictEqual(kitFromLook(lookA, ADA));
      expect(read).toMatchObject({ house: false, refused: false });
    }
  });

  it("reads a v1 kit, keeping what a look doesn't hold", () => {
    const read = storeKit(
      { look_json: JSON.stringify(lookA), kit_json: JSON.stringify(richKit()) },
      ADA,
    );
    expect(read.kit).toStrictEqual(richKit());
    expect(read.refused).toBe(false);
  });

  it("upgrades a versionless look in kit_json (the backfilled copy)", () => {
    const read = storeKit(
      { look_json: JSON.stringify(lookA), kit_json: JSON.stringify(lookA) },
      ADA,
    );
    expect(read.kit).toStrictEqual(kitFromLook(lookA, ADA));
  });

  it("falls back to look_json for a kit version it can't read, and says so", () => {
    for (const kit_json of ['{"version": 2}', JSON.stringify({ ...richKit(), version: "1" })]) {
      const read = storeKit({ look_json: JSON.stringify(lookB), kit_json }, ADA);
      expect(read.look).toStrictEqual(lookB);
      expect(read.kit).toStrictEqual(kitFromLook(lookB, ADA));
      expect(read.refused).toBe(true);
    }
  });

  it("takes look_json's look over a stale kit_json, keeping the kit's own extras", () => {
    const read = storeKit(
      { look_json: JSON.stringify(lookB), kit_json: JSON.stringify(richKit(lookA)) },
      ADA,
    );
    expect(read.look).toStrictEqual(lookB);
    expect(lookFromKit(read.kit)).toStrictEqual(lookB);
    expect(read.kit.type).toStrictEqual({ display: "mono", body: "mono" });
    expect(read.kit.marks.primary).toBeNull();
    expect(read.kit.palette.extra).toStrictEqual([{ name: "Rust", hex: "#8a3b12" }]);
    expect(read.kit.voice).toStrictEqual({ tagline: "Rust never sleeps.", avoidWords: ["boss"] });
    expect(read.kit.garmentColors).toStrictEqual(["black", "bone"]);
  });

  it("strips a designer's kit of site marks, a site block and a house block", () => {
    const claimed = {
      ...richKit(),
      marks: { primary: "/chey/chy-eye.svg" },
      site: { shortName: "Me", themeColor: "#000000", contactEmail: "me@example.com" },
      house: { makerId: CHEY_MAKER.id, markGround: "#4a0d1a" },
    };
    const read = storeKit(
      { look_json: JSON.stringify(lookB), kit_json: JSON.stringify(claimed) },
      ADA,
    );
    expect(read.kit).not.toHaveProperty("site");
    expect(read.kit).not.toHaveProperty("house");
    expect(read.kit.marks.primary).toBeNull();
    expect(read.house).toBe(false);
  });

  it("takes the id, name and handle from the owner, not the kit", () => {
    const read = storeKit(
      {
        look_json: "{}",
        kit_json: JSON.stringify({ ...richKit(), id: "x", name: "Not me", handle: "cheysociety" }),
      },
      ADA,
    );
    expect(read.kit).toMatchObject({ id: "moth_rust", name: "Moth & Rust", handle: "moth_rust" });
  });

  it("gives Chey her kit file whatever her row holds", () => {
    const chey = { id: CHEY_MAKER.id, name: "Someone", handle: "someone" };
    for (const row of [
      null,
      { look_json: "{}", kit_json: null },
      { look_json: JSON.stringify(lookB), kit_json: JSON.stringify(richKit()) },
      { look_json: "{}", kit_json: '{"version": 2}' },
    ]) {
      const read = storeKit(row, chey);
      expect(read.kit).toStrictEqual(CHEY_KIT);
      expect(read.house).toBe(true);
      expect(read.refused).toBe(false);
      expect(read.look).toStrictEqual(readLook(row?.look_json));
    }
  });

  it("reads the label's store from its row like a designer's, never the site's kit", () => {
    const label = { id: LABEL_MAKER.id, name: "Street Royalty", handle: "streetroyalty" };
    const read = storeKit({ look_json: "{}", kit_json: null }, label);
    expect(read.house).toBe(false);
    expect(read.look).toStrictEqual(DEFAULT_LOOK);
    expect(read.kit.palette.accent).toBe(DEFAULT_LOOK.accent);
    expect(read.kit).not.toHaveProperty("site");
  });

  it("always shows readLook(look_json), whatever kit_json holds", () => {
    const looks = [
      "{}",
      "not json",
      null,
      JSON.stringify(lookA),
      JSON.stringify({ ...lookB, version: 2 }),
    ];
    const kits = [
      null,
      "",
      "{}",
      "not json",
      '{"version": 2}',
      JSON.stringify(richKit()),
      JSON.stringify(lookB),
    ];
    for (const owner of [ADA, { id: CHEY_MAKER.id, name: "", handle: "" }]) {
      for (const look_json of looks) {
        for (const kit_json of kits) {
          const read = storeKit({ look_json, kit_json }, owner);
          expect(read.look).toStrictEqual(readLook(look_json));
          if (!read.house) expect(lookFromKit(read.kit)).toStrictEqual(read.look);
        }
      }
    }
  });
});

describe("storeOwner", () => {
  it("names the store by the owner's display name, else the store's own name", () => {
    expect(storeOwner("ada", "Maker", { display_name: " Moth ", handle: "moth" })).toEqual({
      id: "ada",
      name: "Moth",
      handle: "moth",
    });
    expect(storeOwner("ada", "Maker", { display_name: " ", handle: null })).toEqual({
      id: "ada",
      name: "Maker",
      handle: "",
    });
    expect(storeOwner("ada", "Maker", null)).toEqual({ id: "ada", name: "Maker", handle: "" });
  });
});
