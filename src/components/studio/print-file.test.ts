import { describe, expect, it } from "vitest";
import type { DesignLayer } from "@/lib/pod/types";
import { garmentMockupMarkup } from "@/lib/gfx/garments";
import { paintLayers } from "./print-file.ts";

const PICTURE: DesignLayer = { id: "p", type: "image", src: "data:image/png;base64,AAAA", x: 0.5, y: 0.5, scale: 1, rotation: 0 };

/** The size paintLayers draws a picture at, on a print area of the given inches. */
function drawnPicture(widthIn: number, heightIn: number, image: { width: number; height: number }) {
  const drawn: number[][] = [];
  const noop = () => {};
  const ctx = { clearRect: noop, save: noop, restore: noop, translate: noop, rotate: noop, drawImage: (...args: number[]) => drawn.push(args.slice(1)) };
  paintLayers(ctx as unknown as CanvasRenderingContext2D, widthIn * 150, heightIn * 150, [PICTURE], [image as HTMLImageElement]);
  const [, , w, h] = drawn[0]!;
  return { w: w!, h: h! };
}

describe("a picture when its spot's print area changes shape", () => {
  // The sleeves moved to Printful's own sizes on 2026-12-12: tee 3.5 x 3.5 to 4 x 3.5,
  // long sleeves 3.5 x 12 to 3 x 12. A picture may grow or shrink, never squash.
  it.each([
    [3.5, 3.5, 4, 3.5],
    [3.5, 12, 3, 12],
  ])("stays square in the print file and the studio canvas: %s x %s to %s x %s", (w0, h0, w1, h1) => {
    const before = drawnPicture(w0, h0, { width: 500, height: 500 });
    const after = drawnPicture(w1, h1, { width: 500, height: 500 });
    expect(before.w).toBeCloseTo(before.h, 6);
    expect(after.w).toBeCloseTo(after.h, 6);
    // Only its size follows the area's width.
    expect(after.w / before.w).toBeCloseTo(w1 / w0, 6);
  });

  it("stays square on the drawn mockup", () => {
    for (const printArea of [{ widthIn: 4, heightIn: 3.5 }, { widthIn: 3, heightIn: 12 }]) {
      const svg = garmentMockupMarkup({ shape: "tee", placement: "sleeve_left", colorHex: "#111111", layers: [PICTURE], printArea } as Parameters<typeof garmentMockupMarkup>[0]);
      // The picture's box keeps the picture's own proportions inside it.
      expect(svg).toMatch(/<image [^>]*preserveAspectRatio="xMidYMid meet"/);
    }
  });
});
