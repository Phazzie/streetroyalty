import { describe, expect, it } from "vitest";
import { logoFacts } from "./logo-facts.ts";

/** A square picture: `back` everywhere, `ink` in the middle half. Colours are [r, g, b, a]. */
function picture(side: number, back: number[], ink: number[]) {
  const data = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      const inside = x >= side / 4 && x < (side * 3) / 4 && y >= side / 4 && y < (side * 3) / 4;
      data.set(inside ? ink : back, (y * side + x) * 4);
    }
  }
  return { data, width: side, height: side };
}

describe("reading a logo", () => {
  it("finds a see-through backdrop and the ink on it", () => {
    expect(logoFacts(picture(20, [0, 0, 0, 0], [200, 20, 30, 255]))).toEqual({
      ink: "#c8141e",
      inks: ["#c8141e"],
      clear: true,
    });
  });

  it("finds a solid backdrop and leaves it out of the ink", () => {
    expect(logoFacts(picture(20, [250, 250, 250, 255], [20, 40, 200, 255]))).toEqual({
      ink: "#1428c8",
      inks: ["#1428c8"],
      clear: false,
    });
  });

  it("names every ink with a real share of the logo, busiest first, and drops specks", () => {
    const facts = logoFacts(picture(20, [0, 0, 0, 0], [220, 30, 50, 255]));
    // Black words under the red mark: the bottom quarter of the ink box.
    const { data } = picture(20, [0, 0, 0, 0], [220, 30, 50, 255]);
    for (let y = 12; y < 15; y++)
      for (let x = 5; x < 15; x++) data.set([15, 15, 15, 255], (y * 20 + x) * 4);
    data.set([10, 200, 10, 255], (6 * 20 + 6) * 4);
    expect(facts.inks).toEqual(["#dc1e32"]);
    expect(logoFacts({ data, width: 20, height: 20 }).inks).toEqual(["#dc1e32", "#0f0f0f"]);
  });

  it("falls back to near-black when there is no ink at all", () => {
    expect(logoFacts(picture(10, [255, 255, 255, 255], [255, 255, 255, 255]))).toEqual({
      ink: "#111111",
      inks: ["#111111"],
      clear: false,
    });
    expect(logoFacts({ data: new Uint8ClampedArray(0), width: 0, height: 0 })).toEqual({
      ink: "#111111",
      inks: ["#111111"],
      clear: false,
    });
  });
});
