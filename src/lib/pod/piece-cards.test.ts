import { describe, expect, it } from "vitest";
import type { CatalogSummary } from "./catalog-rules.ts";
import { HOUSE_BLANKS } from "./house-blanks.ts";
import { catalogCard, shelves } from "./piece-cards.ts";

function summary(id: string, overrides: Partial<CatalogSummary> = {}): CatalogSummary {
  return {
    id,
    name: `Tee ${id}`,
    type: "T-SHIRT",
    brand: "Bella + Canvas",
    model: "3001",
    imageUrl: `https://files.cdn.printful.com/${id}.jpg`,
    group: "tees",
    description: "",
    colors: [{ name: "Black", hex: "#0c0c0c" }],
    sizes: ["S", "M", "L", "XL", "2XL"],
    spots: [
      { placement: "front", title: "Front", extraCents: 0 },
      { placement: "back", title: "Back", extraCents: 595 },
    ],
    fromCents: 1250,
    ...overrides,
  };
}

describe("piece cards", () => {
  it("prices a catalog piece and its spots with the shop's markup", () => {
    expect(catalogCard(summary("500"), 2.2)).toMatchObject({
      id: "500",
      maker: "Bella + Canvas 3001",
      fromCents: 2800,
      sizes: "S to 2XL",
      shape: "tee",
      house: false,
      spots: [
        { placement: "front", extraCents: 0 },
        { placement: "back", extraCents: 1400 },
      ],
    });
  });

  it("leaves out a piece with no price yet", () => {
    expect(catalogCard(summary("501", { fromCents: undefined }), 2.2)).toBeNull();
  });

  it("puts the house pieces first on their shelf and shows a house product once", () => {
    const houseTee = HOUSE_BLANKS.find((blank) => blank.id === "tee-heavy")!;
    const list = shelves([summary("900", { fromCents: 900 }), summary(String(houseTee.printfulId))], 2.2);
    const tees = list.find((shelf) => shelf.key === "tees")!;
    expect(tees.pieces[0]?.house).toBe(true);
    expect(tees.pieces.filter((piece) => piece.printfulId === String(houseTee.printfulId))).toHaveLength(1);
    expect(tees.pieces.at(-1)?.id).toBe("900");
    expect(list.every((shelf) => shelf.pieces.length > 0)).toBe(true);
  });

  it("files every house piece on a shelf", () => {
    const count = shelves([], 2.2).reduce((sum, shelf) => sum + shelf.pieces.length, 0);
    expect(count).toBe(HOUSE_BLANKS.length);
  });
});
