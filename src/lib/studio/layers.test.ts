import { describe, expect, it } from "vitest";
import { designVisualKey } from "./design-key.ts";
import { ART_INKS, INKS } from "./inks.ts";
import { nextTextInk } from "./layer-edits.ts";
import { flipScale, isShown, layerOpacity, MIN_OPACITY, shownLayers, type LayerLook } from "./layers.ts";
import { parseLayers } from "./validate.ts";

/** Layers as they were saved before opacity, flips, lock and hide existed. */
const OLD = [
  {
    id: "pic",
    type: "image",
    src: "https://cdn.test/a.png",
    x: 0.4,
    y: 0.45,
    scale: 1.2,
    rotation: -8,
  },
  {
    id: "word",
    type: "text",
    text: "  CROWN  ",
    font: "Anton",
    color: "#ff2d95",
    x: 0.5,
    y: 0.3,
    scale: 0.8,
    rotation: 0,
  },
  {
    id: "arc",
    type: "text",
    text: "ROYAL",
    font: "Nope",
    color: "red",
    x: 2,
    y: -1,
    scale: 9,
    rotation: 400,
    arc: 40,
    tracking: 0.1,
    stroke: "#111111",
  },
  {
    id: "line",
    type: "text",
    text: "TEAM",
    font: "Archivo Black",
    color: "#d6ff3c",
    x: 0.5,
    y: 0.7,
    scale: 1,
    rotation: 5,
    outline: true,
    stroke: "#ffffff",
  },
];

/** What parseLayers made of OLD before this change, key for key and in the same order. */
const OLD_PARSED = [
  {
    id: "pic",
    x: 0.4,
    y: 0.45,
    scale: 1.2,
    rotation: -8,
    type: "image",
    src: "https://cdn.test/a.png",
  },
  {
    id: "word",
    x: 0.5,
    y: 0.3,
    scale: 0.8,
    rotation: 0,
    type: "text",
    text: "CROWN",
    font: "Anton",
    color: "#ff2d95",
  },
  {
    id: "arc",
    x: 1,
    y: 0,
    scale: 3,
    rotation: 180,
    type: "text",
    text: "ROYAL",
    font: "Archivo Black",
    color: "#d6ff3c",
    arc: 40,
    tracking: 0.1,
    stroke: "#111111",
  },
  {
    id: "line",
    x: 0.5,
    y: 0.7,
    scale: 1,
    rotation: 5,
    type: "text",
    text: "TEAM",
    font: "Archivo Black",
    color: "#d6ff3c",
    outline: true,
  },
];

const word = {
  id: "w",
  type: "text",
  text: "SR",
  font: "Anton",
  color: "#ff2d95",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
};

describe("old layers", () => {
  it("parse to exactly what they parsed to before, with no new keys", () => {
    const parsed = parseLayers(OLD);
    expect(parsed).toStrictEqual(OLD_PARSED);
    expect(JSON.stringify(parsed)).toBe(JSON.stringify(OLD_PARSED));
  });

  it("keep the same visual key, so no saved mockup goes stale", () => {
    const key = (layers: unknown) =>
      designVisualKey({ productId: "tee", variantId: "black-m", placement: "front", layers });
    expect(key(parseLayers(OLD))).toBe(key(OLD_PARSED));
  });

  it("come out the same when the new fields are written at their defaults", () => {
    const explicit = OLD.map((layer) => ({
      ...layer,
      opacity: 1,
      flipX: false,
      flipY: false,
      locked: false,
      hidden: false,
    }));
    expect(parseLayers(explicit)).toStrictEqual(OLD_PARSED);
  });
});

describe("rows without a type", () => {
  it("still parse as text, as very old rows always have", () => {
    const { type: _type, ...untyped } = word;
    expect(parseLayers([untyped])).toStrictEqual(parseLayers([word]));
  });
});

describe("layer looks", () => {
  it("keeps opacity, flips, lock and hide on pictures and words", () => {
    const [pic, text] = parseLayers([
      { ...OLD[0], opacity: 0.5, flipX: true, locked: true },
      { ...word, flipY: true, hidden: true },
      word,
    ]);
    expect(pic).toMatchObject({ opacity: 0.5, flipX: true, locked: true });
    expect(pic).not.toHaveProperty("flipY");
    expect(pic).not.toHaveProperty("hidden");
    expect(text).toMatchObject({ flipY: true, hidden: true });
    expect(text).not.toHaveProperty("opacity");
  });

  it("clamps opacity between a quarter and full", () => {
    expect(parseLayers([{ ...word, opacity: 7 }])[0]).not.toHaveProperty("opacity");
    expect(parseLayers([{ ...word, opacity: 0 }])[0]).toMatchObject({ opacity: 0.25 });
    expect(parseLayers([{ ...word, opacity: -3 }])[0]).toMatchObject({ opacity: MIN_OPACITY });
    expect(parseLayers([{ ...word, opacity: 0.6 }])[0]).toMatchObject({ opacity: 0.6 });
    expect(parseLayers([{ ...word, opacity: "nope" }])[0]).not.toHaveProperty("opacity");
    expect(parseLayers([{ ...word, opacity: null }])[0]).not.toHaveProperty("opacity");
  });

  it("leaves opacity off when it is not a number, as every renderer draws it at full", () => {
    for (const opacity of ["", "0.5", null, true, [0.5]]) {
      expect(parseLayers([{ ...word, opacity }])[0]).not.toHaveProperty("opacity");
    }
  });

  it("drops flags that are not true or false", () => {
    const [layer] = parseLayers([{ ...word, flipX: "yes", flipY: 1, locked: {}, hidden: "true" }]);
    for (const key of ["flipX", "flipY", "locked", "hidden"]) expect(layer).not.toHaveProperty(key);
  });

  it("keeps a spot whose layers are all hidden, and still refuses no layers or a broken one", () => {
    // A hidden back is kept so it comes back hidden; the save decides what prints.
    expect(parseLayers([{ ...word, hidden: true }])).toMatchObject([{ hidden: true }]);
    expect(() => parseLayers([])).toThrow("Add at least one layer.");
    expect(() => parseLayers([null])).toThrow("A layer is incomplete.");
    expect(() => parseLayers([{ ...word, text: "  ", hidden: true }])).toThrow("Text layers need words.");
    expect(parseLayers([{ ...word, hidden: true }, word])).toHaveLength(2);
  });

  it("reads looks safely for drawing, whatever was stored", () => {
    expect(layerOpacity({})).toBe(1);
    expect(layerOpacity({ opacity: 0.5 })).toBe(0.5);
    expect(layerOpacity({ opacity: 0.01 })).toBe(MIN_OPACITY);
    expect(layerOpacity({ opacity: 4 })).toBe(1);
    expect(layerOpacity({ opacity: Number.NaN })).toBe(1);
    expect(layerOpacity({ opacity: "0.5" as unknown as number })).toBe(1);
    expect(isShown({})).toBe(true);
    expect(isShown({ hidden: true })).toBe(false);
    expect(isShown({ hidden: "yes" as unknown as boolean })).toBe(true);
    expect(flipScale({})).toEqual({ x: 1, y: 1 });
    expect(flipScale({ flipX: true })).toEqual({ x: -1, y: 1 });
    expect(flipScale({ flipX: true, flipY: true })).toEqual({ x: -1, y: -1 });
  });

  it("keeps only the layers that print, from a spot or a plain list", () => {
    const shown: LayerLook & { id: string } = { id: "word" };
    const hidden: LayerLook & { id: string } = { id: "gone", hidden: true };
    expect(shownLayers({ layers: [hidden, shown] })).toEqual([shown]);
    expect(shownLayers([shown, hidden])).toEqual([shown]);
    expect(shownLayers({ layers: [hidden] })).toEqual([]);
  });
});

describe("inks", () => {
  it("is one list of twelve, with no repeats", () => {
    expect(INKS).toHaveLength(12);
    expect(new Set(INKS.map((ink) => ink.hex)).size).toBe(12);
    for (const ink of INKS) expect(ink.hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("keeps the art tools' six, same values and order", () => {
    expect(ART_INKS.map((ink) => [ink.name, ink.hex])).toEqual([
      ["Lime", "#d6ff3c"],
      ["Pink", "#ff2d95"],
      ["Cream", "#f6f1ff"],
      ["Night", "#141018"],
      ["Lilac", "#b9a3ee"],
      ["Mint", "#a5dccb"],
    ]);
  });

  it("gives new words inks from the list", () => {
    const hexes = INKS.map((ink) => ink.hex as string);
    expect(hexes).toContain(nextTextInk([]));
    expect(hexes).toContain(nextTextInk([{ ...word, type: "text", color: "#ff2d95" } as never]));
  });
});
