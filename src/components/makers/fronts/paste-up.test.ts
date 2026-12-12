import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_KIT } from "@/lib/brand/kit";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { contrastRatio } from "@/lib/contrast";
import { faceWithLook, storeFace, type StoreFace } from "@/lib/social/store-face";
import { ink } from "@/lib/studio/inks";
import { DEFAULT_LOOK, GROUNDS, type Ground } from "@/lib/stores/look";
import {
  billFor,
  EDGES,
  hashId,
  mixHex,
  nameStrips,
  NAME_STRIPS_MAX,
  paperMuted,
  PAPER_TEXT_CONTRAST,
  stripScale,
  paperColours,
  paperFor,
  PAPER_MIN_CONTRAST,
  stripTurns,
  TAPE_CORNERS,
  tornShape,
  WALL_SHAPES,
  wheatpasteVars,
} from "./paste-up.ts";

/** A store's face on a ground with an accent, as the editor would save it. */
function on(ground: Ground, accent: string): StoreFace {
  return faceWithLook(storeFace(DEFAULT_KIT), { ...DEFAULT_LOOK, ground, accent });
}

describe("the paper", () => {
  it("is mostly the ink with a little of the wall", () => {
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixHex("#f2ead9", "#0b0b0d", 1)).toBe("#f2ead9");
    const night = on("night", ink("Red"));
    expect(paperFor(night)).toBe(mixHex(GROUNDS.night.ink, GROUNDS.night.hex, 0.92));
    // It stands off the wall on every ground.
    for (const ground of Object.keys(GROUNDS) as Ground[]) {
      const face = on(ground, ink("Red"));
      expect(contrastRatio(paperFor(face), face.ground)).toBeGreaterThan(7);
    }
  });
});

describe("colours on paper (lead decision 2)", () => {
  it("prints a pale accent on night in the ground colour: price, strip and tape", () => {
    for (const name of ["Cream", "Lime"] as const) {
      const face = on("night", ink(name));
      const colours = paperColours(face);
      expect(contrastRatio(face.accent, colours.paper)).toBeLessThan(PAPER_MIN_CONTRAST);
      expect(colours.price).toBe(face.ground);
      expect(colours.strip).toBe(face.ground);
      // Type on a ground strip is the ink, never the accent's onAccent.
      expect(colours.onStrip).toBe(face.ink);
      expect(contrastRatio(colours.onStrip, colours.strip)).toBeGreaterThan(7);
    }
  });

  it("puts Red on night on an accent strip with the ground on it (its onAccent)", () => {
    const face = on("night", ink("Red"));
    const colours = paperColours(face);
    expect(colours.strip).toBe(face.accent);
    expect(face.onAccent).toBe(face.ground);
    expect(colours.onStrip).toBe(face.ground);
  });

  it("keeps an accent that reads at 3:1 on the paper, with onAccent on its strip", () => {
    const face = on("bone", ink("Red"));
    const colours = paperColours(face);
    expect(contrastRatio(face.accent, colours.paper)).toBeGreaterThanOrEqual(PAPER_MIN_CONTRAST);
    expect(colours.strip).toBe(face.accent);
    expect(colours.onStrip).toBe(face.onAccent);
    expect(colours.price).toBe(face.accentText);
  });

  it("checks the price's text red first, then the accent, then falls back to the ground", () => {
    const base = on("night", ink("Royal"));
    const paper = paperFor(base);
    // A text red too pale for the paper gives way to an accent that reads.
    const pale = { ...base, accentText: ink("Cream") };
    expect(contrastRatio(pale.accentText, paper)).toBeLessThan(PAPER_MIN_CONTRAST);
    expect(contrastRatio(pale.accent, paper)).toBeGreaterThanOrEqual(PAPER_MIN_CONTRAST);
    expect(paperColours(pale).price).toBe(pale.accent);
    // Both too pale: the ground.
    expect(paperColours({ ...pale, accent: ink("Lime") }).price).toBe(pale.ground);
  });

  it("draws the line at exactly 3:1", () => {
    const face = on("night", ink("Red"));
    const paper = paperFor(face);
    // Found by search: the nearest colours either side of 3:1 against this paper.
    const [pass, fail] = ["#e600aa", "#c242cc"];
    expect(contrastRatio(pass, paper)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(pass, paper)).toBeLessThan(3.0001);
    expect(contrastRatio(fail, paper)).toBeLessThan(3);
    expect(contrastRatio(fail, paper)).toBeGreaterThan(2.9999);
    expect(paperColours({ ...face, accent: pass, accentText: pass }).strip).toBe(pass);
    expect(paperColours({ ...face, accent: pass, accentText: pass }).price).toBe(pass);
    expect(paperColours({ ...face, accent: fail, accentText: fail }).strip).toBe(face.ground);
    expect(paperColours({ ...face, accent: fail, accentText: fail }).price).toBe(face.ground);
  });

  it("prices in the text red over the accent when both read on the paper", () => {
    const face = { ...on("night", ink("Royal")), accentText: "#c40f27" };
    const paper = paperFor(face);
    expect(contrastRatio(face.accentText, paper)).toBeGreaterThanOrEqual(PAPER_MIN_CONTRAST);
    expect(contrastRatio(face.accent, paper)).toBeGreaterThanOrEqual(PAPER_MIN_CONTRAST);
    expect(paperColours(face).price).toBe(face.accentText);
    // The strip is always the accent itself, never the text red.
    expect(paperColours(face).strip).toBe(face.accent);
  });

  it("hands the front its variables", () => {
    const face = on("night", ink("Cream"));
    expect(wheatpasteVars(face)).toEqual({
      "--wp-paper": paperFor(face),
      "--wp-muted": paperMuted(face.ground, paperFor(face)),
      "--wp-price": face.ground,
      "--wp-strip": face.ground,
      "--wp-on-strip": face.ink,
    });
  });
});

describe("how a bill hangs", () => {
  const ids = Array.from({ length: 400 }, (_, index) => `piece-${index}`);

  it("is the same for the same piece every time", () => {
    expect(hashId("abc")).toBe(hashId("abc"));
    expect(billFor("7c1e")).toEqual(billFor("7c1e"));
  });

  it("turns between -2 and 2 degrees, never square, on one of the edges and corner pairs", () => {
    for (const id of ids) {
      const bill = billFor(id);
      expect(Math.abs(bill.turn)).toBeLessThanOrEqual(2);
      expect(bill.turn).not.toBe(0);
      expect(bill.edge).toBeGreaterThanOrEqual(0);
      expect(bill.edge).toBeLessThan(EDGES);
      expect(TAPE_CORNERS).toContain(bill.tape);
    }
  });

  it("differs from piece to piece: every edge, every corner pair, many turns", () => {
    const bills = ids.map(billFor);
    expect(new Set(bills.map((b) => b.edge)).size).toBe(EDGES);
    expect(new Set(bills.map((b) => b.tape)).size).toBe(TAPE_CORNERS.length);
    expect(new Set(bills.map((b) => b.turn)).size).toBeGreaterThan(15);
    expect(bills.some((b) => b.under) && bills.some((b) => !b.under)).toBe(true);
  });

  it("turns each strip of the name the other way from the last", () => {
    const turns = stripTurns(4);
    for (let index = 1; index < turns.length; index++) {
      expect(Math.sign(turns[index])).toBe(-Math.sign(turns[index - 1]));
    }
  });
});

describe("torn shapes", () => {
  const points = (shape: string) =>
    shape
      .replace(/^polygon\((.*)\)$/, "$1")
      .split(", ")
      .map((point) => point.split(" ").map((value) => Number.parseFloat(value)));

  it("are the same polygon for the same seed, and stay inside the sheet", () => {
    const tear = { top: 3, bottom: 2, sides: 1, teeth: 10, ends: 4 };
    expect(tornShape(5, tear)).toBe(tornShape(5, tear));
    expect(tornShape(5, tear)).not.toBe(tornShape(6, tear));
    const found = points(tornShape(5, tear));
    // Each edge's points, ends included.
    expect(found).toHaveLength(2 * 11 + 2 * 5);
    for (const [x, y] of found) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(100);
    }
  });

  it("tear only as deep as asked: a straight edge stays straight", () => {
    const found = points(tornShape(9, { top: 0, bottom: 3, teeth: 8, ends: 3 }));
    const top = found.slice(0, 9);
    expect(top.every(([, y]) => y === 0)).toBe(true);
    const bottom = found.slice(13, 22);
    expect(bottom.every(([, y]) => y >= 97 && y <= 100)).toBe(true);
    expect(bottom.some(([, y]) => y < 99.5)).toBe(true);
  });

  it("give the wall its edges, rags, scrap, tape and heading strip, all different", () => {
    const names = Object.keys(WALL_SHAPES);
    expect(names).toEqual(
      expect.arrayContaining(["--wp-edge-0", "--wp-edge-3", "--wp-rag-1", "--wp-scrap"]),
    );
    expect(new Set(Object.values(WALL_SHAPES)).size).toBe(names.length);
    for (const shape of Object.values(WALL_SHAPES)) expect(shape).toMatch(/^polygon\([\d.% ,]+\)$/);
  });
});

/** Every ground with every ink the editor offers, plus Chey's own kit. */
const allFaces = () => [
  storeFace(CHEY_KIT),
  ...(Object.keys(GROUNDS) as Ground[]).flatMap((ground) =>
    ["Red", "Cream", "Lime", "Mint", "Black", "White", "Royal"].map((name) =>
      on(ground, ink(name as Parameters<typeof ink>[0])),
    ),
  ),
];

describe("type on paper", () => {
  it("sets what a piece is at 4.5:1 or better on every ground", () => {
    for (const face of allFaces()) {
      const { paper, muted } = paperColours(face);
      expect(contrastRatio(muted, paper)).toBeGreaterThanOrEqual(PAPER_TEXT_CONTRAST);
    }
    // Softened where it can be, not just the ground.
    const night = on("night", ink("Red"));
    expect(paperColours(night).muted).not.toBe(night.ground);
    // The line under a bill's title is drawn in it.
    const css = readFileSync(new URL("./wheatpaste.css", import.meta.url), "utf8");
    expect(css.match(/\.wp-meta \{[^}]*\}/)?.[0]).toContain("color: var(--wp-muted);");
    // Nothing softer reads: the ground itself.
    expect(paperMuted("#777777", "#999999")).toBe("#777777");
  });

  it("rings a focused cosign in two tones that clear 3:1 on paper, white or black", () => {
    const css = readFileSync(new URL("./wheatpaste.css", import.meta.url), "utf8");
    expect(css).toMatch(
      /\.wp-bill \.crb:focus-visible \{\s*outline-color: var\(--pf-ground\);\s*box-shadow: 0 0 0 6px var\(--wp-paper\);/,
    );
    for (const face of allFaces()) {
      const paper = paperFor(face);
      for (const behind of [paper, "#ffffff", "#000000"]) {
        const best = Math.max(contrastRatio(face.ground, behind), contrastRatio(paper, behind));
        expect(best).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("never sets the price or the tagline strip below large-text size", () => {
    const css = readFileSync(new URL("./wheatpaste.css", import.meta.url), "utf8");
    const minimum = (rule: string) =>
      css.match(new RegExp(`\\.${rule} \\{[^}]*font-size: clamp\\(([\\d.]+)rem`))?.[1];
    // 1.5rem is large text even in the serif, which is set at weight 400.
    expect(Number(minimum("wp-price"))).toBeGreaterThanOrEqual(1.5);
    expect(Number(minimum("wp-tagline"))).toBeGreaterThanOrEqual(1.2);
  });

  it("fades the stencil as a whole, so a colour emoji fades with it", () => {
    const css = readFileSync(new URL("./wheatpaste.css", import.meta.url), "utf8");
    const stencil = css.match(/\.wp-stencil \{[^}]*\}/)?.[0] ?? "";
    expect(stencil).toMatch(/opacity: 0\.\d+;/);
    expect(stencil).not.toMatch(/color-mix/);
  });
});

describe("a name's strips", () => {
  it("are a word each up to four words", () => {
    expect(nameStrips("Cy (preview)")).toEqual(["Cy", "(preview)"]);
    expect(nameStrips("Big Mike Customs Co")).toEqual(["Big", "Mike", "Customs", "Co"]);
    expect(stripScale(NAME_STRIPS_MAX)).toBe(1);
  });

  it("pack a long name's words onto fewer, smaller strips, every word kept in order", () => {
    const name = "The Very Long Name Of A Store That Somebody Typed In Full";
    const strips = nameStrips(name);
    expect(strips.join(" ")).toBe(name);
    expect(strips.length).toBeLessThanOrEqual(6);
    for (const strip of strips) expect([...strip].length).toBeLessThanOrEqual(12);
    expect(stripScale(strips.length)).toBeLessThan(1);
    expect(stripScale(40)).toBe(0.6);
    // A word longer than a dozen letters gets its own strip, with room for itself.
    expect(nameStrips("a b c d Wildflowermammoth e")).toEqual([
      "a b c d",
      "Wildflowermammoth",
      "e",
    ]);
  });
});
