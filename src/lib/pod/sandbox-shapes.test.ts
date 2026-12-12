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
});
