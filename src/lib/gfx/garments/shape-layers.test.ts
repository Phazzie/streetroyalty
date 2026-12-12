import { describe, expect, it } from "vitest";
import type { DesignLayer } from "../../pod/types.ts";
import { garmentMockupMarkup } from "./index.ts";

const WORD: DesignLayer = {
  id: "t",
  type: "text",
  text: "CROWN",
  font: "Archivo Black",
  color: "#d6ff3c",
  x: 0.5,
  y: 0.3,
  scale: 1,
  rotation: -6,
  stroke: "#111111",
};
const STAR: DesignLayer = {
  id: "s",
  type: "shape",
  shape: "star",
  color: "#2b3fd6",
  x: 0.5,
  y: 0.6,
  scale: 1,
  rotation: 20,
};

const markup = (layers: unknown[]) =>
  garmentMockupMarkup({ shape: "tee", colorHex: "#efe6d6", placement: "front", layers: layers as DesignLayer[] });

/** The shape paths in a mockup: the ones in an ink, not the garment's own paths. */
const shapePaths = (svg: string) => svg.match(/<path d="M[^"]*"[^>]*fill="#(?:2b3fd6|ff2d95)"[^>]*\/>/g) ?? [];

describe("shape layers on drawn mockups", () => {
  it("draw a path in the shape's colour, turned with the layer", () => {
    const paths = shapePaths(markup([STAR]));
    expect(paths).toHaveLength(1);
    expect(paths[0]).toContain('fill="#2b3fd6"');
    expect(paths[0]).toMatch(/transform="rotate\(20 /);
  });

  it("group a see-through shape's opacity as text does, and leave a hidden one out", () => {
    expect(markup([{ ...STAR, opacity: 0.5 }])).toMatch(/<g opacity="0.5"><path d="M[^"]*" fill="#2b3fd6"/);
    expect(shapePaths(markup([{ ...STAR, hidden: true }]))).toHaveLength(0);
  });

  it("draw a stored row with bad values as nothing or the default, never NaN or ids", () => {
    const rows = [
      { ...STAR, color: "url(#f)" },
      { ...STAR, shape: "blob" },
      { ...STAR, shape: "rect", scale: "big", stretch: null },
      { ...STAR, x: "left", y: undefined, rotation: "lots" },
      { ...STAR, stroke: '"/><script>' },
    ];
    const plain = markup([]);
    for (const row of rows) {
      const svg = markup([row]);
      expect(svg).not.toMatch(/NaN|script/);
      for (const path of shapePaths(svg)) expect(path).not.toMatch(/url\(|id=/);
      expect(svg.match(/id="/g)?.length ?? 0).toBe(plain.match(/id="/g)?.length ?? 0);
    }
    expect(shapePaths(markup([rows[0]]))[0]).toContain('fill="#ff2d95"');
    expect(markup([rows[1]])).toBe(plain);
    expect(shapePaths(markup([rows[2]]))).toHaveLength(1);
  });

  it("leave the markup for words exactly as it was", () => {
    const words = markup([WORD]);
    const withShape = markup([STAR, WORD]);
    const [path] = shapePaths(withShape);
    expect(withShape.replace(path ?? "", "")).toBe(words);
    expect(markup([{ ...STAR, hidden: true }, WORD])).toBe(words);
  });

  it("draw a word with the same tag as before shapes existed (frozen from 3.1b)", () => {
    const tag = markup([WORD]).match(/<text[^>]*>CROWN<\/text>/)?.[0];
    expect(tag).toBe(
      `<text x="240" y="254.4" fill="#d6ff3c" stroke="#111111" stroke-width="4.2" stroke-linejoin="round" paint-order="stroke" font-family="'Archivo Black','Arial Black','Arial Bold',Impact,'Helvetica Neue',Arial,sans-serif" font-weight="900" font-size="23.5" text-anchor="middle" dominant-baseline="central" textLength="91.3" lengthAdjust="spacingAndGlyphs" transform="rotate(-6 240 254.4)">CROWN</text>`,
    );
  });
});
