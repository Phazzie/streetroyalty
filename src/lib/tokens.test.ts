import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PLATFORM_KIT } from "./brand/kits/platform.ts";
import { COLOR, FONT } from "./tokens.ts";

// tokens.ts holds the values CSS can't reach. Where a value also lives in src/styles.css,
// this keeps the two equal, and a renamed or deleted token on either side fails here.

const css = readFileSync("src/styles.css", "utf8");
const theme = css.slice(css.indexOf("@theme"), css.indexOf("@layer base"));
const night = css.slice(css.indexOf("  .night {"), css.indexOf("}", css.indexOf("  .night {")));

function declared(block: string, kind: "color" | "font"): Record<string, string> {
  return Object.fromEntries(
    [...block.matchAll(new RegExp(`--${kind}-([a-z-]+):\\s*([^;]+);`, "g"))].map((m) => [
      m[1],
      m[2].trim(),
    ]),
  );
}

const themeColors = declared(theme, "color");
const themeFonts = declared(theme, "font");

/** Every COLOR key that has a CSS token, and that token. Written out, so nothing drops out. */
const PAIRS = [
  ["night", "night"],
  ["paper", "paper"],
  ["nightLine", "night-line"],
  ["accentDeco", "accent-deco"],
  ["quiet", "quiet"],
  ["tagCard", "tag-card"],
  ["tagInk", "tag-ink"],
  ["tagPaper", "tag-paper"],
  ["tagQuiet", "tag-quiet"],
  ["tagStripe", "tag-stripe"],
  ["tagHole", "tag-hole"],
] as const;

/** The tokens this PR added to @theme. */
const ADDED = ["night-line", "quiet", "tag-card", "tag-ink", "tag-paper", "tag-quiet", "tag-stripe", "tag-hole"];

describe("tokens.ts", () => {
  it.each(PAIRS)("COLOR.%s equals --color-%s in @theme", (key, token) => {
    expect(COLOR[key]).toBeTruthy();
    expect(themeColors[token]).toBeTruthy();
    expect(COLOR[key]).toBe(themeColors[token]);
  });

  it("keeps the added tokens fixed: a paper or night band never swaps them", () => {
    const bands = css.slice(css.indexOf("  .paper {"), css.indexOf(".safe-top"));
    for (const token of ADDED) expect(bands).not.toContain(`--color-${token}:`);
  });

  it("nightSubtle is the night value of the subtle role", () => {
    const nightSubtle = declared(night, "color").subtle ?? "";
    const pointed = /^var\(--color-([a-z-]+)\)$/.exec(nightSubtle);
    expect(COLOR.nightSubtle).toBe(themeColors.subtle);
    expect(COLOR.nightSubtle).toBe(pointed ? themeColors[pointed[1]] : nightSubtle);
  });

  it("lists every added token in DESIGN.md with the same value", () => {
    const design = readFileSync("DESIGN.md", "utf8");
    const front = design.slice(0, design.indexOf("\n---", 4));
    for (const token of ADDED) {
      expect(front, token).toContain(`  ${token}: "${themeColors[token]}"`);
    }
  });

  it("FONT's page faces equal the --font-* tokens", () => {
    for (const key of ["display", "sans", "serif", "cond"] as const) {
      expect(themeFonts[key], key).toBeTruthy();
      expect(FONT[key]).toBe(themeFonts[key]);
    }
  });

  it("reads the site kit's own colours from the kit", () => {
    expect(COLOR.night).toBe(PLATFORM_KIT.palette.ground);
    expect(COLOR.paper).toBe(PLATFORM_KIT.palette.ink);
    expect(COLOR.nightLine).toBe(PLATFORM_KIT.palette.line);
  });

  it("spells every colour one way: lowercase #rrggbb, or the grain", () => {
    const all = Object.entries({ ...COLOR, ...COLOR.garment }).filter(
      ([, value]) => typeof value === "string",
    );
    expect(all.length).toBeGreaterThan(20);
    for (const [key, value] of all) {
      expect(value, key).toMatch(/^#[0-9a-f]{6}$|^rgb\(255 255 255 \/ \d+%\)$/);
    }
  });
});
