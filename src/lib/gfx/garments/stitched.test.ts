import { describe, expect, it } from "vitest";
import { garmentStage } from "./index.ts";
import { areaSeams, samplePath } from "./seams.ts";
import {
  CX,
  drawGarment,
  resolveShape,
  resolveView,
  type GarmentShape,
  type PrintWindow,
} from "./shapes.ts";

const TOPS: GarmentShape[] = ["tee", "longsleeve", "crew", "hoodie"];
const WRISTED: GarmentShape[] = ["crew", "hoodie"];
const CHEST = { widthIn: 4, heightIn: 4 };
const WRIST = { widthIn: 2, heightIn: 3 };
const BEANIE_FRONT = { widthIn: 5, heightIn: 1.75 };

type Pt = readonly [number, number];

const draw = (shape: GarmentShape, placement: string) =>
  drawGarment(shape, resolveView(shape, placement), placement);
const centre = (window: PrintWindow): Pt => [window.x + window.w / 2, window.y + window.h / 2];

/** The four corners of a window, turned about its centre the way the picture turns it. */
function corners(window: PrintWindow): Pt[] {
  const [cx, cy] = centre(window);
  const turn = (window.rot * Math.PI) / 180;
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const dx = ((sx ?? 0) * window.w) / 2;
    const dy = ((sy ?? 0) * window.h) / 2;
    return [
      cx + dx * Math.cos(turn) - dy * Math.sin(turn),
      cy + dx * Math.sin(turn) + dy * Math.cos(turn),
    ] as const;
  });
}

/** Even-odd test against every closed run of an outline. */
function insideOutline(point: Pt, d: string): boolean {
  let inside = false;
  for (const run of samplePath(d, 24) ?? []) {
    for (let i = 0, j = run.length - 1; i < run.length; j = i, i += 1) {
      const [xi, yi] = run[i]!;
      const [xj, yj] = run[j]!;
      if (
        yi > point[1] !== yj > point[1] &&
        point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi
      ) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** How far a point is from the segment a to b. */
function toSegment(point: Pt, a: Pt, b: Pt): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(
    0,
    Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dy * t));
}

// A long top's left cuff edge (the viewer's right), and the same edge mirrored.
const CUFF_LEFT: [Pt, Pt] = [
  [402, 440],
  [442, 428],
];
const CUFF_RIGHT: [Pt, Pt] = [
  [2 * CX - 402, 440],
  [2 * CX - 442, 428],
];

describe("stitched spots: which drawing and which view", () => {
  it("reads beanie names as the beanie and keeps caps on the hat", () => {
    for (const name of ["beanie", "Beanie", "Cuffed Beanie", "Embroidered Beanie"]) {
      expect(resolveShape(name), name).toBe("beanie");
    }
    for (const name of ["hat", "Hat", "Dad Hat", "cap", "Embroidered Dad Hat"]) {
      expect(resolveShape(name), name).toBe("hat");
    }
    expect(resolveShape("snapback")).toBe("snapback");
    expect(resolveShape("Snapback")).toBe("snapback");
    expect(resolveShape("trucker")).toBe("trucker");
    expect(resolveShape("Retro Trucker")).toBe("trucker");
    expect(resolveShape("bucket")).toBe("bucket");
    expect(resolveShape("Bucket Hat")).toBe("bucket");
  });

  it("draws a flat-visor snapback, a mesh trucker and a bucket, each unlike the dad hat", () => {
    const dad = drawGarment("hat", "front").sil;
    const snap = drawGarment("snapback", "front");
    const trucker = drawGarment("trucker", "front");
    const bucket = drawGarment("bucket", "front");
    expect(snap.sil).not.toBe(dad);
    expect(trucker.sil).not.toBe(snap.sil);
    expect(bucket.sil).not.toBe(dad);
    expect(new Set([snap.sil, trucker.sil, bucket.sil, dad]).size).toBe(4);
    // The snapback's flat visor is a straight lip; the trucker's mesh shows on the back.
    expect(drawGarment("trucker", "back").under.some((part) => part.kind === "rib")).toBe(true);
    expect(resolveView("snapback", "embroidery_back")).toBe("back");
    expect(resolveView("snapback", "embroidery_left")).toBe("front");
    expect(resolveView("snapback", "embroidery_right")).toBe("front");
    expect(resolveView("bucket", "sleeve_left")).toBe("front");
    const left = draw("snapback", "embroidery_left").window;
    const right = draw("snapback", "embroidery_right").window;
    expect(centre(left)[0]).toBeLessThan(CX);
    expect(centre(right)[0]).toBeGreaterThan(CX);
    expect(draw("snapback", "embroidery_front_large").label).toBe("FRONT, LARGE");
    expect(draw("trucker", "embroidery_front_large").label).toBe("FRONT, LARGE");
    expect(areaSeams({ shape: "snapback", placement: "embroidery_front" })).toEqual([]);
    expect(areaSeams({ shape: "trucker", placement: "embroidery_front" })).toEqual([]);
    expect(areaSeams({ shape: "bucket", placement: "embroidery_front" })).toEqual([]);
  });

  it("turns a top to its sleeve for a wrist and keeps the left chest on the front", () => {
    expect(resolveView("hoodie", "embroidery_wrist_right")).toBe("sleeve_right");
    expect(resolveView("crew", "embroidery_wrist_left")).toBe("sleeve_left");
    expect(resolveView("tee", "embroidery_chest_left")).toBe("front");
    expect(resolveView("hoodie", "embroidery_chest_left")).toBe("front");
    expect(resolveView("crew", "embroidery_back")).toBe("back");
  });

  it("has no sleeves on a beanie", () => {
    expect(resolveView("beanie", "embroidery_front")).toBe("front");
    expect(resolveView("beanie", "sleeve_left")).toBe("front");
    expect(resolveView("beanie", "embroidery_wrist_left")).toBe("front");
  });
});

describe("the left chest window", () => {
  it("sits on the wearer's left chest, a third of the front print wide, high and square", () => {
    for (const shape of TOPS) {
      const front = draw(shape, "front").window;
      const chest = draw(shape, "embroidery_chest_left");
      const [x] = centre(chest.window);
      expect(x - CX, shape).toBeGreaterThanOrEqual(15);
      expect(x - CX, shape).toBeLessThanOrEqual(70);
      expect(Math.abs(chest.window.w - front.w / 3) / (front.w / 3), shape).toBeLessThanOrEqual(
        0.1,
      );
      expect(chest.window.y - front.y, shape).toBeGreaterThanOrEqual(0);
      expect(chest.window.y - front.y, shape).toBeLessThanOrEqual(30);
      expect(chest.window.w).toBe(chest.window.h);
      expect(chest.window.rot).toBe(0);
      expect(chest.camera?.zoom ?? 0, shape).toBeGreaterThanOrEqual(4);
      expect(chest.label).toBe("LEFT CHEST");
      for (const corner of corners(chest.window))
        expect(insideOutline(corner, chest.sil), shape).toBe(true);
    }
  });

  it("keeps the hoodie cord off the logo", () => {
    const chest = draw("hoodie", "embroidery_chest_left");
    const cords = chest.over.filter((part) => part.kind === "band" && part.tone === "cord");
    expect(cords).toHaveLength(1);
    const { x, y, w, h } = chest.window;
    // The cord is 3.4 wide; give it its half width and a little more.
    for (const run of samplePath(cords[0]?.d ?? "", 40) ?? []) {
      for (const [px, py] of run) {
        const clear = px < x - 3 || px > x + w + 3 || py < y - 3 || py > y + h + 3;
        expect(clear, `${px},${py}`).toBe(true);
      }
    }
  });
});

describe("the wrist windows", () => {
  it("sit just above the cuff, in the area's 2 by 3 shape, turned with the sleeve", () => {
    for (const shape of WRISTED) {
      for (const [placement, view, cuff, label] of [
        ["embroidery_wrist_left", "sleeve_left", CUFF_LEFT, "LEFT WRIST"],
        ["embroidery_wrist_right", "sleeve_right", CUFF_RIGHT, "RIGHT WRIST"],
      ] as const) {
        const wrist = draw(shape, placement);
        const sleeve = draw(shape, view);
        const middle: Pt = [(cuff[0][0] + cuff[1][0]) / 2, (cuff[0][1] + cuff[1][1]) / 2];
        const at = centre(wrist.window);
        expect(toSegment(at, cuff[0], cuff[1]), `${shape} ${placement}`).toBeLessThanOrEqual(60);
        expect(
          Math.hypot(at[0] - middle[0], at[1] - middle[1]),
          `${shape} ${placement}`,
        ).toBeLessThanOrEqual(45);
        expect(wrist.window.w / wrist.window.h).toBeCloseTo(2 / 3, 5);
        expect(wrist.window.rot).toBe(sleeve.window.rot);
        expect(wrist.camera?.zoom ?? 0).toBeGreaterThanOrEqual(5);
        expect(wrist.label).toBe(label);
        for (const corner of corners(wrist.window)) {
          expect(insideOutline(corner, wrist.sil), `${shape} ${placement}`).toBe(true);
        }
      }
    }
  });

  it("mirrors the right wrist from the left", () => {
    for (const shape of WRISTED) {
      const left = draw(shape, "embroidery_wrist_left").window;
      const right = draw(shape, "embroidery_wrist_right").window;
      expect(centre(right)[0]).toBeCloseTo(2 * CX - centre(left)[0], 5);
      expect(centre(right)[1]).toBeCloseTo(centre(left)[1], 5);
      expect(right.rot).toBe(-left.rot);
    }
  });
});

describe("wrist and chest names on pieces that never offer them", () => {
  it("still reads a wrist in capitals as a wrist", () => {
    expect(draw("hoodie", "Embroidery_Wrist_Left").label).toBe("LEFT WRIST");
  });

  it("falls back to that top's own sleeve or front window, never off the cloth", () => {
    expect(draw("tee", "embroidery_wrist_left").label).toBe("LEFT SLEEVE");
    expect(draw("longsleeve", "embroidery_wrist_right").label).toBe("RIGHT WRIST");
    expect(draw("trackjacket", "embroidery_wrist_left").window.w).toBe(
      draw("trackjacket", "sleeve_left").window.w,
    );
    expect(draw("trackjacket", "embroidery_chest_left").label).toBe("FRONT");
  });
});

describe("the beanie", () => {
  it("puts its front window on the cuff, centred, in the area's 5 by 1.75 shape", () => {
    const front = draw("beanie", "embroidery_front");
    expect(front.label).toBe("FRONT");
    expect(centre(front.window)[0]).toBe(CX);
    expect(front.window.w / front.window.h).toBeCloseTo(5 / 1.75, 5);
    expect(front.window.rot).toBe(0);
    const points = (samplePath(front.sil) ?? []).flat();
    const box = {
      left: Math.min(...points.map((p) => p[0])),
      right: Math.max(...points.map((p) => p[0])),
      top: Math.min(...points.map((p) => p[1])),
      bottom: Math.max(...points.map((p) => p[1])),
    };
    for (const corner of corners(front.window)) {
      expect(corner[0]).toBeGreaterThan(box.left);
      expect(corner[0]).toBeLessThan(box.right);
      expect(corner[1]).toBeGreaterThan(box.top);
      expect(corner[1]).toBeLessThan(box.bottom);
      expect(insideOutline(corner, front.sil)).toBe(true);
    }
    // On the cuff: the lower part of the beanie.
    expect(front.window.y).toBeGreaterThan(box.top + (box.bottom - box.top) / 2);
  });

  it("draws a different back, with its seam, and the same knit and cuff", () => {
    const front = draw("beanie", "embroidery_front");
    const back = draw("beanie", "back");
    expect(back.label).toBe("BACK");
    expect(back.sil).toBe(front.sil);
    expect(back.under.length).toBeGreaterThan(front.under.length);
  });

  it("uses only the parts and tones the hat and the tops already paint", () => {
    const tones = new Set(["base", "rib", "inner", "metal"]);
    for (const view of ["front", "back"] as const) {
      for (const part of [
        ...drawGarment("beanie", view).under,
        ...drawGarment("beanie", view).over,
      ]) {
        expect(["fill", "band", "rib", "seam", "stitch", "drop"]).toContain(part.kind);
        if ("tone" in part) expect(tones.has(part.tone)).toBe(true);
      }
    }
  });
});

describe("every new window on screen", () => {
  const spots: [string, GarmentShape, string, { widthIn: number; heightIn: number }][] = [
    ...TOPS.map(
      (shape) =>
        ["chest", shape, "embroidery_chest_left", CHEST] as [
          string,
          GarmentShape,
          string,
          typeof CHEST,
        ],
    ),
    ...WRISTED.flatMap((shape) =>
      ["embroidery_wrist_left", "embroidery_wrist_right"].map(
        (placement) =>
          ["wrist", shape, placement, WRIST] as [string, GarmentShape, string, typeof WRIST],
      ),
    ),
    ["beanie", "beanie", "embroidery_front", BEANIE_FRONT],
  ];

  it("is at least a quarter of the picture wide, upright and inside the picture", () => {
    for (const [, shape, placement, printArea] of spots) {
      const { box } = garmentStage({ shape, colorHex: "#141414", placement, printArea });
      const key = `${shape} ${placement}`;
      expect(box.w, key).toBeGreaterThanOrEqual(0.25);
      expect(Math.abs(box.rot), key).toBeLessThan(1);
      expect(box.cx - box.w / 2, key).toBeGreaterThan(0);
      expect(box.cx + box.w / 2, key).toBeLessThan(1);
      expect(box.cy - box.h / 2, key).toBeGreaterThan(0);
      expect(box.cy + box.h / 2, key).toBeLessThan(1);
    }
  });

  it("crosses no seam: the beanie's cuff, the chest and the wrists are clear cloth", () => {
    for (const [, shape, placement, printArea] of spots) {
      expect(areaSeams({ shape, placement, printArea }), `${shape} ${placement}`).toEqual([]);
    }
  });

  it("leaves every window that was already there where it was", () => {
    // Read from shapes.ts before the stitched spots were added.
    const before: Record<string, [x: number, y: number, w: number, h: number, rot: number]> = {
      "tee front": [177, 204, 126, 168, 0],
      "tee back": [177, 188, 126, 168, 0],
      "tee sleeve_left": [375.5, 215.5, 37, 37, -50],
      "tee label_inside": [226.7, 161.9992, 26.6, 10.0016, 0],
      "tee label_outside": [224, 172, 32, 32, 0],
      "longsleeve front": [183.5, 206, 113, 150, 0],
      "longsleeve sleeve_right": [72.5, 281.5, 33, 33, 17],
      "crew front": [183.5, 208, 113, 132, 0],
      "crew sleeve_left": [374.5, 281.5, 33, 33, -17],
      "crew label_outside": [224, 172, 32, 32, 0],
      "hoodie front": [183.5, 220, 113, 113, 0],
      "hoodie back": [183.5, 196, 113, 150, 0],
      "hoodie sleeve_right": [72.5, 281.5, 33, 33, 17],
      "hoodie label_inside": [226.7, 168.9992, 26.6, 10.0016, 0],
      "trackjacket front": [264, 204, 50, 50, 0],
      "trackjacket back": [183.5, 188, 113, 150, 0],
      "hat front": [182, 254, 116, 58, 0],
      "hat back": [198, 246, 84, 42, 0],
    };
    for (const [key, [x, y, w, h, rot]] of Object.entries(before)) {
      const [shape, placement] = key.split(" ") as [GarmentShape, string];
      const window = draw(shape, placement).window;
      expect(window.x, key).toBeCloseTo(x, 3);
      expect(window.y, key).toBeCloseTo(y, 3);
      expect(window.w, key).toBeCloseTo(w, 3);
      expect(window.h, key).toBeCloseTo(h, 3);
      expect(window.rot, key).toBe(rot);
    }
  });
});
