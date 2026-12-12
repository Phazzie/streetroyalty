import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { DesignLayer } from "../../pod/types.ts";
import { GARMENT_SHAPES, garmentFlatSvg, garmentMockupMarkup } from "./index.ts";

// Golden hashes of the drawings, so moving their colours and fonts into one place cannot
// change a picture. Spellings are evened out first: #000 and #000000 are one colour.

function normalise(svg: string): string {
  const text = svg.startsWith("data:") ? decodeURIComponent(svg.slice(svg.indexOf(",") + 1)) : svg;
  // Only colour codes are evened out, so a change in drawn words or attributes still shows.
  return text
    .replace(/#[0-9a-f]{3,6}\b/gi, (code) => code.toLowerCase())
    .replace(/#([0-9a-f])([0-9a-f])([0-9a-f])(?![0-9a-f])/g, "#$1$1$2$2$3$3");
}

const hash = (svg: string) => createHash("sha256").update(normalise(svg)).digest("hex");

const layers: DesignLayer[] = [
  // No colour of its own, as a stored row can be: it takes the garment's trim ink.
  { id: "a", type: "text", text: "PAID IN FULL", font: "Archivo Black", x: 0.5, y: 0.3, scale: 1, rotation: 0 } as DesignLayer,
  { id: "b", type: "text", text: "made when you order it", font: "Outfit", color: "#e0182d", x: 0.5, y: 0.7, scale: 0.6, rotation: -4 },
];

describe("garment drawings stay the same", () => {
  it("mockups, every shape, colour and side", () => {
    const hashes: Record<string, string> = {};
    for (const shape of GARMENT_SHAPES) {
      for (const colorHex of ["#0a0a0b", "#f2ece4", "#7a3b2e"]) {
        for (const placement of ["front", "back"]) {
          hashes[`${shape} ${colorHex} ${placement}`] = hash(
            garmentMockupMarkup({ shape, colorHex, placement, layers }),
          );
        }
      }
    }
    expect(hashes).toMatchSnapshot();
  });

  it("flat drawings for the catalog", () => {
    const hashes = Object.fromEntries(
      GARMENT_SHAPES.map((shape) => [shape, hash(garmentFlatSvg(shape, "#f4f4f4"))]),
    );
    expect(hashes).toMatchSnapshot();
  });

  it("the hoodie with no cords, which GARMENT_SHAPES leaves out", () => {
    const hashes: Record<string, string> = { flat: hash(garmentFlatSvg("hoodienocords", "#f4f4f4")) };
    for (const colorHex of ["#0a0a0b", "#f2ece4", "#7a3b2e"]) {
      for (const placement of ["front", "back"]) {
        hashes[`hoodienocords ${colorHex} ${placement}`] = hash(
          garmentMockupMarkup({ shape: "hoodienocords", colorHex, placement, layers }),
        );
      }
    }
    expect(hashes).toMatchSnapshot();
  });

  it("normalises colour spellings only", () => {
    expect(normalise('<a fill="#FFF" href="url(#f)"/><b fill="#000000"/>')).toBe(
      '<a fill="#ffffff" href="url(#f)"/><b fill="#000000"/>',
    );
  });
});

describe("flat drawing with no colour", () => {
  it("is the pale catalog drawing", () => {
    for (const shape of GARMENT_SHAPES) {
      const pale = garmentFlatSvg(shape, "#f4f4f4");
      expect(garmentFlatSvg(shape)).toBe(pale);
      expect(garmentFlatSvg(shape, null)).toBe(pale);
    }
  });
});
