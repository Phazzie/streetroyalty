import { describe, expect, it } from "vitest";
import { colorCodeFor, pieceProduct, pieceVariants } from "./catalog-product.ts";
import type { CatalogPiece } from "./catalog-rules.ts";

const piece: CatalogPiece = {
  summary: {
    id: "380",
    name: "Unisex Staple T-Shirt",
    type: "T-SHIRT",
    brand: "Bella + Canvas",
    imageUrl: "https://files.cdn.printful.com/380.jpg",
    group: "tees",
    description: "Soft tee.",
    colors: [{ name: "Heather Mauve", hex: "#c49c9c" }],
    sizes: ["S", "2XL"],
    spots: [
      { placement: "front", title: "Front", extraCents: 0 },
      { placement: "back", title: "Back", extraCents: 595 },
      { placement: "sleeve_left", title: "Left sleeve" },
    ],
    fromCents: 1250,
  },
  variants: [
    {
      id: "38001",
      size: "2XL",
      color: "Heather Mauve",
      hex: "#c49c9c",
      imageUrl: "https://files.cdn.printful.com/38001.jpg",
      cents: 1450,
      areas: [{ placement: "front", widthIn: 12, heightIn: 16 }],
    },
    { id: "38002", size: "S", color: "Heather Mauve", hex: "#c49c9c", cents: 1250, areas: [] },
  ],
};

describe("a synced piece as a studio product", () => {
  it("offers only its DTG spots, with each surcharge at the shop's markup", () => {
    const product = pieceProduct(piece, 2.2);
    expect(product).toMatchObject({ id: "380", brand: "Bella + Canvas", imageUrl: piece.summary.imageUrl });
    expect(product.placements).toEqual([
      { placement: "front", technique: "dtg", title: "Front" },
      { placement: "back", technique: "dtg", title: "Back", extraRetailCents: 1400, extraWholesaleCents: 595 },
      { placement: "sleeve_left", technique: "dtg", title: "Left sleeve" },
    ]);
    expect(product.colors).toEqual([{ name: "Heather Mauve", hex: "#c49c9c", code: "heather-mauve" }]);
  });

  it("keeps Printful's variant ids, prices, photos and print areas, with stable codes", () => {
    const variants = pieceProduct(piece, 2.2).variants;
    const big = variants.find((item) => item.id === "38001");
    const small = variants.find((item) => item.id === "38002");
    expect(big).toMatchObject({
      id: "38001",
      sizeCode: "2xl",
      colorCode: "heather-mauve",
      wholesaleCents: 1450,
      retailCents: 3200,
      imageUrl: "https://files.cdn.printful.com/38001.jpg",
      printAreas: [{ placement: "front", widthIn: 12, heightIn: 16, dpi: 150 }],
    });
    expect(small).not.toHaveProperty("imageUrl");
  });

  it("leaves out what Printful did not give", () => {
    const bare = pieceProduct({ ...piece, summary: { ...piece.summary, brand: undefined, imageUrl: undefined } }, 2.2);
    expect(bare).not.toHaveProperty("brand");
    expect(bare).not.toHaveProperty("imageUrl");
  });

  it("codes a colour by its name, and never as an empty code", () => {
    expect(colorCodeFor(" Heather / Black ")).toBe("heather-black");
    expect(colorCodeFor("—")).toBe("color");
  });

  it("lists each colour's sizes small to big, colours in Printful's order", () => {
    const row = (id: string, color: string, size: string) => ({ id, size, color, hex: "#c49c9c", cents: 1250, areas: [] });
    const rows = [
      row("1", "Mauve", "4XL"),
      row("2", "Mauve", "XL"),
      row("3", "Sand", "M"),
      row("4", "Mauve", "S"),
      row("5", "Sand", "XS"),
    ];
    const order = (list: { color: string; size: string }[]) => list.map((item) => `${item.color} ${item.size}`);
    const expected = ["Mauve S", "Mauve XL", "Mauve 4XL", "Sand XS", "Sand M"];
    expect(order(pieceVariants({ ...piece, variants: rows }, 2.2))).toEqual(expected);
    expect(order(pieceProduct({ ...piece, variants: rows }, 2.2).variants)).toEqual(expected);
  });

  it("draws a colour Printful gave no hex for in near-black, never as an empty swatch", () => {
    const [variant] = pieceVariants({ ...piece, variants: [{ ...piece.variants[1]!, hex: "" }] }, 2.2);
    expect(variant?.colorHex).toBe("#111111");
  });
});
