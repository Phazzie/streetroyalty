import { describe, expect, it } from "vitest";
import { DEFAULT_LOOK, GROUNDS, cleanLook, type StoreLook } from "../stores/look.ts";
import { DEFAULT_KIT, kitFromLook, kitWithLook, lookFromKit, parseKit, readKit } from "./kit.ts";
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
      store: { ground: "wine", awning: "accent", lead: ["p1"] },
    });
    // The font has one home: type.display.
    expect(kit.store).not.toHaveProperty("font");
  });

  it("cleans the store's name and handle on the way in", () => {
    const kit = kitFromLook(DEFAULT_LOOK, {
      name: `  Moth\n& Rust ${"x".repeat(200)}`,
      handle: " Moth_Rust ",
    });
    expect(kit.name.startsWith("Moth & Rust x")).toBe(true);
    expect(kit.name.length).toBe(80);
    expect(kit.handle).toBe("moth_rust");
    expect(kitFromLook(DEFAULT_LOOK, { name: "A", handle: "bad handle!" }).handle).toBe("");
  });
});

describe("one owner per value", () => {
  it("takes a store's font from type.display, whatever else the kit says", () => {
    const kit = kitFromLook(LOOKS.bone!, STORE);
    const changed = parseKit({
      ...kit,
      type: { display: "mono", body: "serif" },
      store: { ...kit.store, font: "loud" },
    });
    expect(lookFromKit(changed).font).toBe("mono");
  });

  it("drops a store kit's text red, line colour and mark card, which nothing checks yet", () => {
    const kit = parseKit({
      ...kitFromLook(LOOKS["logo and three leads"]!, STORE),
      palette: { ...DEFAULT_KIT.palette, accentText: "#0b0b0d", line: "#0b0b0d" },
      marks: { primary: TINY_PNG, ground: "#0b0b0d" },
    });
    expect(kit.palette).not.toHaveProperty("accentText");
    expect(kit.palette).not.toHaveProperty("line");
    expect(kit.marks).toStrictEqual({ primary: TINY_PNG });
  });
});

describe("long lists", () => {
  it("parse a 20,000-entry list quickly and keep the first good entries", () => {
    const many = Array.from({ length: 20_000 }, (_, index) => `c${index}`);
    const words = Array.from({ length: 20_000 }, (_, index) => `word ${index}`);
    const extra = Array.from({ length: 20_000 }, (_, index) => ({
      name: `n${index}`,
      hex: "#111111",
    }));
    const input = {
      ...CHEY_KIT,
      garmentColors: many,
      palette: { ...CHEY_KIT.palette, extra },
      voice: { tagline: "", avoidWords: words },
      rules: { markSpots: many },
    };
    const started = performance.now();
    const kit = parseKit(input, "house");
    expect(performance.now() - started).toBeLessThan(100);
    expect(kit.garmentColors).toHaveLength(40);
    expect(kit.garmentColors[0]).toBe("c0");
    expect(kit.palette.extra).toHaveLength(5);
    expect(kit.voice.avoidWords).toHaveLength(20);
    expect(kit.rules.markSpots).toHaveLength(10);
  });

  it("still finds good entries after a run of duplicates and junk, within a bound", () => {
    const kit = parseKit({ ...CHEY_KIT, garmentColors: ["a", "a", "a", 1, "b"] }, "house");
    expect(kit.garmentColors).toEqual(["a", "b"]);
  });
});

describe("readKit, the way in for a stored kit", () => {
  it("turns a saved store look (no version) into a kit", () => {
    const raw = { ground: "bone", accent: "#b0101f", font: "serif", logo: TINY_PNG, lead: ["p1"] };
    const read = readKit(raw, STORE);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.kit).toStrictEqual(kitFromLook(cleanLook(raw), STORE));
    expect(lookFromKit(read.kit)).toStrictEqual(cleanLook(raw));
  });

  it("reads the stored JSON text too, and treats unreadable text as an empty look", () => {
    const raw = { ground: "wine", banner: "Church at ten." };
    const read = readKit(JSON.stringify(raw), STORE);
    expect(read.ok && lookFromKit(read.kit)).toStrictEqual(cleanLook(raw));
    const empty = readKit("not json", STORE);
    expect(empty.ok && empty.kit).toStrictEqual(kitFromLook(DEFAULT_LOOK, STORE));
    expect(readKit(null, STORE)).toStrictEqual({ ok: true, kit: kitFromLook(DEFAULT_LOOK, STORE) });
  });

  it("parses a v1 kit, with the name and handle from the store row, not the kit", () => {
    const kit = kitFromLook(LOOKS["described look"]!, STORE);
    const read = readKit(
      { ...kit, id: "someone_else", name: "Fake", handle: "cheysociety" },
      STORE,
    );
    expect(read).toStrictEqual({ ok: true, kit });
  });

  it("refuses a newer or unknown version instead of quietly downgrading it", () => {
    const kit = kitFromLook(LOOKS.bone!, STORE);
    expect(readKit({ ...kit, version: 2 }, STORE)).toEqual({ ok: false, error: "newer-version" });
    expect(readKit({ ...kit, version: "1" }, STORE)).toEqual({
      ok: false,
      error: "unknown-version",
    });
    expect(readKit({ ...kit, version: 0 }, STORE)).toEqual({ ok: false, error: "unknown-version" });
  });

  it("keeps a house kit as it is", () => {
    expect(readKit(CHEY_KIT, { name: "x", handle: "y" }, "house")).toStrictEqual({
      ok: true,
      kit: CHEY_KIT,
    });
  });
});

describe("the store front", () => {
  const kit = kitFromLook(LOOKS["described look"]!, STORE);

  it("reads as the poster when a kit has none, an unknown one, or is a look from before kits", () => {
    const { front: _none, ...without } = kit;
    for (const raw of [without, { ...kit, front: "nope" }]) {
      expect(parseKit(raw).front).toBe("poster");
      const read = readKit(raw, STORE);
      expect(read.ok && read.kit.front).toBe("poster");
    }
    const old = readKit(LOOKS["described look"], STORE);
    expect(old.ok && old.kit.front).toBe("poster");
    expect(DEFAULT_KIT.front).toBe("poster");
  });

  it("keeps a picked front through parseKit, readKit and a new look", () => {
    const corner = { ...kit, front: "corner" as const };
    expect(parseKit(corner)).toStrictEqual(corner);
    expect(readKit(JSON.stringify(corner), STORE)).toStrictEqual({ ok: true, kit: corner });
    expect(kitWithLook(corner, LOOKS.bone!).front).toBe("corner");
  });
});

describe("the body face", () => {
  const base = kitFromLook(cleanLook({ font: "loud" }), STORE);

  it("follows the look's font while it matches the headline", () => {
    expect(kitWithLook(base, cleanLook({ font: "mono" })).type).toStrictEqual({
      display: "mono",
      body: "mono",
    });
  });

  it("stays when it was picked on its own", () => {
    const picked = { ...base, type: { display: "loud" as const, body: "serif" as const } };
    expect(kitWithLook(picked, cleanLook({ font: "mono" })).type).toStrictEqual({
      display: "mono",
      body: "serif",
    });
  });
});

describe("the house kits' new fields", () => {
  it("give Chey her serif second face and the poster, and change nothing else 1.4 reads", () => {
    expect(CHEY_KIT.type).toStrictEqual({ display: "loud", body: "serif" });
    expect(CHEY_KIT.front).toBe("poster");
    expect(PLATFORM_KIT.front).toBe("poster");
    expect(CHEY_KIT.id).toBe("chey-society");
    expect(CHEY_KIT.name).toBe("Chey Society");
    expect(CHEY_KIT.house.makerId).toBe("label-chey-society");
    expect(CHEY_KIT.palette).toStrictEqual({
      ground: "#0a0a0b",
      ink: "#f2ece4",
      accent: "#e0182d",
      accentText: "#ff3b4f",
      extra: [
        { name: "Fill red", hex: "#d01229" },
        { name: "Red on paper", hex: "#c40f27" },
        { name: "Wine", hex: "#4a0d1a" },
      ],
    });
  });
});
