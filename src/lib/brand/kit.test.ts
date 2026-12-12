import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, GROUNDS, cleanLook, type StoreLook } from "../stores/look.ts";
import { DEFAULT_KIT, kitFromLook, lookFromKit, parseKit } from "./kit.ts";
import { CHEY_KIT } from "./kits/chey.ts";
import { PLATFORM_KIT } from "./kits/platform.ts";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
// About 200 KB once decoded, over the 150 KB a store logo may be.
const BIG_PNG = `data:image/png;base64,${"A".repeat(270_000)}`;
const SVG = "data:image/svg+xml;base64,PHN2Zz4=";
const HTTPS = "https://example.com/logo.png";

const STORE = { name: "Moth & Rust", handle: "moth_rust" };

// The looks look.test.ts builds, plus the ones the ticket names.
const LOOKS: Record<string, StoreLook> = {
  default: DEFAULT_LOOK,
  bone: cleanLook({ ground: "bone", accent: "#b0101f", font: "serif" }),
  "logo and three leads": cleanLook({ logo: TINY_PNG, lead: ["p1", "p2", "p3"], awning: "plain" }),
  "menu fallbacks": cleanLook({ ground: "lava", font: "comic", awning: "neon", lead: "x" }),
  "upper-case accent": cleanLook({ ground: "night", accent: "#FF3B4E" }),
  "long banner": cleanLook({ banner: `  same woman\nat church\tand at 2 a.m. ${"x".repeat(200)}` }),
  "dedupe leads": cleanLook({ lead: ["a", "b", "a", "c", "d", 4, "bad id!"] }),
  "described look": cleanLook({
    ground: "wine",
    accent: "#ff5a6a",
    font: "serif",
    awning: "accent",
    banner: "Church at ten. Traffic at two.",
    logo: TINY_PNG,
    lead: ["p1"],
  }),
  ...Object.fromEntries(
    (Object.keys(GROUNDS) as (keyof typeof GROUNDS)[]).map((ground) => [
      `${ground} with a dark accent`,
      cleanLook({ ground, accent: "#3b0d17", font: "mono" }),
    ]),
  ),
};

describe("parseKit", () => {
  it("returns each house kit unchanged", () => {
    expect(parseKit(CHEY_KIT, "house")).toStrictEqual(CHEY_KIT);
    expect(parseKit(PLATFORM_KIT, "house")).toStrictEqual(PLATFORM_KIT);
  });

  it("gives a valid default kit for nothing or garbage", () => {
    for (const input of [{}, "garbage", null, undefined, 42, [], { version: 7 }]) {
      expect(parseKit(input)).toStrictEqual(DEFAULT_KIT);
      expect(parseKit(input, "house")).toStrictEqual(DEFAULT_KIT);
    }
    const trap = Object.defineProperty({}, "name", {
      enumerable: true,
      get() {
        throw new Error("boom");
      },
    });
    expect(parseKit(trap)).toStrictEqual(DEFAULT_KIT);
    // Each default is a fresh copy, so changing one changes no other.
    const first = parseKit({});
    (first.store.lead as string[]).push("p1");
    expect(parseKit({}).store.lead).toEqual([]);
    expect(DEFAULT_KIT.version).toBe(1);
    expect(lookFromKit(DEFAULT_KIT)).toStrictEqual(DEFAULT_LOOK);
  });

  it("replaces a too-big, SVG or https logo, and an accent that isn't a colour", () => {
    const good = kitFromLook(LOOKS["logo and three leads"]!, STORE);
    for (const logo of [BIG_PNG, SVG, HTTPS]) {
      expect(parseKit({ ...good, marks: { primary: logo, icon: logo } }).marks).toStrictEqual({
        primary: null,
      });
    }
    const kit = parseKit({ ...good, palette: { ...good.palette, accent: "#zzz" } });
    expect(kit.palette.accent).toBe(DEFAULT_LOOK.accent);
    // Everything else in the kit survives the bad fields.
    expect(kit.name).toBe(STORE.name);
    expect(kit.marks.primary).toBe(TINY_PNG);
    expect(kit.store.lead).toEqual(["p1", "p2", "p3"]);
  });

  it("keeps site pictures and site settings to house kits", () => {
    const asStore = parseKit(CHEY_KIT);
    expect(asStore.marks.primary).toBeNull();
    expect(asStore).not.toHaveProperty("house");
    expect(parseKit(PLATFORM_KIT)).not.toHaveProperty("site");
  });

  it("never takes an https link or a path that climbs out, even for a house", () => {
    for (const mark of [
      HTTPS,
      "//evil.example/x.svg",
      "/chey/../secrets.svg",
      "javascript:alert(1)",
    ]) {
      expect(parseKit({ ...CHEY_KIT, marks: { primary: mark } }, "house").marks.primary).toBeNull();
    }
  });

  it("holds a store's colours to its ground menu, with an accent that reads on it", () => {
    const kit = parseKit({
      ...kitFromLook(LOOKS.bone!, STORE),
      palette: { ground: "#000000", ink: "#000000", accent: "#efe6d8", extra: [] },
    });
    expect(kit.palette.ground).toBe(GROUNDS.bone.hex);
    expect(kit.palette.ink).toBe(GROUNDS.bone.ink);
    expect(kit.palette.accent).not.toBe("#efe6d8");
  });

  it("cleans lists and text field by field", () => {
    const kit = parseKit(
      {
        ...CHEY_KIT,
        palette: {
          ...CHEY_KIT.palette,
          extra: [
            { name: "One", hex: "#ABCDEF" },
            { name: "", hex: "#000000" },
            { name: "Bad", hex: "red" },
            "nope",
            ...["a", "b", "c", "d", "e"].map((name) => ({ name, hex: "#111111" })),
          ],
        },
        garmentColors: ["black", "black", "bad colour!", 3, "ivory"],
        voice: { tagline: "  Black\nand red.  ", avoidWords: ["boss", "", 9, "hustle"] },
        rules: { markSpots: "front" },
      },
      "house",
    );
    expect(kit.palette.extra).toEqual([
      { name: "One", hex: "#abcdef" },
      { name: "a", hex: "#111111" },
      { name: "b", hex: "#111111" },
      { name: "c", hex: "#111111" },
      { name: "d", hex: "#111111" },
    ]);
    expect(kit.garmentColors).toEqual(["black", "ivory"]);
    expect(kit.voice).toEqual({ tagline: "Black and red.", avoidWords: ["boss", "hustle"] });
    expect(kit.rules.markSpots).toEqual([]);
    expect(kit.house).toEqual(CHEY_KIT.house);
  });
});

describe("kitFromLook and lookFromKit", () => {
  for (const [label, look] of Object.entries(LOOKS)) {
    it(`round-trips the ${label} look`, () => {
      const kit = kitFromLook(look, STORE);
      expect(lookFromKit(kit)).toStrictEqual(look);
      // A kit made from a saved look is already clean.
      expect(parseKit(kit)).toStrictEqual(kit);
      expect(lookFromKit(parseKit(JSON.parse(JSON.stringify(kit))))).toStrictEqual(look);
    });
  }

  it("puts the store's accent, logo and name where a kit keeps them", () => {
    const kit = kitFromLook(LOOKS["described look"]!, STORE);
    expect(kit).toMatchObject({
      version: 1,
      name: STORE.name,
      handle: STORE.handle,
      marks: { primary: TINY_PNG },
      palette: { ground: GROUNDS.wine.hex, ink: GROUNDS.wine.ink, accent: "#ff5a6a" },
      type: { display: "serif" },
      store: { ground: "wine", font: "serif", awning: "accent", lead: ["p1"] },
    });
  });
});
