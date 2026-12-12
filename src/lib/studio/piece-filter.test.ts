import { describe, expect, it } from "vitest";
import type { PieceCard, PieceShelf } from "@/lib/pod/piece-cards";
import type { PieceGroup } from "@/lib/pod/catalog-rules";
import { filterShelves, pickerRows, shelfCount, withHousePhotos } from "./piece-filter";

function card(id: string, name: string, group: PieceGroup, extra: Partial<PieceCard> = {}): PieceCard {
  return {
    id,
    printfulId: id,
    name,
    maker: "Gildan 5000",
    group,
    shape: "tee",
    spots: [{ placement: "front", title: "Front", extraCents: 0 }],
    colors: [{ name: "Black", hex: "#0c0c0c" }],
    sizes: "S–XL",
    fromCents: 3100,
    house: false,
    ...extra,
  };
}

const SHELVES: PieceShelf[] = [
  {
    key: "tees",
    title: "Tees",
    pieces: [
      card("house-tee", "Heavyweight Tee", "tees", { house: true }),
      card("71", "Softstyle Tee", "tees"),
      card("72", "Crop Tee", "tees", { maker: "Bella+Canvas 6681" }),
    ],
  },
  {
    key: "hoodies",
    title: "Hoodies",
    pieces: [
      card("house-hoodie", "Premium Pullover Hoodie", "hoodies", { house: true }),
      card("146", "Heavy Blend Hooded Sweatshirt", "hoodies"),
    ],
  },
  { key: "hats", title: "Hats", pieces: [card("206", "Dad Hat", "hats")] },
];

const ids = (shelves: PieceShelf[]) => shelves.flatMap((shelf) => shelf.pieces.map((piece) => piece.id));

describe("filterShelves", () => {
  it("narrows to hoodies on 'hoodie', even one whose name says hooded", () => {
    expect(ids(filterShelves(SHELVES, { query: "hoodie", group: "all" }))).toEqual(["house-hoodie", "146"]);
  });

  it("gives every piece back on an empty search", () => {
    const narrowed = filterShelves(SHELVES, { query: "hoodie", group: "all" });
    expect(narrowed).toHaveLength(1);
    expect(filterShelves(SHELVES, { query: "", group: "all" })).toEqual(SHELVES);
    expect(filterShelves(SHELVES, { query: "   ", group: "all" })).toEqual(SHELVES);
  });

  it("keeps only the chosen group's shelf", () => {
    expect(filterShelves(SHELVES, { query: "", group: "hats" }).map((shelf) => shelf.key)).toEqual(["hats"]);
  });

  it("needs every word, in any case, and reads the maker too", () => {
    expect(ids(filterShelves(SHELVES, { query: "TEE bella", group: "all" }))).toEqual(["72"]);
    expect(ids(filterShelves(SHELVES, { query: "tee hat", group: "all" }))).toEqual([]);
  });

  it("drops shelves with nothing left, and a group and a search work together", () => {
    expect(filterShelves(SHELVES, { query: "dad", group: "tees" })).toEqual([]);
    expect(ids(filterShelves(SHELVES, { query: "crop", group: "tees" }))).toEqual(["72"]);
  });
});

describe("pickerRows", () => {
  it("puts each shelf's heading before its pieces, up to the limit", () => {
    const rows = pickerRows(SHELVES, 4);
    expect(rows.map((row) => (row.kind === "shelf" ? `#${row.shelf.key}` : row.piece.id))).toEqual([
      "#tees",
      "house-tee",
      "71",
      "72",
      "#hoodies",
      "house-hoodie",
    ]);
  });

  it("shows all of them when the limit is past the end", () => {
    expect(pickerRows(SHELVES, 99).filter((row) => row.kind === "piece")).toHaveLength(6);
  });
});

describe("shelfCount", () => {
  it("counts the pieces on every shelf", () => {
    expect(shelfCount(SHELVES)).toBe(6);
    expect(shelfCount([])).toBe(0);
  });
});

describe("withHousePhotos", () => {
  it("puts the house shelf's own photo on a house card that has none", () => {
    const shelves = withHousePhotos(SHELVES, [{ id: "house-tee", name: "Heavyweight Tee", type: "T-shirt", imageUrl: "/tee.webp" }]);
    expect(shelves[0]?.pieces[0]?.imageUrl).toBe("/tee.webp");
    expect(shelves[0]?.pieces[1]?.imageUrl).toBeUndefined();
  });

  it("leaves the shelves alone when there are no photos to add", () => {
    expect(withHousePhotos(SHELVES, [])).toBe(SHELVES);
  });
});
