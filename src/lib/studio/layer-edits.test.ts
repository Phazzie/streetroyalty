import { describe, expect, it } from "vitest";
import type { CatalogProduct, DesignLayer, PrintArea } from "@/lib/pod/types";
import {
  alignPatch,
  clamp,
  insertAfter,
  newId,
  newImageLayer,
  newShapeLayer,
  newTextLayer,
  nextShapeInk,
  nextTextInk,
  nudgePatch,
  opacityPatch,
  patchLayers,
  restackFromKey,
  restackLayers,
  togglePatch,
  twinOf,
} from "./layer-edits";
import { extraSpotCents, keptSpots, printedSpots, spotsToSave } from "./print-spots";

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

  it("lands a new shape in the middle in pink, or lime when the top shown layer is already pink", () => {
    expect(newShapeLayer("s", "star", "#ff2d95")).toEqual({
      id: "s",
      type: "shape",
      shape: "star",
      color: "#ff2d95",
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
    });
    const pinkStar = newShapeLayer("p", "star", "#ff2d95");
    expect(nextShapeInk([])).toBe("#ff2d95");
    expect(nextShapeInk([pinkStar])).toBe("#d6ff3c");
    expect(nextShapeInk([text("a", { color: "#ff2d95" })])).toBe("#d6ff3c");
    // Only the top one counts, and a hidden one does not print, so it does not count.
    expect(nextShapeInk([pinkStar, text("a")])).toBe("#ff2d95");
    expect(nextShapeInk([pinkStar, text("h", { color: "#ff2d95", hidden: true })])).toBe("#d6ff3c");
    expect(nextShapeInk([newImageLayer("i", "data:x")])).toBe("#ff2d95");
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

  it("restacks from the list with Alt and the up or down arrow, top of the list being the front", () => {
    expect(restackFromKey("ArrowUp", true)).toBe(true);
    expect(restackFromKey("ArrowDown", true)).toBe(false);
    expect(restackFromKey("ArrowUp", false)).toBeNull();
    expect(restackFromKey("ArrowLeft", true)).toBeNull();
  });

  it("turns flips, lock and hide on and off, leaving no key behind when off", () => {
    const plain = text("a");
    const flipped = patchLayers([plain], "a", togglePatch(plain, "flipX"))[0]!;
    expect(flipped).toMatchObject({ flipX: true });
    const back = patchLayers([flipped], "a", togglePatch(flipped, "flipX"))[0]!;
    expect(back).toStrictEqual(plain);
    for (const key of ["flipY", "locked", "hidden"] as const) {
      expect(togglePatch(plain, key)).toEqual({ [key]: true });
      expect(togglePatch({ ...plain, [key]: true }, key)).toEqual({ [key]: undefined });
    }
  });

  it("sets opacity between a quarter and full, and full comes off the layer", () => {
    expect(opacityPatch(0.5)).toEqual({ opacity: 0.5 });
    expect(opacityPatch(0.1)).toEqual({ opacity: 0.25 });
    expect(opacityPatch(1)).toEqual({ opacity: undefined });
    expect(patchLayers([text("a", { opacity: 0.4 })], "a", opacityPatch(1))[0]).toStrictEqual(text("a"));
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

  it("skips a spot whose layers are all hidden, so it adds no price and gets no print file", () => {
    const hidden = (id: string) => text(id, { hidden: true });
    // use-save sends one print file per printed spot, so the back gets none.
    const spots = printedSpots(product, "front", [text("f")], { back: [hidden("b"), hidden("c")], sleeve: [hidden("s"), text("t")] });
    expect(spots.map((spot) => spot.placement)).toEqual(["front", "sleeve"]);
    expect(extraSpotCents(product, spots, "extraRetailCents")).toBe(800);
    expect(extraSpotCents(product, spots, "extraWholesaleCents")).toBe(395);
    // The spot on screen too.
    expect(printedSpots(product, "back", [hidden("b")], { front: [text("f")] }).map((spot) => spot.placement)).toEqual(["front"]);
  });

  it("prices the extra spots", () => {
    const spots = printedSpots(product, "front", [text("f")], { back: [text("b")], sleeve: [text("s")] });
    expect(extraSpotCents(product, spots, "extraRetailCents")).toBe(2000);
    expect(extraSpotCents(product, spots, "extraWholesaleCents")).toBe(990);
  });

  it("saves every spot with layers, main spot first: the first that prints", () => {
    const hidden = (id: string) => text(id, { hidden: true });
    const kept = keptSpots(product, "back", [text("b")], { front: [hidden("f")], sleeve: [] });
    expect(kept.map((spot) => spot.placement)).toEqual(["front", "back"]);
    const plan = spotsToSave(kept)!;
    expect(plan.main.placement).toBe("back");
    // The hidden front rides along, with no print file.
    expect(plan.rest).toMatchObject([{ placement: "front", prints: false }]);
  });

  it("keeps the main spot in the blank's order whichever spot is on screen", () => {
    const shown = keptSpots(product, "back", [text("b")], { front: [text("f")] });
    expect(spotsToSave(shown)!.main.placement).toBe("front");
  });

  it("skips a hidden first spot for the main spot", () => {
    const hidden = (id: string) => text(id, { hidden: true });
    const kept = keptSpots(product, "front", [hidden("f")], { back: [text("b")], sleeve: [text("s")] });
    const plan = spotsToSave(kept)!;
    expect(plan.main.placement).toBe("back");
    expect(plan.rest.map((spot) => [spot.placement, spot.prints])).toEqual([
      ["front", false],
      ["sleeve", true],
    ]);
    // Nothing on any spot: nothing to save from the list.
    expect(spotsToSave([])).toBeNull();
  });
});
