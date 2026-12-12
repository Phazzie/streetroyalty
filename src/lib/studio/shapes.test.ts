import { describe, expect, it } from "vitest";
import type { DesignLayer } from "./layers.ts";
import {
  SHAPE_KINDS,
  SHAPE_NAMES,
  SHAPE_SHARE,
  layerName,
  shapeBorderWidth,
  shapeBox,
  shapeCommands,
  shapeExtent,
  shapeInk,
  shapeOutlineWidth,
  shapePaint,
  shapeSvg,
  toSvgPath,
  traceShape,
  type ShapeCommand,
  type ShapeKind,
  type ShapeLayer,
} from "./shapes.ts";

const shape = (kind: ShapeKind, extra: Partial<ShapeLayer> = {}): ShapeLayer => ({
  id: `s-${kind}`,
  type: "shape",
  shape: kind,
  color: "#ff2d95",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
  ...extra,
});

/** Every point the path passes through, curves sampled finely. */
function points(commands: ShapeCommand[]): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let at = { x: 0, y: 0 };
  for (const c of commands) {
    if (c.op === "M" || c.op === "L") {
      at = { x: c.x, y: c.y };
      out.push(at);
    } else if (c.op === "Q") {
      for (let t = 0; t <= 1; t += 0.01) {
        const u = 1 - t;
        out.push({ x: u * u * at.x + 2 * u * t * c.cx + t * t * c.x, y: u * u * at.y + 2 * u * t * c.cy + t * t * c.y });
      }
      at = { x: c.x, y: c.y };
    } else if (c.op === "C") {
      for (let t = 0; t <= 1; t += 0.01) {
        const u = 1 - t;
        out.push({
          x: u ** 3 * at.x + 3 * u * u * t * c.c1x + 3 * u * t * t * c.c2x + t ** 3 * c.x,
          y: u ** 3 * at.y + 3 * u * u * t * c.c1y + 3 * u * t * t * c.c2y + t ** 3 * c.y,
        });
      }
      at = { x: c.x, y: c.y };
    }
  }
  return out;
}

function bounds(commands: ShapeCommand[]) {
  const all = points(commands);
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

describe("shape names and kinds", () => {
  it("has the five plan kinds with their labels", () => {
    expect([...SHAPE_KINDS]).toEqual(["rect", "circle", "line", "star", "badge"]);
    expect(SHAPE_KINDS.map((kind) => SHAPE_NAMES[kind])).toEqual(["Rectangle", "Circle", "Line", "Star", "Badge"]);
  });

  it("names a layer by its words, as artwork, or by its shape", () => {
    const text: DesignLayer = { id: "t", type: "text", text: "CROWN", font: "Anton", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 };
    const image: DesignLayer = { id: "i", type: "image", src: "https://cdn.test/a.png", x: 0.5, y: 0.5, scale: 1, rotation: 0 };
    expect(layerName(text)).toBe("CROWN");
    expect(layerName(image)).toBe("Artwork");
    expect(layerName(shape("star"))).toBe("Star");
    expect(layerName({ ...shape("star"), shape: "blob" as ShapeKind })).toBe("Shape");
  });
});

describe("shapeBox", () => {
  it("is 0.4 of the area wide at scale 1 and follows the scale", () => {
    expect(SHAPE_SHARE).toBe(0.4);
    const star = shapeBox(shape("star"), 12);
    expect(star.w).toBeCloseTo(4.8);
    expect(star.h).toBeCloseTo(4.8);
    expect(shapeBox(shape("badge", { scale: 2 }), 100).w).toBeCloseTo(80);
  });

  it("uses each kind's own proportions, and stretch where the kind allows it", () => {
    expect(shapeBox(shape("rect"), 100).h).toBeCloseTo(40 / 1.6);
    expect(shapeBox(shape("circle"), 100).h).toBeCloseTo(40);
    expect(shapeBox(shape("line"), 100).h).toBeCloseTo(40 / 12);
    expect(shapeBox(shape("circle", { stretch: 2 }), 100).h).toBeCloseTo(20);
    expect(shapeBox(shape("star", { stretch: 3 }), 100).h).toBeCloseTo(40);
    expect(shapeBox(shape("badge", { stretch: 3 }), 100).h).toBeCloseTo(40);
  });

  it("clamps numbers from rows that were never parsed, and never gives NaN", () => {
    expect(shapeBox(shape("line", { stretch: 999 }), 100).h).toBeCloseTo(40 / 120);
    expect(shapeBox(shape("rect", { stretch: 0.01 }), 100).h).toBeCloseTo(160);
    const bad = { ...shape("rect"), scale: "big", stretch: null } as unknown as ShapeLayer;
    expect(shapeBox(bad, 100)).toEqual({ w: 40, h: 25 });
    expect(shapeBox(shape("rect", { scale: 99 }), 100).w).toBeCloseTo(120);
    expect(shapeBox(shape("rect", { scale: Number.NaN }), 100).w).toBeCloseTo(40);
  });
});

describe("shape outlines", () => {
  for (const kind of SHAPE_KINDS) {
    it(`fills its box and stays inside it: ${kind}`, () => {
      const box = shapeBox(shape(kind), 300);
      const b = bounds(shapeCommands(kind, box.w, box.h));
      const slack = 0.01 * box.w;
      expect(b.left).toBeGreaterThanOrEqual(-box.w / 2 - slack);
      expect(b.right).toBeLessThanOrEqual(box.w / 2 + slack);
      expect(b.top).toBeGreaterThanOrEqual(-box.h / 2 - slack);
      expect(b.bottom).toBeLessThanOrEqual(box.h / 2 + slack);
      // Hugs the box on at least one axis and is centred on it.
      const hugsX = b.right - b.left > box.w * 0.97;
      const hugsY = b.bottom - b.top > box.h * 0.97;
      expect(hugsX || hugsY).toBe(true);
      expect(Math.abs(b.left + b.right)).toBeLessThan(slack);
      expect(Math.abs(b.top + b.bottom)).toBeLessThan(slack);
    });
  }

  it("draws circles from four cubic curves", () => {
    expect(shapeCommands("circle", 10, 10).filter((c) => c.op === "C")).toHaveLength(4);
  });

  it("points the star straight up", () => {
    const commands = shapeCommands("star", 100, 100);
    expect(commands[0]).toMatchObject({ op: "M", x: 0 });
    // The first point is the highest one.
    expect(commands[0] && "y" in commands[0] ? commands[0].y : 0).toBeCloseTo(bounds(commands).top);
  });

  it("gives the badge sixteen scallops", () => {
    expect(shapeCommands("badge", 100, 100).filter((c) => c.op === "Q")).toHaveLength(16);
  });

  it("insets an outline so the stroke never grows the box", () => {
    for (const kind of ["rect", "circle", "star", "badge"] as const) {
      const box = shapeBox(shape(kind), 300);
      const paint = shapePaint(shape(kind, { outline: true }), box.w, box.h);
      expect(paint.fill).toBeNull();
      expect(paint.line?.width).toBeCloseTo(shapeOutlineWidth(box.w, box.h));
      const half = (paint.line?.width ?? 0) / 2;
      const b = bounds(paint.commands);
      expect(b.right + half).toBeLessThanOrEqual(box.w / 2 + 0.01 * box.w);
      expect(b.bottom + half).toBeLessThanOrEqual(box.h / 2 + 0.01 * box.w);
    }
  });

  it("puts a sticker border under the fill, and grows the extent by its width", () => {
    const box = shapeBox(shape("circle"), 100);
    const paint = shapePaint(shape("circle", { stroke: "#FFFFFF" }), box.w, box.h);
    expect(paint.fill).toBe("#ff2d95");
    expect(paint.line).toEqual({ color: "#ffffff", width: shapeBorderWidth(box.w, box.h) });
    const extent = shapeExtent(shape("circle", { stroke: "#ffffff" }), 100);
    expect(extent.w).toBeCloseTo(box.w + shapeBorderWidth(box.w, box.h));
    // No border with an outline, or with a colour that is not a hex.
    expect(shapeExtent(shape("circle", { stroke: "#ffffff", outline: true }), 100)).toEqual(box);
    expect(shapeExtent(shape("circle", { stroke: "white" }), 100)).toEqual(box);
  });

  it("keeps a line's border to half its thickness", () => {
    const box = shapeBox(shape("line", { stretch: 120 }), 100);
    expect(shapeBorderWidth(box.w, box.h)).toBeCloseTo(box.h / 2);
  });

  it("never outlines a line", () => {
    const paint = shapePaint(shape("line", { outline: true }), 100, 10);
    expect(paint.fill).toBe("#ff2d95");
  });
});

describe("shapeInk", () => {
  it("keeps any 6-digit hex in lower case and makes anything else Hot pink", () => {
    expect(shapeInk("#123456")).toBe("#123456");
    expect(shapeInk("#ABCDEF")).toBe("#abcdef");
    expect(shapeInk("red")).toBe("#ff2d95");
    expect(shapeInk(undefined)).toBe("#ff2d95");
    expect(shapeInk("#fff")).toBe("#ff2d95");
  });
});

describe("drawing the commands", () => {
  it("writes SVG path data moved to the centre", () => {
    expect(toSvgPath([{ op: "M", x: 1, y: 2 }, { op: "L", x: -1, y: 0.123 }, { op: "Z" }], 10, 20)).toBe("M11 22L9 20.12Z");
  });

  it("replays the same commands on a canvas", () => {
    const calls: string[] = [];
    const sink = {
      beginPath: () => calls.push("begin"),
      moveTo: (x: number, y: number) => calls.push(`M${x},${y}`),
      lineTo: (x: number, y: number) => calls.push(`L${x},${y}`),
      quadraticCurveTo: () => calls.push("Q"),
      bezierCurveTo: () => calls.push("C"),
      closePath: () => calls.push("Z"),
    };
    traceShape(sink, [
      { op: "M", x: 0, y: 0 },
      { op: "L", x: 1, y: 1 },
      { op: "Q", cx: 1, cy: 0, x: 2, y: 2 },
      { op: "C", c1x: 0, c1y: 0, c2x: 0, c2y: 0, x: 3, y: 3 },
      { op: "Z" },
    ]);
    expect(calls).toEqual(["begin", "M0,0", "L1,1", "Q", "C", "Z"]);
  });
});

describe("shapeSvg", () => {
  it("is one path in the shape's ink, turned by the transform it is given", () => {
    const svg = shapeSvg(shape("star"), 100, 120, 200, "rotate(30 100 120)");
    expect(svg).toMatch(/^<path d="M[^"]+" fill="#ff2d95" transform="rotate\(30 100 120\)"\/>$/);
  });

  it("draws an outline with no fill, and a border beneath the fill", () => {
    expect(shapeSvg(shape("circle", { outline: true }), 0, 0, 100, "")).toContain('fill="none" stroke="#ff2d95"');
    const bordered = shapeSvg(shape("circle", { stroke: "#ffffff" }), 0, 0, 100, "");
    expect(bordered).toContain('fill="#ff2d95" stroke="#ffffff"');
    expect(bordered).toContain('paint-order="stroke"');
    expect(bordered).toContain('stroke-linejoin="round"');
  });

  it("draws nothing for an unknown kind, and never NaN, ids or a bad colour", () => {
    expect(shapeSvg({ ...shape("star"), shape: "blob" as ShapeKind }, 0, 0, 100, "")).toBe("");
    const bad = { ...shape("rect"), scale: "big", stretch: null, color: "url(#x)", stroke: '"/><script>' } as unknown as ShapeLayer;
    const svg = shapeSvg(bad, 50, 50, 100, "");
    expect(svg).toContain('fill="#ff2d95"');
    expect(svg).not.toMatch(/NaN|id=|script|url\(/);
    expect(shapeSvg(shape("rect"), Number.NaN, 0, 100, "")).toBe("");
    expect(shapeSvg(shape("rect"), 0, 0, 100, "rotate(NaN 0 0)")).toBe("");
  });
});
