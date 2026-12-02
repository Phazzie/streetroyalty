import { describe, expect, it } from "vitest";
import type { CatalogProduct, DesignLayer, PrintArea } from "@/lib/pod/types";
import {
  alignPatch,
  clamp,
  insertAfter,
  newId,
  newImageLayer,
  newTextLayer,
  nextTextInk,
  nudgePatch,
  patchLayers,
  restackLayers,
  twinOf,
} from "./layer-edits";
import { extraSpotCents, printedSpots } from "./print-spots";

const text = (id: string, extra: Partial<DesignLayer> = {}): DesignLayer =>
  ({
    id,
    type: "text",
    text: id.toUpperCase(),
    font: "Archivo Black",
    color: "#d6ff3c",
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    ...extra,
  }) as DesignLayer;

const area: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };

describe("layer edits", () => {
  it("changes one layer and takes keys set to undefined off it", () => {
    const layers = [text("a", { outline: { color: "#000", width: 2 } } as Partial<DesignLayer>), text("b")];
    const next = patchLayers(layers, "a", { x: 0.2, outline: undefined } as Partial<DesignLayer>);
    expect(next[0]).toMatchObject({ id: "a", x: 0.2 });
    expect("outline" in next[0]!).toBe(false);
    expect(next[1]).toBe(layers[1]);
  });

  it("gives new words an ink that stands apart from the first words on the piece", () => {
    expect(nextTextInk([])).toBe("#ff2d95");
    expect(nextTextInk([text("a", { color: "#ff2d95" })])).toBe("#d6ff3c");
    expect(newTextLayer("t", "#ff2d95", 0)).toMatchObject({ text: "NEW", y: 0.3, scale: 0.8 });
    expect(newTextLayer("t", "#ff2d95", 2).y).toBe(0.62);
    expect(newImageLayer("i", "data:x")).toEqual({ id: "i", type: "image", src: "data:x", x: 0.5, y: 0.45, scale: 1, rotation: 0 });
  });

  it("makes ids that carry their kind", () => {
    expect(newId("text")).toMatch(/^text-[a-z0-9]+$/);
    expect(newId("img")).not.toBe(newId("img"));
  });

  it("copies a layer just above itself, nudged so both show", () => {
    const layers = [text("a"), text("b", { x: 0.98 }), text("c")];
    const twin = twinOf(layers[1]!, "b2");
    expect(twin).toMatchObject({ id: "b2", x: 1, y: 0.55 });
    expect(insertAfter(layers, "b", twin).map((layer) => layer.id)).toEqual(["a", "b", "b2", "c"]);
  });

  it("restacks within the stack and leaves the ends alone", () => {
    const layers = [text("a"), text("b"), text("c")];
    expect(restackLayers(layers, "a", true).map((layer) => layer.id)).toEqual(["b", "a", "c"]);
    expect(restackLayers(layers, "c", false).map((layer) => layer.id)).toEqual(["a", "c", "b"]);
    expect(restackLayers(layers, "c", true)).toBe(layers);
    expect(restackLayers(layers, "a", false)).toBe(layers);
    expect(restackLayers(layers, "missing", true)).toBe(layers);
  });

  it("lines a layer up against the print area", () => {
    const layer = text("a", { x: 0.3, y: 0.7 });
    expect(alignPatch("centre", layer, area)).toEqual({ x: 0.5 });
    expect(alignPatch("middle", layer, area)).toEqual({ y: 0.5 });
    const left = alignPatch("left", layer, area).x!;
    const right = alignPatch("right", layer, area).x!;
    expect(left).toBeGreaterThan(0);
    expect(left + right).toBeCloseTo(1);
    const fit = alignPatch("fit", layer, area);
    expect(fit.x).toBe(0.5);
    expect(fit.scale).toBeGreaterThanOrEqual(0.15);
    expect(fit.scale).toBeLessThanOrEqual(3);
  });

  it("nudges with the arrows, further with Shift, and never off the area", () => {
    const layer = text("a", { x: 0.5, y: 0.002 });
    expect(nudgePatch("ArrowRight", false, layer)).toEqual({ x: 0.505 });
    expect(nudgePatch("ArrowLeft", true, layer)).toEqual({ x: 0.47 });
    expect(nudgePatch("ArrowUp", false, layer)).toEqual({ y: 0 });
    expect(nudgePatch("ArrowDown", false, layer)!.y).toBeCloseTo(0.007);
    expect(nudgePatch("a", false, layer)).toBeNull();
    expect(clamp(2, 0, 1)).toBe(1);
  });
});

describe("the spots that print", () => {
  const product = {
    placements: [
      { placement: "front", title: "Front", extraRetailCents: 0, extraWholesaleCents: 0 },
      { placement: "back", title: "Back", extraRetailCents: 1200, extraWholesaleCents: 595 },
      { placement: "sleeve", title: "Sleeve", extraRetailCents: 800, extraWholesaleCents: 395 },
    ],
  } as unknown as CatalogProduct;

  it("lists every spot with art in the blank's order, reading the spot on screen from its own layers", () => {
    const spots = printedSpots(product, "back", [text("b")], { front: [text("f")], sleeve: [] });
    expect(spots.map((spot) => spot.placement)).toEqual(["front", "back"]);
    expect(printedSpots(null, "front", [text("a")], {})).toEqual([]);
  });

  it("prices the extra spots, and nothing on an all-over piece", () => {
    const spots = printedSpots(product, "front", [text("f")], { back: [text("b")], sleeve: [text("s")] });
    expect(extraSpotCents(product, spots, false, "extraRetailCents")).toBe(2000);
    expect(extraSpotCents(product, spots, false, "extraWholesaleCents")).toBe(990);
    expect(extraSpotCents(product, spots, true, "extraRetailCents")).toBe(0);
  });
});
