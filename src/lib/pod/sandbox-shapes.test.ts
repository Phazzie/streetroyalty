import { describe, expect, it } from "vitest";
import { buildMockupSvg } from "./sandbox.ts";

describe("practice mockups", () => {
  it("draw a shape layer as a path in its colour", () => {
    const url = buildMockupSvg({
      shape: "tee",
      colorHex: "#141414",
      placement: "front",
      layers: [
        { id: "s", type: "shape", shape: "badge", color: "#d4a017", x: 0.5, y: 0.5, scale: 1, rotation: 15, flipX: true },
      ],
    });
    const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1));
    expect(svg).toMatch(/<path d="M[^"]*" fill="#d4a017" transform="rotate\(15\.0 [^"]*scale\(-1 1\)/);
    expect(svg).not.toContain("NaN");
  });

  it("turns a shape with a missing or endless rotation by 0, never Infinity or NaN", () => {
    for (const rotation of [undefined, Infinity, Number.NaN]) {
      const url = buildMockupSvg({
        shape: "tee",
        colorHex: "#141414",
        placement: "front",
        layers: [{ id: "s", type: "shape", shape: "star", color: "#d4a017", x: 0.5, y: 0.5, scale: 1, rotation } as never],
      });
      const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1));
      expect(svg).toMatch(/<path d="M[^"]*" fill="#d4a017" transform="rotate\(0\.0 /);
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });
});
