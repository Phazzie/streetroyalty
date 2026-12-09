import { describe, expect, it } from "vitest";
import type { Pixels } from "./effects.ts";
import { clearBounds, cropPixels, inkShare, liftInk, padPixels } from "./ink.ts";

function picture(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  }
  return { data, width, height };
}

const alphaAt = (pixels: Pixels, x: number, y: number) => pixels.data[(y * pixels.width + x) * 4 + 3];

describe("lifting a drawing off its paper", () => {
  // A phone photo: a dark desk down the left, cream paper lit unevenly, a pen line, and a
  // soft shadow across the paper's right side.
  const photo = picture(200, 140, (x, y) => {
    if (x < 14) return [70, 60, 52, 255];
    if (y >= 68 && y <= 71 && x >= 50 && x <= 150) return [28, 28, 36, 255];
    const shade = x > 120 ? 40 : 0;
    const light = 230 - Math.round(y / 6) - shade;
    return [light, light - 5, light - 16, 255];
  });
  const lifted = liftInk(photo);

  it("keeps the pen line solid", () => {
    expect(alphaAt(lifted, 100, 69)).toBe(255);
    expect(alphaAt(lifted, 140, 70)).toBe(255);
  });

  it("clears the paper, its shadow and the desk at the edge", () => {
    expect(alphaAt(lifted, 80, 30)).toBe(0);
    expect(alphaAt(lifted, 160, 30)).toBe(0);
    expect(alphaAt(lifted, 5, 70)).toBe(0);
    expect(alphaAt(lifted, 15, 70)).toBe(0);
  });

  it("leaves only the line, a small share of the sheet", () => {
    const share = inkShare(lifted);
    expect(share).toBeGreaterThan(0.01);
    expect(share).toBeLessThan(0.03);
  });

  it("finds nothing on a blank sheet", () => {
    expect(inkShare(liftInk(picture(80, 60, (x) => [220 - x, 216 - x, 205 - x, 255])))).toBe(0);
  });
});

describe("cropping by shares of the picture", () => {
  it("keeps the box asked for", () => {
    const grid = picture(10, 10, (x, y) => [x * 10, y * 10, 0, 255]);
    const kept = cropPixels(grid, [0.2, 0.3, 0.6, 1]);
    expect([kept.width, kept.height]).toEqual([4, 7]);
    expect(Array.from(kept.data.subarray(0, 4))).toEqual([20, 30, 0, 255]);
  });
});

describe("the box around the art", () => {
  it("finds what isn't see-through, with a margin", () => {
    const mark = picture(100, 50, (x, y) => (x >= 40 && x < 60 && y >= 10 && y < 20 ? [0, 0, 0, 255] : [0, 0, 0, 0]));
    expect(clearBounds(mark, 0)).toEqual([0.4, 0.2, 0.6, 0.4]);
    expect(clearBounds(mark, 0.02)).toEqual([0.38, 0.16, 0.62, 0.44]);
    expect(clearBounds(picture(4, 4, () => [0, 0, 0, 0]))).toBeNull();
  });
});

describe("a drawing with filled areas", () => {
  // A light sheet with a solid dark square, wider than the paper grid's cells.
  const sheet = picture(280, 280, (x, y) => (x >= 70 && x < 210 && y >= 70 && y < 210 ? [20, 20, 24, 255] : [236, 232, 224, 255]));
  const lifted = liftInk(sheet);

  it("keeps the whole square, middle included", () => {
    expect(alphaAt(lifted, 140, 140)).toBe(255);
    expect(alphaAt(lifted, 100, 180)).toBe(255);
    expect(alphaAt(lifted, 30, 30)).toBe(0);
    expect(inkShare(lifted)).toBeCloseTo(0.25, 2);
  });
});

describe("padding a thin picture", () => {
  it("centres it on its own edge colour until the short side is long enough", () => {
    const strip = picture(10, 4, (x, y) => (x === 5 && y === 1 ? [0, 0, 0, 255] : [200, 100, 50, 255]));
    const padded = padPixels(strip, 8);
    expect([padded.width, padded.height]).toEqual([10, 8]);
    expect(Array.from(padded.data.slice(0, 4))).toEqual([200, 100, 50, 255]);
    // Two rows of border above, so the dot moves from row 1 to row 3.
    expect(Array.from(padded.data.slice((3 * 10 + 5) * 4, (3 * 10 + 5) * 4 + 4))).toEqual([0, 0, 0, 255]);
    expect(padPixels(strip, 4)).toBe(strip);
  });
});
