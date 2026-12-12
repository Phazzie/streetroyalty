import { describe, expect, it } from "vitest";
import { areaSeams } from "./seams.ts";
import { drawGarment, resolveView, type GarmentShape } from "./shapes.ts";

const TOPS: GarmentShape[] = ["tee", "crew", "longsleeve", "hoodie"];

const draw = (shape: GarmentShape, placement: string) => drawGarment(shape, resolveView(shape, placement), placement);
const centre = (window: { x: number; y: number; w: number; h: number }) => [window.x + window.w / 2, window.y + window.h / 2] as const;

describe("the neck label spots", () => {
  it("draws the outside label on the back and the inside label on the front", () => {
    expect(resolveView("tee", "label_outside")).toBe("back");
    expect(resolveView("hoodie", "label_outside")).toBe("back");
    expect(resolveView("hoodie", "label_inside")).toBe("front");
    expect(resolveView("crew", "label_inside")).toBe("front");
  });

  it("puts the inside label over the drawn neck label, small, zoomed in and captioned", () => {
    for (const shape of TOPS) {
      const drawing = draw(shape, "label_inside");
      const [x, y] = centre(drawing.window);
      expect(Math.hypot(x - 240, y - 167), shape).toBeLessThan(20);
      expect(drawing.window.w, shape).toBeLessThan(60);
      expect(drawing.window.rot).toBe(0);
      // Drawn in the label strip's own shape, 2.5 by 0.94 inches.
      expect(drawing.window.w / drawing.window.h).toBeCloseTo(2.5 / 0.94, 1);
      expect(drawing.camera?.zoom ?? 0, shape).toBeGreaterThanOrEqual(1.8);
      expect(drawing.label).toBe("INSIDE LABEL");
    }
  });

  it("puts the outside label just under the back collar, square, zoomed in and captioned", () => {
    for (const shape of TOPS) {
      const drawing = draw(shape, "label_outside");
      const back = draw(shape, "back");
      expect(centre(drawing.window)[0]).toBe(240);
      expect(centre(drawing.window)[1], shape).toBeLessThan(centre(back.window)[1]);
      expect(drawing.window.w).toBe(drawing.window.h);
      expect(drawing.window.w, shape).toBeLessThan(60);
      expect(drawing.camera?.zoom ?? 0, shape).toBeGreaterThanOrEqual(1.8);
      expect(drawing.label).toBe("OUTSIDE LABEL");
    }
  });

  it("finds no seam in either label: Printful prints each one flat", () => {
    for (const shape of TOPS) {
      expect(areaSeams({ shape, placement: "label_inside", printArea: { widthIn: 2.5, heightIn: 0.94 } })).toEqual([]);
      expect(areaSeams({ shape, placement: "label_outside", printArea: { widthIn: 3, heightIn: 3 } })).toEqual([]);
    }
  });

  it("leaves the front, back and sleeve windows where they were", () => {
    // Read from shapes.ts before the label spots were added.
    const before: Record<string, [x: number, y: number, w: number, h: number, rot: number]> = {
      "tee front": [177, 204, 126, 168, 0],
      "tee back": [177, 188, 126, 168, 0],
      "tee sleeve_left": [375.5, 215.5, 37, 37, -50],
      "tee sleeve_right": [67.5, 215.5, 37, 37, 50],
      "crew front": [183.5, 208, 113, 132, 0],
      "crew back": [183.5, 188, 113, 150, 0],
      "crew sleeve_left": [374.5, 281.5, 33, 33, -17],
      "crew sleeve_right": [72.5, 281.5, 33, 33, 17],
      "longsleeve front": [183.5, 206, 113, 150, 0],
      "longsleeve back": [183.5, 188, 113, 150, 0],
      "longsleeve sleeve_left": [374.5, 281.5, 33, 33, -17],
      "longsleeve sleeve_right": [72.5, 281.5, 33, 33, 17],
      "hoodie front": [183.5, 220, 113, 113, 0],
      "hoodie back": [183.5, 196, 113, 150, 0],
      "hoodie sleeve_left": [374.5, 281.5, 33, 33, -17],
      "hoodie sleeve_right": [72.5, 281.5, 33, 33, 17],
    };
    for (const [key, [x, y, w, h, rot]] of Object.entries(before)) {
      const [shape, placement] = key.split(" ") as [GarmentShape, string];
      expect(draw(shape, placement).window, key).toEqual({ x, y, w, h, rot });
    }
  });
});
