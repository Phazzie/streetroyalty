import { describe, expect, it } from "vitest";
import { PRINT_DPI } from "@/lib/pod/types";
import type { CatalogProduct, CatalogVariant } from "@/lib/pod/types";
import {
  chatBlanks,
  colorSwatches,
  demoHoodieId,
  keepPlacement,
  namedColors,
  printAreaFor,
  sizesInColor,
  type CatalogCard,
} from "./blanks";

const variant = (id: string, color: string, size: string, colorCode?: string): CatalogVariant => ({
  id,
  productId: "tee",
  name: `${color} ${size}`,
  size,
  color,
  ...(colorCode ? { colorCode } : {}),
  colorHex: color === "Black" ? "#000000" : "#ffffff",
  wholesaleCents: 1000,
  retailCents: 2000,
  currency: "USD",
  printAreas: [
    { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 },
    { placement: "back", widthIn: 14, heightIn: 18, dpi: 150 },
  ],
  inStock: true,
});

const tee: CatalogProduct = {
  id: "tee",
  name: "Heavyweight Tee",
  type: "T-Shirt",
  description: "",
  discontinued: false,
  techniques: [],
  placements: [
    { placement: "front", technique: "dtg", title: "Front" },
    { placement: "back", technique: "dtg", title: "Back" },
  ] as CatalogProduct["placements"],
  colors: [],
  sizes: ["S", "M"],
  variants: [variant("b-s", "Black", "S"), variant("b-m", "Black", "M"), variant("w-s", "White", "S", "white")],
};

describe("the blank picker's helpers", () => {
  it("shows one swatch per colour and the sizes of the picked colour", () => {
    expect(colorSwatches(tee).map((item) => item.id)).toEqual(["b-m", "w-s"]);
    expect(colorSwatches(null)).toEqual([]);
    expect(sizesInColor(tee, tee.variants[0]!).map((item) => item.size)).toEqual(["S", "M"]);
    expect(sizesInColor(tee, null)).toEqual([]);
  });

  it("names the colours for the design partner", () => {
    expect(namedColors(tee)).toEqual([
      { name: "Black", hex: "#000000" },
      { name: "White", hex: "#ffffff" },
    ]);
  });

  it("finds a spot's print area, falling back to the first, then to a stand-in", () => {
    expect(printAreaFor(tee.variants[0]!, "back").widthIn).toBe(14);
    expect(printAreaFor(tee.variants[0]!, "sleeve").placement).toBe("front");
    expect(printAreaFor(null, "front")).toEqual({ placement: "front", widthIn: 12, heightIn: 16, dpi: PRINT_DPI });
  });

  it("skips a label when the spot is missing and the first area is a label", () => {
    const labeled = {
      ...tee.variants[0]!,
      printAreas: [
        { placement: "label_inside_dtf", widthIn: 2.5, heightIn: 0.94, dpi: 150 },
        { placement: "front", widthIn: 11, heightIn: 15, dpi: 150 },
        { placement: "back", widthIn: 14, heightIn: 18, dpi: 150 },
      ],
    };
    expect(printAreaFor(labeled, "sleeve")).toEqual({
      placement: "front",
      widthIn: 11,
      heightIn: 15,
      dpi: 150,
    });
    const onlyLabels = {
      ...labeled,
      printAreas: [{ placement: "label_inside_dtf", widthIn: 2.5, heightIn: 0.94, dpi: 150 }],
    };
    expect(printAreaFor(onlyLabels, "front")).toEqual({
      placement: "front",
      widthIn: 12,
      heightIn: 16,
      dpi: PRINT_DPI,
    });
  });

  it("keeps the spot on a blank that has it and moves to the first spot otherwise", () => {
    expect(keepPlacement(tee, "back")).toBe("back");
    expect(keepPlacement(tee, "hood")).toBe("front");
    expect(keepPlacement({ ...tee, placements: [] }, "hood")).toBe("front");
  });

  it("hands the design partner every blank and finds the walk-through hoodie", () => {
    const catalog: CatalogCard[] = [
      { id: "tee", name: "Heavyweight Tee", type: "T-Shirt" },
      { id: "hood", name: "Pullover", type: "Hoodie" },
    ];
    expect(chatBlanks(catalog).map((item) => item.id)).toEqual(["tee", "hood"]);
    expect(demoHoodieId(catalog)).toBe("hood");
    expect(demoHoodieId(catalog.slice(0, 1))).toBeNull();
  });
});
