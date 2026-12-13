import { describe, expect, it } from "vitest";
import { houseBlank, placementExtraCents, type HouseBlank } from "./house-blanks.ts";
import { houseDrift } from "./house-prices.ts";

// GET /v2/catalog-products/586/prices?currency=USD, read 2026-12-12 with no region and with
// &selling_region_name=north_america, trimmed to two variants and the tee's own spots.
// 15114 is the black S; 17497 is where embroidery costs the most over DTG.
type Figures = [price: string, discounted: string];
function page586(region: {
  spots: Record<string, Figures>;
  variants: Record<number, { dtg: Figures; embroidery: Figures }>;
}) {
  const technique = (key: string) => (key.startsWith("embroidery") ? "embroidery" : "dtg");
  return {
    currency: "USD",
    product: {
      id: 586,
      placements: Object.entries(region.spots).map(([id, [price, discounted]]) => ({
        id,
        technique_key: technique(id),
        price,
        discounted_price: discounted,
        layers: [{ type: "file", additional_price: "0.00", layer_options: [] }],
      })),
    },
    variants: Object.entries(region.variants).map(([id, row]) => ({
      id: Number(id),
      techniques: [
        { technique_key: "dtg", price: row.dtg[0], discounted_price: row.dtg[1] },
        { technique_key: "embroidery", price: row.embroidery[0], discounted_price: row.embroidery[1] },
      ],
    })),
  };
}

const NO_REGION = {
  spots: {
    embroidery_chest_left: ["3.50", "3.25"],
    front: ["6.75", "6.50"],
    back: ["6.75", "6.50"],
    sleeve_left: ["2.75", "2.75"],
    sleeve_right: ["2.75", "2.75"],
    label_outside: ["2.75", "2.75"],
  } as Record<string, Figures>,
  variants: {
    15114: { dtg: ["17.25", "14.75"], embroidery: ["19.95", "16.95"] },
    17497: { dtg: ["21.95", "19.25"], embroidery: ["24.75", "21.50"] },
  } as Record<number, { dtg: Figures; embroidery: Figures }>,
};
const NORTH_AMERICA = {
  spots: {
    embroidery_chest_left: ["2.95", "2.75"],
    front: ["5.75", "5.50"],
    back: ["5.75", "5.50"],
    sleeve_left: ["2.75", "2.50"],
    sleeve_right: ["2.75", "2.50"],
    label_outside: ["2.75", "2.50"],
  } as Record<string, Figures>,
  variants: {
    15114: { dtg: ["19.75", "16.50"], embroidery: ["20.25", "18.50"] },
    17497: { dtg: ["21.60", "17.38"], embroidery: ["22.92", "20.14"] },
  } as Record<number, { dtg: Figures; embroidery: Figures }>,
};
const pages = () => [page586(NO_REGION), page586(NORTH_AMERICA)];

/** The tee as house-blanks.ts lists it, cut to the black S so the trimmed pages cover it. */
function blackS(change: (spot: HouseBlank["placements"][number]) => Partial<HouseBlank["placements"][number]> = () => ({}), cents?: number): HouseBlank {
  const tee = houseBlank("tee-heavy")!;
  const black = tee.colors.find((item) => item.code === "black")!;
  const s = black.variants.S!;
  return {
    ...tee,
    colors: [{ ...black, variants: { S: { ...s, cents: cents ?? s.cents } } }],
    placements: tee.placements.map((spot) => ({ ...spot, ...change(spot) })),
  };
}

describe("the drift check", () => {
  it("finds nothing between the hand list and Printful's real prices", () => {
    expect(houseDrift(blackS(), pages())).toEqual([]);
    // Each read alone is lower or equal on every figure.
    expect(houseDrift(blackS(), [page586(NO_REGION)])).toEqual([]);
    expect(houseDrift(blackS(), [page586(NORTH_AMERICA)])).toEqual([]);
  });

  it("never asks for a price to come down", () => {
    expect(houseDrift(blackS((spot) => (spot.placement === "back" ? { extraCents: 800 } : {}), 2500), pages())).toEqual([]);
  });

  it("reports a variant under either read", () => {
    expect(houseDrift(blackS(undefined, 1974), pages())).toEqual(["tee-heavy black S (15114): ours 1974, Printful 1975"]);
  });

  it("reports a printed spot under Printful's price", () => {
    expect(houseDrift(blackS((spot) => (spot.placement === "back" ? { extraCents: 674 } : {})), pages())).toEqual([
      "tee-heavy back: ours 674, Printful 675",
    ]);
  });

  it("reports a stitched spot under Printful's price, or under the most embroidery costs over DTG", () => {
    const cheap = blackS((spot) => (spot.placement === "embroidery_chest_left" ? { extraCents: 349 } : {}));
    expect(houseDrift(cheap, pages())).toEqual(["tee-heavy embroidery_chest_left: ours 349, Printful 350"]);
    // Embroidery 25.50 over DTG 21.95 on 17497: 3.55 a stitched spot.
    const gap = page586({ ...NO_REGION, variants: { ...NO_REGION.variants, 17497: { dtg: ["21.95", "19.25"], embroidery: ["25.50", "22.00"] } } });
    expect(houseDrift(blackS(), [gap, page586(NORTH_AMERICA)])).toEqual(["tee-heavy embroidery_chest_left: ours 350, Printful 355"]);
  });

  it("reports a variant or a spot Printful doesn't list", () => {
    const { 15114: _gone, ...rest } = NO_REGION.variants;
    const noVariant = [page586({ ...NO_REGION, variants: rest }), page586({ ...NORTH_AMERICA, variants: rest })];
    expect(houseDrift(blackS(), noVariant)).toEqual(["tee-heavy black S (15114): not in Printful's prices"]);
    const { back: _back, ...spots } = NO_REGION.spots;
    const { back: _back2, ...spots2 } = NORTH_AMERICA.spots;
    const noBack = [page586({ ...NO_REGION, spots }), page586({ ...NORTH_AMERICA, spots: spots2 })];
    expect(houseDrift(blackS(), noBack)).toEqual(["tee-heavy back: not in Printful's placements"]);
  });

  it("reports a free spot that isn't the front", () => {
    expect(houseDrift(blackS((spot) => (spot.placement === "back" ? { extraCents: 0 } : {})), pages())).toEqual([
      "tee-heavy back: free here, but only the front comes with the piece",
    ]);
  });

  it("finds nothing for the box tee, the three new hoodies and the shorts, in either read", () => {
    // v2 /prices, list, 2026-12-12, the same with no region and for North America and on
    // every colour of a size: each size's DTG and embroidery price, and each spot's price.
    const read: Record<
      string,
      { dtg: number[]; embroidery: number[]; spots: Record<string, string> }
    > = {
      "tee-box": {
        dtg: [17.8, 17.8, 17.8, 17.8, 19.8, 21.8, 23.8],
        embroidery: [19.88, 19.88, 19.88, 19.88, 21.88, 23.88, 25.88],
        spots: {
          embroidery_chest_left: "2.95",
          front: "5.95",
          back: "5.95",
          label_inside: "0.99",
          label_outside: "2.49",
          sleeve_left: "2.49",
          sleeve_right: "2.49",
        },
      },
      "hoodie-oversized": {
        dtg: [37.23, 37.23, 37.23, 37.23, 39.23, 41.23],
        embroidery: [39.27, 39.27, 39.27, 39.27, 41.27, 43.27],
        spots: {
          embroidery_chest_left: "2.95",
          embroidery_wrist_left: "2.95",
          embroidery_wrist_right: "2.95",
          front: "5.95",
          back: "5.95",
          label_outside: "2.49",
          sleeve_left: "5.95",
          sleeve_right: "5.95",
        },
      },
      "hoodie-zip": {
        dtg: [27.49, 27.49, 27.49, 27.49, 29.49, 31.49],
        embroidery: [29.53, 29.53, 29.53, 29.53, 31.53, 33.53],
        spots: {
          front: "5.95",
          back: "5.95",
          embroidery_chest_left: "2.95",
          sleeve_left: "5.95",
          sleeve_right: "5.95",
          label_outside: "2.49",
        },
      },
      "hoodie-dyed": {
        dtg: [40.75, 40.75, 40.75, 40.75, 42.75, 44.75],
        embroidery: [42.79, 42.79, 42.79, 42.79, 44.79, 46.79],
        spots: {
          embroidery_chest_left: "2.95",
          front: "5.95",
          back: "5.95",
          sleeve_left: "5.95",
          sleeve_right: "5.95",
          label_outside: "2.49",
        },
      },
      "shorts-fleece": {
        dtg: [26.47, 26.47, 26.47, 26.47, 28.47],
        embroidery: [26.47, 26.47, 26.47, 26.47, 28.47],
        spots: {
          leg_front_left: "5.95",
          leg_front_right: "5.95",
          leg_back_left: "5.95",
          leg_back_right: "5.95",
          embroidery_corner_right: "2.95",
          embroidery_corner_left: "2.95",
        },
      },
    };
    for (const [id, figures] of Object.entries(read)) {
      const blank = houseBlank(id)!;
      const page = {
        product: {
          placements: Object.entries(figures.spots).map(([key, price]) => ({
            id: key,
            technique_key: key.startsWith("embroidery") ? "embroidery" : "dtg",
            price,
          })),
        },
        variants: blank.colors.flatMap((color) =>
          blank.sizes.map((size, index) => ({
            id: color.variants[size]!.id,
            techniques: [
              { technique_key: "dtg", price: figures.dtg[index]!.toFixed(2) },
              { technique_key: "embroidery", price: figures.embroidery[index]!.toFixed(2) },
            ],
          })),
        ),
      };
      expect(houseDrift(blank, [page, page]), id).toEqual([]);
      // A cent more anywhere is found.
      const dearer = {
        ...page,
        variants: page.variants.map((row, index) =>
          index === 0
            ? {
                ...row,
                techniques: [{ technique_key: "dtg", price: (figures.dtg[0]! + 0.01).toFixed(2) }],
              }
            : row,
        ),
      };
      expect(houseDrift(blank, [page, dearer]), id).toHaveLength(1);
    }
  });

  it("reads the hat and the beanie by their embroidery prices, the front free", () => {
    const hat = houseBlank("cap-dad")!;
    const black = { ...hat.colors[0]!, variants: { "One size": hat.colors[0]!.variants["One size"]! } };
    const page = {
      product: {
        placements: [
          { id: "embroidery_front", technique_key: "embroidery", price: "3.50" },
          { id: "embroidery_back", technique_key: "embroidery", price: "3.50" },
        ],
      },
      variants: [{ id: 7854, techniques: [{ technique_key: "embroidery", price: "17.95" }, { technique_key: "dtfilm", price: "19.95" }] }],
    };
    expect(houseDrift({ ...hat, colors: [black] }, [page])).toEqual([]);
    const pricier = { ...page, variants: [{ id: 7854, techniques: [{ technique_key: "embroidery", price: "18.00" }] }] };
    expect(houseDrift({ ...hat, colors: [black] }, [pricier])).toEqual(["cap-dad black One size (7854): ours 1795, Printful 1800"]);
  });
});

/*
 * What Printful charges for one item, as its v2 docs say: the variant price, which includes
 * one placement, plus every other chosen placement's price. The included one is the chosen
 * placement that comes first in Printful's list; never the inside label.
 */
function printfulCharge(base: number, chosen: readonly string[], order: readonly string[], prices: Record<string, number>): number {
  const included = order.find((key) => key !== "label_inside" && chosen.includes(key));
  return base + chosen.reduce((sum, key) => sum + prices[key]!, 0) - (included ? prices[included]! : 0);
}

type Read = { base: number; prices: Record<string, number> };
// v2 list prices, 2026-12-12, with no region and for North America. Printed spots only, in
// Printful's own placement order (`/v2/catalog-products/{id}`); stitched spots are left out.
const ROWS: { id: string; variant: number; order: string[]; noRegion: Read; northAmerica: Read }[] = [
  {
    id: "tee-heavy",
    variant: 15114,
    order: ["front", "back", "sleeve_left", "sleeve_right", "label_outside"],
    noRegion: { base: 1725, prices: { front: 675, back: 675, sleeve_left: 275, sleeve_right: 275, label_outside: 275 } },
    northAmerica: { base: 1975, prices: { front: 575, back: 575, sleeve_left: 275, sleeve_right: 275, label_outside: 275 } },
  },
  {
    id: "hoodie-pullover",
    variant: 10779,
    order: ["front", "back", "label_outside", "label_inside", "sleeve_left", "sleeve_right"],
    noRegion: { base: 2925, prices: { front: 675, back: 675, label_outside: 275, label_inside: 150, sleeve_left: 675, sleeve_right: 675 } },
    northAmerica: { base: 3050, prices: { front: 575, back: 575, label_outside: 275, label_inside: 125, sleeve_left: 575, sleeve_right: 575 } },
  },
  {
    id: "longsleeve-block",
    variant: 19412,
    order: ["front", "back", "sleeve_right", "sleeve_left", "label_outside"],
    noRegion: { base: 2001, prices: { front: 595, back: 595, sleeve_right: 595, sleeve_left: 595, label_outside: 249 } },
    northAmerica: { base: 2001, prices: { front: 595, back: 595, sleeve_right: 595, sleeve_left: 595, label_outside: 249 } },
  },
  {
    id: "tee-box",
    variant: 23577,
    order: ["front", "back", "label_inside", "label_outside", "sleeve_left", "sleeve_right"],
    noRegion: { base: 1780, prices: { front: 595, back: 595, label_inside: 99, label_outside: 249, sleeve_left: 249, sleeve_right: 249 } },
    northAmerica: { base: 1780, prices: { front: 595, back: 595, label_inside: 99, label_outside: 249, sleeve_left: 249, sleeve_right: 249 } },
  },
  {
    id: "hoodie-zip",
    variant: 24251,
    order: ["front", "back", "sleeve_left", "sleeve_right", "label_outside"],
    noRegion: { base: 2749, prices: { front: 595, back: 595, sleeve_left: 595, sleeve_right: 595, label_outside: 249 } },
    northAmerica: { base: 2749, prices: { front: 595, back: 595, sleeve_left: 595, sleeve_right: 595, label_outside: 249 } },
  },
  // The shorts have no front: Printful's first leg comes with the piece, and ours charges
  // every leg, as the sweatpants do. Never under, never equal.
  {
    id: "shorts-fleece",
    variant: 12444,
    order: ["leg_front_left", "leg_front_right", "leg_back_left", "leg_back_right"],
    noRegion: { base: 2647, prices: { leg_front_left: 595, leg_front_right: 595, leg_back_left: 595, leg_back_right: 595 } },
    northAmerica: { base: 2647, prices: { leg_front_left: 595, leg_front_right: 595, leg_back_left: 595, leg_back_right: 595 } },
  },
  {
    id: "tote-corner",
    variant: 10457,
    order: ["front", "back"],
    noRegion: { base: 1775, prices: { front: 675, back: 675 } },
    northAmerica: { base: 1587, prices: { front: 595, back: 595 } },
  },
];

/** Every set of a blank's printed spots with no two that clash, any size. */
function allowedSets(blank: HouseBlank): string[][] {
  const printed = blank.placements.filter((spot) => !spot.technique);
  const sets: string[][] = [];
  for (let mask = 1; mask < 1 << printed.length; mask += 1) {
    const chosen = printed.filter((_, index) => mask & (1 << index));
    if (chosen.some((a) => chosen.some((b) => a.conflicts?.includes(b.placement)))) continue;
    sets.push(chosen.map((spot) => spot.placement));
  }
  return sets;
}

describe("the house prices against what Printful charges", () => {
  const row = (id: string) => ROWS.find((item) => item.id === id)!;
  const ours = (id: string, chosen: string[]) => {
    const blank = houseBlank(id)!;
    const cents = blank.colors.flatMap((item) => Object.values(item.variants)).find((item) => item.id === row(id).variant)!.cents;
    return cents + placementExtraCents(blank, chosen);
  };
  const charge = (id: string, read: Read, chosen: string[]) => printfulCharge(read.base, chosen, row(id).order, read.prices);

  it("reproduces the worked examples", () => {
    expect(charge("tee-heavy", row("tee-heavy").noRegion, ["front"])).toBe(1725);
    expect(charge("tee-heavy", row("tee-heavy").noRegion, ["front", "back", "sleeve_left"])).toBe(2675);
    const everything = ["front", "back", "label_inside", "sleeve_left", "sleeve_right"];
    expect(charge("hoodie-pullover", row("hoodie-pullover").noRegion, everything)).toBe(5100);
    expect(charge("hoodie-pullover", row("hoodie-pullover").northAmerica, everything)).toBe(4900);
    expect(ours("hoodie-pullover", everything)).toBe(5225);
    expect(ours("hoodie-pullover", ["back"])).toBe(3725);
    expect(charge("hoodie-pullover", row("hoodie-pullover").noRegion, ["back"])).toBe(2925);
    expect(charge("tote-corner", row("tote-corner").noRegion, ["front", "back"])).toBe(2450);
    expect(ours("tote-corner", ["front", "back"])).toBe(2450);
    expect(ours("tee-box", ["front", "back", "label_inside"])).toBe(1780 + 595 + 99);
    expect(charge("tee-box", row("tee-box").noRegion, ["front", "back", "label_inside"])).toBe(
      1780 + 595 + 99,
    );
    expect(ours("hoodie-zip", ["back"])).toBe(2749 + 595);
    expect(charge("hoodie-zip", row("hoodie-zip").noRegion, ["back"])).toBe(2749);
    expect(ours("shorts-fleece", ["leg_front_left", "leg_back_left"])).toBe(2647 + 595);
    expect(ours("shorts-fleece", ["leg_front_right"])).toBe(2647);
    expect(
      charge("shorts-fleece", row("shorts-fleece").noRegion, ["leg_front_left", "leg_back_left"]),
    ).toBe(2647 + 595);
  });

  it("is never under Printful in either region, and is the higher figure of each when the front is chosen", () => {
    for (const item of ROWS) {
      const blank = houseBlank(item.id)!;
      const higher: Read = {
        base: Math.max(item.noRegion.base, item.northAmerica.base),
        prices: Object.fromEntries(item.order.map((key) => [key, Math.max(item.noRegion.prices[key]!, item.northAmerica.prices[key]!)])),
      };
      const sets = allowedSets(blank);
      expect(sets.length).toBeGreaterThan(1);
      for (const chosen of sets) {
        const label = `${item.id} ${chosen.join("+")}`;
        expect(ours(item.id, chosen), label).toBeGreaterThanOrEqual(charge(item.id, item.noRegion, chosen));
        expect(ours(item.id, chosen), label).toBeGreaterThanOrEqual(charge(item.id, item.northAmerica, chosen));
        if (chosen.includes("front")) expect(ours(item.id, chosen), label).toBe(charge(item.id, higher, chosen));
      }
    }
  });
});
