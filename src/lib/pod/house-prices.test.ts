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
