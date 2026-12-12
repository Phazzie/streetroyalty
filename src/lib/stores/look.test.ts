import { describe, expect, it } from "vitest";
import { contrastRatio } from "../contrast.ts";
import { INKS } from "../studio/inks.ts";
import {
  ACCENT_MIN_CONTRAST,
  BANNER_MAX,
  DEFAULT_LOOK,
  GROUNDS,
  accentReads,
  cleanLook,
  describeSystemPrompt,
  inkAccent,
  isPlainLook,
  lookVars,
  parseDescribedLook,
  readLook,
  type Ground,
} from "./look.ts";

const TINY_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("a store's look", () => {
  it("starts as the plain look every store had before", () => {
    expect(readLook(null)).toEqual(DEFAULT_LOOK);
    expect(readLook("not json")).toEqual(DEFAULT_LOOK);
    expect(isPlainLook(readLook("{}"))).toBe(true);
  });

  it("keeps only the menu's choices", () => {
    const look = cleanLook({ ground: "lava", font: "comic", awning: "neon", lead: "x" });
    expect(look).toMatchObject({ ground: "night", font: "loud", awning: "pieces", lead: [] });
  });

  it("always picks an accent you can read on the ground", () => {
    for (const ground of Object.keys(GROUNDS) as Ground[]) {
      for (const asked of ["#000000", "#ffffff", "#e0182d", "#3b0d17", "nope"]) {
        const { accent } = cleanLook({ ground, accent: asked });
        expect(contrastRatio(accent, GROUNDS[ground].hex)).toBeGreaterThanOrEqual(
          ACCENT_MIN_CONTRAST,
        );
      }
    }
    expect(cleanLook({ ground: "night", accent: "#FF3B4E" }).accent).toBe("#ff3b4e");
  });

  it("keeps the banner to one short line", () => {
    const look = cleanLook({ banner: `  same woman\nat church\tand at 2 a.m. ${"x".repeat(200)}` });
    expect(look.banner.startsWith("same woman at church and at 2 a.m.")).toBe(true);
    expect(look.banner.length).toBe(BANNER_MAX);
  });

  it("takes a small picture as a logo, and nothing else", () => {
    expect(cleanLook({ logo: TINY_PNG }).logo).toBe(TINY_PNG);
    expect(cleanLook({ logo: "https://example.com/logo.png" }).logo).toBeNull();
    expect(cleanLook({ logo: "data:image/svg+xml;base64,PHN2Zz4=" }).logo).toBeNull();
    const huge = `data:image/png;base64,${"A".repeat(400_000)}`;
    expect(cleanLook({ logo: huge }).logo).toBeNull();
  });

  it("leads with at most three pieces, each once", () => {
    expect(cleanLook({ lead: ["a", "b", "a", "c", "d", 4, "bad id!"] }).lead).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("only sets the store page's own colours and font", () => {
    expect(lookVars(cleanLook({ ground: "bone", accent: "#b0101f", font: "serif" }))).toEqual({
      "--store-ground": "#efe6d8",
      "--store-ink": "#141012",
      "--store-accent": "#b0101f",
      "--store-font": '"Instrument Serif", Georgia, "Times New Roman", serif',
    });
  });
});

describe("reading Claude's described look", () => {
  it("takes the menu choices and keeps the logo and lead pieces the designer already has", () => {
    const current = cleanLook({ logo: TINY_PNG, lead: ["p1"] });
    const look = parseDescribedLook(
      'Here you go: {"ground":"wine","accent":"#ff5a6a","font":"serif","awning":"accent","banner":"Church at ten. Traffic at two."}',
      current,
    );
    expect(look).toMatchObject({
      ground: "wine",
      font: "serif",
      awning: "accent",
      banner: "Church at ten. Traffic at two.",
      logo: TINY_PNG,
      lead: ["p1"],
    });
  });

  it("returns nothing for an answer that isn't a look", () => {
    expect(parseDescribedLook("Sorry, I can't help with that.", DEFAULT_LOOK)).toBeNull();
    expect(parseDescribedLook("{not json}", DEFAULT_LOOK)).toBeNull();
  });
});

describe("Claude picks the accent from the real inks", () => {
  const inkHexes: string[] = INKS.map((ink) => ink.hex);

  it("is shown every ink by name and hex", () => {
    const prompt = describeSystemPrompt();
    for (const ink of INKS) expect(prompt).toContain(`${ink.name} ${ink.hex}`);
    expect(prompt).not.toContain("one #rrggbb colour");
  });

  it("gets an off-list accent back as the nearest ink that reads on the ground", () => {
    const look = parseDescribedLook('{"ground":"night","accent":"#e0182d"}', DEFAULT_LOOK);
    expect(look?.accent).toBe("#e3262f");
    expect(inkAccent("#FF2D90", "night")).toBe("#ff2d95");
  });

  it("never lands on an ink too faint for the ground, nor on a colour that isn't an ink", () => {
    for (const ground of Object.keys(GROUNDS) as Ground[]) {
      for (const asked of ["#ffffff", "#111111", "#d6ff3c", "#3b0d17", "nope", ""]) {
        const accent = inkAccent(asked, ground);
        expect(inkHexes).toContain(accent);
        expect(accentReads(accent, ground)).toBe(true);
      }
    }
    // Black ink is too faint on night, so the nearest one that reads stands in.
    expect(inkAccent("#111111", "night")).not.toBe("#111111");
  });
});
