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

  it("shows the neck labels on the tops' cards in practice mode, and leaves them off live until checked", () => {
    const spotsOf = (labels?: boolean) =>
      Object.fromEntries(
        shelves([], 2.2, labels === undefined ? {} : { labels })
          .flatMap((shelf) => shelf.pieces)
          .map((card) => [card.id, card.spots.map((spot) => spot.placement)]),
      );
    const practice = spotsOf(true);
    expect(practice["hoodie-pullover"]).toEqual([
      "front",
      "back",
      "sleeve_left",
      "sleeve_right",
      "label_inside",
      "label_outside",
      "embroidery_chest_left",
      "embroidery_wrist_left",
      "embroidery_wrist_right",
    ]);
    expect(practice["tee-heavy"]).toContain("label_outside");
    expect(practice["tee-heavy"]).toContain("embroidery_chest_left");
    for (const live of [spotsOf(false), spotsOf()]) {
      expect(Object.values(live).flat().some((placement) => /label/.test(placement))).toBe(false);
      // A top's stitched spots wait for Printful's live product too; a hat's own spots always show.
      expect(live["hoodie-pullover"]).toEqual(["front", "back", "sleeve_left", "sleeve_right"]);
      expect(live["cap-dad"]).toEqual(["embroidery_front", "embroidery_back"]);
      expect(live["beanie-cuffed"]).toEqual(["embroidery_front"]);
    }
  });
});
