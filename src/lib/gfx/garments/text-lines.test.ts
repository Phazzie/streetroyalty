import { describe, expect, it } from "vitest";
import type { DesignLayer } from "../../pod/types.ts";
import { LINE_FIT, TEXT_EM, textWidthEm } from "../../text/layout.ts";
import { garmentMockupMarkup } from "./index.ts";

/** Words over several lines, and lines too long for their spot, on drawn mockups. */

const WORD: DesignLayer = {
  id: "t",
  type: "text",
  text: "CROWN",
  font: "Archivo Black",
  color: "#d6ff3c",
  x: 0.5,
  y: 0.4,
  scale: 1,
  rotation: 0,
};

const markup = (layers: DesignLayer[], placement = "front", shape = "tee") =>
  garmentMockupMarkup({ shape, colorHex: "#141414", placement, layers });

/** The print area's box on the drawing, read off its clip path. */
function printWindow(shape: string, placement: string) {
  const svg = garmentMockupMarkup({ shape, colorHex: "#141414", placement, layers: [] });
  const clip = /<clipPath id="p"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  return { x: Number(clip?.[1]), y: Number(clip?.[2]), w: Number(clip?.[3]), h: Number(clip?.[4]) };
}

/** The layer's own texts, leaving out the drawing's caption. */
const texts = (svg: string) =>
  [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)]
    .map((match) => ({ attrs: match[1] ?? "", words: match[2] ?? "" }))
    .filter((text) => !text.words.startsWith("PREVIEW"));
const attr = (attrs: string, name: string) => Number(new RegExp(` ?${name}="([-\\d.]+)"`).exec(attrs)?.[1]);

describe("text blocks on drawn mockups", () => {
  it("draws three lines as three texts in one turned group, top to bottom", () => {
    const svg = markup([{ ...WORD, text: "NO DAYS\nOFF\nEVER", rotation: 10 }]);
    const group = /<g [^>]*transform="rotate\(10 [^"]*"><g [^>]*>((?:<text [^>]*>[^<]*<\/text>)+)<\/g><\/g>/.exec(svg);
    expect(group).not.toBeNull();
    const lines = texts(group?.[1] ?? "");
    expect(lines.map((line) => line.words)).toEqual(["NO DAYS", "OFF", "EVER"]);
    const ys = lines.map((line) => attr(line.attrs, "y"));
    expect(ys[0]).toBeLessThan(ys[1]!);
    expect(ys[1]).toBeLessThan(ys[2]!);
    // The middle line sits on the layer's y; the gap is the leading times the letter size.
    const area = printWindow("tee", "front");
    expect(ys[1]).toBeCloseTo(area.y + area.h * 0.4, 1);
    expect(ys[2]! - ys[1]!).toBeCloseTo(area.h * TEXT_EM * 1.05, 1);
    for (const line of lines) expect(line.attrs).toContain('lengthAdjust="spacingAndGlyphs"');
  });

  it("anchors lines to the block's left or right edge", () => {
    const left = texts(markup([{ ...WORD, text: "NO DAYS\nOFF", align: "left" }]));
    expect(left.map((line) => line.attrs.match(/text-anchor="(\w+)"/)?.[1])).toEqual(["start", "start"]);
    expect(attr(left[0]!.attrs, "x")).toBeCloseTo(attr(left[1]!.attrs, "x"), 5);
    const right = texts(markup([{ ...WORD, text: "NO DAYS\nOFF", align: "right" }]));
    expect(right.map((line) => line.attrs.match(/text-anchor="(\w+)"/)?.[1])).toEqual(["end", "end"]);
    expect(attr(right[0]!.attrs, "x")).toBeGreaterThan(attr(left[0]!.attrs, "x"));
  });

  it("draws a two-line block with a stored bend flat", () => {
    const svg = markup([{ ...WORD, text: "NO DAYS\nOFF", arc: -40 }]);
    const lines = texts(svg).filter((line) => /NO DAYS|OFF/.test(line.words));
    expect(lines.map((line) => line.words)).toEqual(["NO DAYS", "OFF"]);
    expect(svg).not.toMatch(/<text [^>]*>N<\/text>/);
  });

  it("shrinks a flat line too long for its spot: smaller letters, same tag", () => {
    const area = printWindow("longsleeve", "sleeve_right");
    const [line] = texts(markup([{ ...WORD, text: "ROYALTY", scale: 2 }], "sleeve_right", "longsleeve"));
    expect(line?.attrs).toContain('lengthAdjust="spacingAndGlyphs"');
    const fitted = attr(line!.attrs, "font-size");
    expect(fitted).toBeLessThan(area.h * TEXT_EM * 2);
    // The widest it may run, at its own proportions: the size comes down, not the width.
    expect(fitted * textWidthEm("ROYALTY", "Archivo Black")).toBeCloseTo(area.w * LINE_FIT, 0);
    expect(attr(line!.attrs, "textLength")).toBeLessThanOrEqual(area.w * LINE_FIT + 0.05);
  });

  it("lays every sticker outline under every fill", () => {
    const svg = markup([{ ...WORD, text: "NO DAYS\nOFF", stroke: "#111111" }]);
    const groups = /<g fill="#111111"[^>]*stroke="#111111"[^>]*>(.*?)<\/g><g fill="#d6ff3c">(.*?)<\/g>/.exec(svg);
    expect(groups?.[1]).toBe(groups?.[2]);
    expect(texts(groups?.[1] ?? "").map((line) => line.words)).toEqual(["NO DAYS", "OFF"]);
  });

  it("keeps each line's letters as XML can carry them", () => {
    const svg = markup([{ ...WORD, text: "A<B\nC&D\u0001" }]);
    expect(texts(svg).map((line) => line.words)).toEqual(["A&lt;B", "C&amp;D"]);
  });

  it("never draws a spaced line in a narrow font wider than the room", () => {
    const area = printWindow("tee", "front");
    for (const align of [undefined, "left", "right"] as const) {
      for (const text of ["WORLD TOUR 2026", "WORLD TOUR 2026\nCHICAGO"]) {
        const svg = markup([{ ...WORD, text, font: "Bebas Neue", tracking: 0.2, scale: 1.6, align }]);
        const size = Number(/font-size="([\d.]+)"/.exec(svg.slice(svg.indexOf("WORLD") - 2000))?.[1]);
        // As drawn: the display face's widths plus the gaps, at the size on the tag.
        const drawn = (textWidthEm("WORLD TOUR 2026", "Archivo Black") + 0.2 * 14) * size;
        expect(drawn).toBeLessThanOrEqual(area.w * LINE_FIT + 0.2);
      }
    }
  });

  it("draws a saved spaced or outlined one-liner in a narrow font exactly as before lines (frozen from main)", () => {
    const face = `font-family="'Archivo Black','Arial Black','Arial Bold',Impact,'Helvetica Neue',Arial,sans-serif" font-weight="900"`;
    const tail = 'text-anchor="middle" dominant-baseline="central" transform="rotate(0 240 271.2)"';
    const rows: [string, string, number, boolean, number, string][] = [
      ["Anton", "WORLD TOUR", 0.4, false, 1.3, `fill="#d6ff3c" ${face} font-size="10.8" letter-spacing="4.3"`],
      ["Bebas Neue", "WORLD TOUR 2026", 0.2, false, 1.6, `fill="#d6ff3c" ${face} font-size="9" letter-spacing="1.8"`],
      ["Pirata One", "NO DAYS OFF", 0.1, true, 1.2, `fill="none" stroke="#d6ff3c" stroke-width="1.1" stroke-linejoin="round" ${face} font-size="14" letter-spacing="1.4"`],
      ["Big Shoulders Display", "SOCIETY", 0.34, false, 1, `fill="#d6ff3c" ${face} font-size="16.9" letter-spacing="5.8"`],
    ];
    for (const [font, text, tracking, outline, scale, paint] of rows) {
      const svg = markup([{ ...WORD, text, font, tracking, scale, ...(outline ? { outline: true } : {}) }]);
      expect(svg).toContain(`<text x="240" y="271.2" ${paint} ${tail}>${text}</text>`);
    }
  });

  it("puts a right-aligned spaced line's last letter on the block's edge", () => {
    const right = markup([{ ...WORD, text: "NO DAYS\nOFF", tracking: 0.3, align: "right" }]);
    const left = markup([{ ...WORD, text: "NO DAYS\nOFF", tracking: 0.3, align: "left" }]);
    const size = Number(/<g [^>]*font-size="([\d.]+)" transform/.exec(right)?.[1]);
    const block = (textWidthEm("NO DAYS", "Archivo Black") + 0.3 * 6) * size;
    // SVG adds the spacing after the last letter too, so the end anchor sits one gap out.
    const span = attr(texts(right)[0]!.attrs, "x") - attr(texts(left)[0]!.attrs, "x");
    expect(span).toBeCloseTo(block + 0.3 * size, 0);
  });
});
