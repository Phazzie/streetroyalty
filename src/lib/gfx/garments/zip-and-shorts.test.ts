import { describe, expect, it } from "vitest";
import type { DesignLayer, PrintArea } from "../../pod/types.ts";
import { designIssues } from "../../studio/design-check.ts";
import { garmentMockupMarkup, garmentStage, GARMENT_SHAPES } from "./index.ts";
import { areaSeams, samplePath } from "./seams.ts";
import { fitWindow } from "./window.ts";
import {
  CX,
  drawGarment,
  resolveShape,
  resolveView,
  type GarmentShape,
  type Part,
  type PrintWindow,
} from "./shapes.ts";

// 7.14a-1: the full-zip hoodie drawn with its zip, the fleece shorts, the hoodie with no
// cords (Printful's 892 has a double-layer hood and no drawcord), and print windows drawn at
// their real size when the real area is smaller than the drawn one.

type Pt = readonly [number, number];

const draw = (shape: GarmentShape, placement: string) =>
  drawGarment(shape, resolveView(shape, placement), placement);
const centre = (window: PrintWindow): Pt => [window.x + window.w / 2, window.y + window.h / 2];
const cornersOf = (w: PrintWindow): Pt[] => [
  [w.x, w.y],
  [w.x + w.w, w.y],
  [w.x + w.w, w.y + w.h],
  [w.x, w.y + w.h],
];

/** Even-odd test against every closed run of an outline. */
function insideOutline(point: Pt, d: string): boolean {
  let inside = false;
  for (const run of samplePath(d, 24) ?? []) {
    for (let i = 0, j = run.length - 1; i < run.length; j = i, i += 1) {
      const [xi, yi] = run[i]!;
      const [xj, yj] = run[j]!;
      if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
  }
  return inside;
}

/** Every point of a part's path. */
const pointsOf = (part: Part): [number, number][] => (samplePath(part.d, 12) ?? []).flat();
const box = (points: [number, number][]) => ({
  left: Math.min(...points.map((p) => p[0])),
  right: Math.max(...points.map((p) => p[0])),
  top: Math.min(...points.map((p) => p[1])),
  bottom: Math.max(...points.map((p) => p[1])),
});

/** The zip: the band that hangs over the print down the centre line. */
const zipOf = (shape: GarmentShape) =>
  drawGarment(shape, "front").over.filter((part) => part.kind === "band" && part.tone === "inner");

const stage = (shape: string, placement: string, printArea?: { widthIn: number; heightIn: number }) =>
  garmentStage({ shape, colorHex: "#141414", placement, printArea }).box;

describe("which drawing a name gets", () => {
  it("reads the zip hoodie and the shorts by their own names only", () => {
    expect(resolveShape("Zip Hoodie")).toBe("ziphoodie");
    expect(resolveShape("ziphoodie")).toBe("ziphoodie");
    expect(resolveShape("Shorts")).toBe("shorts");
    expect(resolveShape("shorts")).toBe("shorts");
    expect(resolveShape("hoodie-nocords")).toBe("hoodienocords");
    expect(resolveShape("hoodienocords")).toBe("hoodienocords");
  });

  it("leaves every other name where it was", () => {
    expect(resolveShape("Hoodie")).toBe("hoodie");
    expect(resolveShape("hoodie")).toBe("hoodie");
    expect(resolveShape("Joggers")).toBe("jogger");
    expect(resolveShape("Sweatpants")).toBe("jogger");
    // A synced zip hoodie or pair of shorts still draws by its group, not its full name.
    expect(resolveShape("Unisex Premium Full Zip Hoodie")).toBe("hoodie");
    expect(resolveShape("Track Jacket")).toBe("trackjacket");
    expect(resolveShape("Men's Fleece Shorts")).toBe("tee");
  });

  it("lists the two new drawings; the cordless hoodie is the hoodie with its cords left off", () => {
    expect(GARMENT_SHAPES).toContain("ziphoodie");
    expect(GARMENT_SHAPES).toContain("shorts");
    expect(GARMENT_SHAPES).not.toContain("hoodienocords");
  });

  it("gives the shorts no sleeves and turns them over for a back leg", () => {
    expect(resolveView("shorts", "sleeve_left")).toBe("front");
    expect(resolveView("shorts", "leg_front_left")).toBe("front");
    expect(resolveView("shorts", "leg_back_right")).toBe("back");
    expect(resolveView("shorts", "embroidery_corner_left")).toBe("front");
    expect(resolveView("ziphoodie", "sleeve_right")).toBe("sleeve_right");
    expect(resolveView("ziphoodie", "label_outside")).toBe("back");
    expect(resolveView("hoodienocords", "embroidery_wrist_left")).toBe("sleeve_left");
  });
});

describe("the full-zip hoodie", () => {
  it("has the hoodie's outline, open hood, cuffs and rib hem", () => {
    const hoodie = drawGarment("hoodie", "front");
    const zip = drawGarment("ziphoodie", "front");
    expect(zip.sil).toBe(hoodie.sil);
    const ribs = (parts: Part[]) => parts.filter((part) => part.kind === "rib").map((part) => part.d);
    for (const rib of ribs(hoodie.under)) expect(ribs(zip.under)).toContain(rib);
    // The cords hang from the hood as the hoodie's do.
    const cords = (parts: Part[]) => parts.filter((part) => part.kind === "band" && part.tone === "cord");
    expect(cords(zip.over)).toEqual(cords(hoodie.over));
  });

  it("runs a zip down the whole front, over the print, with its pull at the top", () => {
    const zip = zipOf("ziphoodie");
    expect(zip).toHaveLength(1);
    const span = box(pointsOf(zip[0]!));
    expect(span.left).toBe(CX);
    expect(span.right).toBe(CX);
    // From the bottom of the hood opening to the hem.
    expect(span.top).toBeGreaterThanOrEqual(196);
    expect(span.top).toBeLessThanOrEqual(212);
    expect(span.bottom).toBeGreaterThanOrEqual(440);
    const over = drawGarment("ziphoodie", "front").over;
    expect(over.some((part) => part.kind === "fill" && part.tone === "metal")).toBe(true);
    expect(over.filter((part) => part.kind === "stitch")).toHaveLength(2);
    // The pullover has no zip.
    expect(zipOf("hoodie")).toEqual([]);
  });

  it("splits the kangaroo pocket into two halves, one each side of the zip", () => {
    const pockets = drawGarment("ziphoodie", "front").under.filter(
      (part) => part.kind === "fill" && part.tone === "base",
    );
    expect(pockets).toHaveLength(2);
    const sides = pockets.map((part) => box(pointsOf(part)));
    const [left, right] = sides.sort((a, b) => a.left - b.left);
    expect(left!.right).toBeLessThan(CX - 4);
    expect(right!.left).toBeGreaterThan(CX + 4);
    // Below the front print.
    const front = draw("ziphoodie", "front").window;
    for (const side of sides) expect(side.top).toBeGreaterThan(front.y + front.h);
  });

  it("centres the front print like the hoodie's, Printful's 13 by 13, with the zip through it", () => {
    const hoodie = draw("hoodie", "front").window;
    const front = draw("ziphoodie", "front").window;
    expect(centre(front)[0]).toBe(CX);
    expect(front.y).toBe(hoodie.y);
    expect(front.w).toBe(front.h);
    // Drawn at the hoodie's scale: 13 inches where the hoodie's 12 are 113 units.
    expect(front.w).toBeCloseTo((113 * 13) / 12, 5);
    const seams = areaSeams({ shape: "Zip Hoodie", placement: "front", printArea: { widthIn: 13, heightIn: 13 } });
    expect(seams.some((seam) => seam.kind === "over")).toBe(true);
    for (const seam of seams.filter((s) => s.kind === "over")) {
      for (const [x] of seam.points) expect(x).toBeCloseTo(0.5, 2);
    }
    // No pocket seam inside the 13 by 13 area.
    expect(seams.filter((seam) => seam.kind === "seam")).toEqual([]);
  });

  it("offers the left chest, on the wearer's left, wholly clear of the zip and the cord", () => {
    const chest = draw("ziphoodie", "embroidery_chest_left");
    expect(chest.label).toBe("LEFT CHEST");
    expect(chest.window.w).toBe(chest.window.h);
    expect(chest.camera?.zoom ?? 0).toBeGreaterThanOrEqual(4);
    // The zip's band and its stitch lines reach 6 units either side of the centre line.
    expect(chest.window.x).toBeGreaterThan(CX + 6 + 3);
    // A 4 inch logo at the hoodie's scale.
    expect(chest.window.w).toBeCloseTo(113 / 3, 1);
    for (const corner of cornersOf(chest.window)) expect(insideOutline(corner, chest.sil)).toBe(true);
    const cord = chest.over.find((part) => part.kind === "band" && part.tone === "cord");
    const { x, y, w, h } = chest.window;
    for (const [px, py] of pointsOf(cord!)) {
      expect(px < x - 3 || px > x + w + 3 || py < y - 3 || py > y + h + 3, `${px},${py}`).toBe(true);
    }
    expect(areaSeams({ shape: "Zip Hoodie", placement: "embroidery_chest_left", printArea: { widthIn: 4, heightIn: 4 } })).toEqual([]);
    expect(stage("ziphoodie", "embroidery_chest_left", { widthIn: 4, heightIn: 4 }).w).toBeGreaterThanOrEqual(0.25);
  });

  it("keeps the hoodie's back, sleeves and outside label, with a three-panel hood behind", () => {
    for (const placement of ["back", "sleeve_left", "sleeve_right", "label_outside"]) {
      const hoodie = draw("hoodie", placement);
      const zip = draw("ziphoodie", placement);
      expect(zip.window, placement).toEqual(hoodie.window);
      expect(zip.camera, placement).toEqual(hoodie.camera);
      expect(zip.label, placement).toBe(hoodie.label);
    }
    // The pullover's hood has one centre seam; Lane Seven's three-panel hood has two.
    const hoodSeams = (shape: GarmentShape) =>
      drawGarment(shape, "back").under.filter((part) => {
        if (part.kind !== "seam") return false;
        const span = box(pointsOf(part));
        return span.top < 90 && span.bottom <= 176;
      });
    expect(hoodSeams("hoodie")).toHaveLength(1);
    const three = hoodSeams("ziphoodie");
    expect(three.length).toBe(1);
    const runs = samplePath(three[0]!.d) ?? [];
    expect(runs).toHaveLength(2);
    const xs = runs.map((run) => run[0]![0]).sort((a, b) => a - b);
    expect(xs[0]).toBeLessThan(CX);
    expect(xs[1]).toBeGreaterThan(CX);
    expect(xs[0]! + xs[1]!).toBeCloseTo(2 * CX, 5);
  });
});

describe("the design check on the full-zip hoodie", () => {
  const FRONT: PrintArea = { placement: "front", widthIn: 13, heightIn: 13, dpi: 150 };
  const CHEST: PrintArea = { placement: "embroidery_chest_left", widthIn: 4, heightIn: 4, dpi: 150 };
  const word = (patch: Partial<Extract<DesignLayer, { type: "text" }>> = {}): DesignLayer => ({
    id: "w1",
    type: "text",
    text: "NIGHT SHIFT",
    font: "Anton",
    color: "#ffffff",
    x: 0.5,
    y: 0.35,
    scale: 1,
    rotation: 0,
    ...patch,
  });
  const check = (area: PrintArea, layers: DesignLayer[]) =>
    designIssues({
      spots: [
        {
          placement: area.placement,
          title: "Front",
          layers,
          area,
          seams: areaSeams({ shape: "ziphoodie", placement: area.placement, printArea: area }),
        },
      ],
      garmentHex: "#080808",
      images: [],
      shape: "ziphoodie",
    });

  it("fails a centred word on the front and offers to move it clear of the zip", () => {
    const found = check(FRONT, [word()]).find((issue) => issue.kind === "seam");
    expect(found).toMatchObject({ level: "fail", title: "Art runs over the zip" });
    expect(found?.fix?.label).toBe("Move it clear of the zip");
  });

  it("passes a word on the left chest", () => {
    expect(check(CHEST, [word({ text: "NS", y: 0.5 })]).filter((issue) => issue.kind === "seam")).toEqual([]);
  });
});

describe("the fleece shorts", () => {
  const front = drawGarment("shorts", "front");
  const back = drawGarment("shorts", "back");
  const outline = box((samplePath(front.sil) ?? []).flat());

  it("end above the knee: wider than a jogger and far shorter", () => {
    const jogger = box((samplePath(drawGarment("jogger", "front").sil) ?? []).flat());
    expect(outline.bottom - outline.top).toBeLessThan((jogger.bottom - jogger.top) * 0.7);
    expect(outline.right - outline.left).toBeGreaterThan(jogger.right - jogger.left);
    expect(back.sil).toBe(front.sil);
  });

  it("has a waistband with a drawcord, side hand pockets, a fly and a stitched hem", () => {
    const ribs = front.under.filter((part) => part.kind === "rib");
    // The waistband: a rib right across the top.
    const band = ribs.map((part) => box(pointsOf(part))).find((span) => span.top < outline.top + 30);
    expect(band).toBeDefined();
    expect(band!.right - band!.left).toBeGreaterThan(150);
    expect(front.over.filter((part) => part.kind === "band" && part.tone === "cord")).toHaveLength(1);
    expect(front.under.filter((part) => part.kind === "fill" && part.tone === "metal")).toHaveLength(2);
    // A hem is sewn flat, not ribbed: no rib near the bottom.
    for (const rib of ribs) expect(box(pointsOf(rib)).bottom).toBeLessThan(outline.bottom - 60);
    const lowStitches = front.under.filter(
      (part) => part.kind === "stitch" && box(pointsOf(part)).top > outline.bottom - 40,
    );
    expect(lowStitches.length).toBeGreaterThanOrEqual(2);
    // The pocket openings: one seam each side, coming in from the outside of the hip.
    const slash = front.under.filter(
      (part) => {
        if (part.kind !== "seam") return false;
        const span = box(pointsOf(part));
        return span.left < CX - 40 && span.right > CX + 40 && span.top < outline.top + 50 && span.bottom > span.top + 30;
      },
    );
    expect(slash.length).toBeGreaterThanOrEqual(1);
  });

  it("puts a back pocket on the back and no cord there", () => {
    const patches = back.under.filter((part) => part.kind === "fill" && part.tone === "base");
    expect(patches).toHaveLength(1);
    expect(back.over.filter((part) => part.kind === "band" && part.tone === "cord")).toEqual([]);
    expect(front.under.filter((part) => part.kind === "fill" && part.tone === "base")).toEqual([]);
  });

  it("puts the four leg windows on the upper legs, the wearer's left on the viewer's right from the front", () => {
    const fl = draw("shorts", "leg_front_left").window;
    const fr = draw("shorts", "leg_front_right").window;
    const bl = draw("shorts", "leg_back_left").window;
    const br = draw("shorts", "leg_back_right").window;
    expect(centre(fl)[0]).toBeGreaterThan(CX);
    expect(centre(fr)[0]).toBeLessThan(CX);
    // From the back the wearer's left leg is on the viewer's left.
    expect(centre(bl)[0]).toBeLessThan(CX);
    expect(centre(br)[0]).toBeGreaterThan(CX);
    expect(centre(fr)[0]).toBeCloseTo(2 * CX - centre(fl)[0], 5);
    expect(centre(br)[0]).toBeCloseTo(2 * CX - centre(bl)[0], 5);
    for (const [name, window] of Object.entries({ fl, fr, bl, br })) {
      // Drawn in the area's own 7 by 8 shape, so fitting the real one changes nothing.
      expect(window.w / window.h, name).toBeCloseTo(7 / 8, 5);
      expect(window.rot).toBe(0);
      for (const corner of cornersOf(window)) expect(insideOutline(corner, front.sil), name).toBe(true);
      // The upper leg: its middle is in the top half of the shorts.
      expect(centre(window)[1], name).toBeLessThan((outline.top + outline.bottom) / 2 + 10);
    }
    expect(draw("shorts", "leg_front_left").label).toBe("FRONT");
    expect(draw("shorts", "leg_back_left").label).toBe("BACK");
  });

  it("keeps the leg windows clear of the pockets, the fly and the back pocket", () => {
    for (const placement of ["leg_front_left", "leg_front_right", "leg_back_left", "leg_back_right"]) {
      expect(areaSeams({ shape: "shorts", placement, printArea: { widthIn: 7, heightIn: 8 } }), placement).toEqual([]);
    }
  });

  it("puts each stitched corner low on the front of its leg, near the hem, close up", () => {
    const left = draw("shorts", "embroidery_corner_left");
    const right = draw("shorts", "embroidery_corner_right");
    expect(left.label).toBe("LEFT CORNER");
    expect(right.label).toBe("RIGHT CORNER");
    const [lx, ly] = centre(left.window);
    // The wearer's left, on the viewer's right; Printful's template has it about 65% across.
    expect(lx).toBeGreaterThan(CX + 20);
    expect(centre(right.window)[0]).toBeCloseTo(2 * CX - lx, 5);
    expect(centre(right.window)[1]).toBeCloseTo(ly, 5);
    // Low on the leg: more than two thirds of the way down.
    expect((ly - outline.top) / (outline.bottom - outline.top)).toBeGreaterThan(0.66);
    for (const drawing of [left, right]) {
      expect(drawing.window.w).toBe(drawing.window.h);
      expect(drawing.camera?.zoom ?? 0).toBeGreaterThanOrEqual(4);
      for (const corner of cornersOf(drawing.window)) expect(insideOutline(corner, drawing.sil)).toBe(true);
    }
    for (const placement of ["embroidery_corner_left", "embroidery_corner_right"]) {
      const area = { widthIn: 4, heightIn: 4 };
      const shown = stage("shorts", placement, area);
      expect(shown.w, placement).toBeGreaterThanOrEqual(0.25);
      expect(shown.cx - shown.w / 2).toBeGreaterThan(0);
      expect(shown.cx + shown.w / 2).toBeLessThan(1);
      expect(shown.cy - shown.h / 2).toBeGreaterThan(0);
      expect(shown.cy + shown.h / 2).toBeLessThan(1);
      expect(areaSeams({ shape: "shorts", placement, printArea: area }), placement).toEqual([]);
    }
  });

  it("draws as well-formed pictures with a caption", () => {
    const svg = garmentMockupMarkup({ shape: "shorts", colorHex: "#b9b9b9", placement: "leg_back_left", layers: [] });
    expect(svg).toContain("PREVIEW / BACK");
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });
});

describe("the hoodie with no cords", () => {
  it("is the hoodie with its cords and eyelets left off, and nothing else changed", () => {
    for (const placement of ["front", "back", "sleeve_left", "label_outside", "label_inside", "embroidery_chest_left", "embroidery_wrist_right"]) {
      const hoodie = draw("hoodie", placement);
      const plain = draw("hoodienocords", placement);
      expect(plain.sil, placement).toBe(hoodie.sil);
      expect(plain.window, placement).toEqual(hoodie.window);
      expect(plain.camera, placement).toEqual(hoodie.camera);
      expect(plain.label, placement).toBe(hoodie.label);
      expect(plain.over.filter((part) => part.kind === "band" && part.tone === "cord"), placement).toEqual([]);
      expect(plain.under.filter((part) => part.kind === "fill" && part.tone === "metal"), placement).toEqual([]);
      // The eyelets are the only round parts.
      const keep = (parts: Part[]) => parts.filter((part) => !/a/.test(part.d));
      expect(keep(plain.under), placement).toEqual(keep(hoodie.under));
    }
    expect(drawGarment("hoodienocords", "back")).toEqual(drawGarment("hoodie", "back"));
    expect(drawGarment("hoodienocords", "front").over).toEqual([]);
  });

  it("draws a different front picture from the corded hoodie", () => {
    const front = (shape: string) => garmentMockupMarkup({ shape, colorHex: "#141414", placement: "front", layers: [] });
    expect(front("hoodie-nocords")).not.toBe(front("hoodie"));
  });
});

describe("print windows at their real size", () => {
  it("draws Printful's 2 by 2 outside label two thirds the size of the 3 by 3 one, under the collar", () => {
    for (const shape of ["hoodie", "tee", "crew", "ziphoodie", "hoodienocords"]) {
      const three = stage(shape, "label_outside", { widthIn: 3, heightIn: 3 });
      const two = stage(shape, "label_outside", { widthIn: 2, heightIn: 2 });
      expect(two.w / three.w, shape).toBeCloseTo(2 / 3, 5);
      expect(two.h / three.h, shape).toBeCloseTo(2 / 3, 5);
      expect(two.cx, shape).toBeCloseTo(three.cx, 5);
      // The top edge stays just under the collar.
      expect(two.cy - two.h / 2, shape).toBeCloseTo(three.cy - three.h / 2, 5);
    }
  });

  it("draws an 11 by 11 hoodie front eleven twelfths of the 12 by 12 one", () => {
    for (const shape of ["hoodie", "hoodienocords"]) {
      const twelve = stage(shape, "front", { widthIn: 12, heightIn: 12 });
      const eleven = stage(shape, "front", { widthIn: 11, heightIn: 11 });
      expect(eleven.w / twelve.w, shape).toBeCloseTo(11 / 12, 5);
      expect(eleven.cx).toBeCloseTo(twelve.cx, 5);
      expect(eleven.cy - eleven.h / 2).toBeCloseTo(twelve.cy - twelve.h / 2, 5);
    }
    const zip13 = stage("ziphoodie", "front", { widthIn: 13, heightIn: 13 });
    const zip12 = stage("ziphoodie", "front", { widthIn: 12, heightIn: 12 });
    expect(zip12.w / zip13.w).toBeCloseTo(12 / 13, 5);
  });

  it("never draws a window bigger than before, so the pieces already on sale draw as they did", () => {
    const same: [string, string, { widthIn: number; heightIn: number }][] = [
      ["hoodie", "front", { widthIn: 12, heightIn: 12 }],
      ["hoodie", "front", { widthIn: 14, heightIn: 14 }],
      ["hoodie", "front", { widthIn: 12, heightIn: 16 }],
      ["hoodie", "label_outside", { widthIn: 3, heightIn: 3 }],
      ["tee", "label_outside", { widthIn: 3, heightIn: 3 }],
      ["crew", "label_outside", { widthIn: 3, heightIn: 3 }],
      ["tee", "front", { widthIn: 12, heightIn: 16 }],
      // Only the hoodie fronts and the outside label are drawn to size; the rest keep
      // taking a real area's proportions at their drawn size, as before.
      ["tee", "front", { widthIn: 10, heightIn: 10 }],
      ["crew", "front", { widthIn: 12, heightIn: 16 }],
      ["jogger", "leg_front_left", { widthIn: 3.5, heightIn: 14.5 }],
      ["hat", "front", { widthIn: 4, heightIn: 2 }],
    ];
    for (const [name, placement, area] of same) {
      const shape = resolveShape(name);
      const drawing = drawGarment(shape, resolveView(shape, placement), placement);
      // fitWindow with no size of its own is exactly main's: proportions only.
      const before = fitWindow(drawing.window, area);
      const shown = stage(name, placement, area);
      const zoom = drawing.camera?.zoom ?? 1;
      expect(shown.w * 480, `${name} ${placement}`).toBeCloseTo(before.w * zoom, 3);
      expect(shown.h * 600, `${name} ${placement}`).toBeCloseTo(before.h * zoom, 3);
    }
  });
});
