import { describe, expect, it } from "vitest";
import {
  isMixed,
  MIXED_LIVE,
  mixedExtraCents,
  STITCH_FEE_CENTS_PER_SPOT,
  stitchFeeCents,
  stitchFeeRefusal,
  stitchQuoteCents,
} from "./embroidery.ts";
import { houseBlank, placementExtraCents } from "./house-blanks.ts";
import { createSandboxProvider } from "./sandbox.ts";
import type { CatalogProduct } from "./types.ts";

describe("the stitch file fee quote", () => {
  it("is $6.50 for each stitched spot, and nothing for printed ones", () => {
    expect(STITCH_FEE_CENTS_PER_SPOT).toBe(650);
    expect(stitchQuoteCents([{ placement: "front" }, { placement: "back" }])).toBe(0);
    expect(stitchQuoteCents([{ placement: "embroidery_front" }, { placement: "embroidery_back" }])).toBe(1300);
    expect(stitchQuoteCents([{ placement: "embroidery_chest_left", technique: "embroidery" }, { placement: "front" }])).toBe(650);
  });

  it("counts a saved spot only once it has its file", () => {
    expect(
      stitchFeeCents([
        { placement: "embroidery_front", technique: "embroidery", printFileId: "f1" },
        { placement: "embroidery_back", technique: "embroidery", printFileId: null },
        { placement: "front", technique: "dtg", printFileId: "f2" },
      ]),
    ).toBe(650);
  });

  it("says the rate, and what publishing adds when the server knows", () => {
    expect(stitchFeeRefusal()).toBe(
      "This piece is stitched. Printful charges $6.50 for each stitched spot's file, once per file. Tick the box to agree it comes out of what this piece earns, then publish.",
    );
    expect(stitchFeeRefusal(1)).toContain("once per file, and publishing adds 1 new file: $6.50.");
    expect(stitchFeeRefusal(2)).toContain("once per file, and publishing adds 2 new files: $13.");
  });
});

const HOODIE = {
  placements: [
    { placement: "front", technique: "dtg" },
    { placement: "back", technique: "dtg", extraRetailCents: 1500, extraWholesaleCents: 675 },
    { placement: "embroidery_chest_left", technique: "embroidery", extraRetailCents: 800, extraWholesaleCents: 357 },
    { placement: "embroidery_wrist_left", technique: "embroidery", extraRetailCents: 800, extraWholesaleCents: 357 },
  ],
  mixedExtraRetailCents: 1500,
  mixedExtraWholesaleCents: 675,
};

describe("printed and stitched on one piece", () => {
  it("stays off in live mode until a real draft order takes one", () => {
    expect(MIXED_LIVE).toBe(false);
  });

  it("is mixed only with a stitched technique and another", () => {
    expect(isMixed(["dtg", "embroidery"])).toBe(true);
    expect(isMixed(["embroidery", "embroidery"])).toBe(false);
    expect(isMixed(["embroidery"])).toBe(false);
    expect(isMixed(["dtg"])).toBe(false);
    expect(isMixed([])).toBe(false);
  });

  it("adds the mix charge for a stitched spot beside the free printed one, and nothing otherwise", () => {
    expect(mixedExtraCents(HOODIE, ["front", "embroidery_wrist_left"], "wholesale")).toBe(675);
    expect(mixedExtraCents(HOODIE, ["front", "embroidery_wrist_left"], "retail")).toBe(1500);
    expect(mixedExtraCents(HOODIE, ["embroidery_chest_left", "embroidery_wrist_left"], "wholesale")).toBe(0);
    expect(mixedExtraCents(HOODIE, ["front", "back"], "wholesale")).toBe(0);
    // No free printed spot: a stitched piece's price pays for the back's surcharge already.
    expect(mixedExtraCents(HOODIE, ["back", "embroidery_chest_left"], "wholesale")).toBe(0);
    // A product with no charge, or none at all.
    const { mixedExtraRetailCents: _r, mixedExtraWholesaleCents: _w, ...plain } = HOODIE;
    expect(mixedExtraCents(plain, ["front", "embroidery_wrist_left"], "wholesale")).toBe(0);
    expect(mixedExtraCents(null, ["front", "embroidery_wrist_left"], "retail")).toBe(0);
    // A spot the product doesn't list is ignored, either side, unless it is a printed main spot.
    expect(mixedExtraCents(HOODIE, ["front", "embroidery_wrist_right"], "wholesale")).toBe(0);
    expect(mixedExtraCents(HOODIE, ["front", "embroidery_wrist_left", "pocket"], "wholesale")).toBe(675);
    expect(mixedExtraCents(HOODIE, ["back", "pocket", "embroidery_chest_left"], "wholesale")).toBe(0);
    expect(mixedExtraCents(HOODIE, ["embroidery_wrist_right", "back", "embroidery_wrist_left"], "wholesale")).toBe(0);
    // An older piece's main spot the product no longer lists is printed free, so it pays the charge beside a wrist.
    expect(mixedExtraCents(HOODIE, ["front_large", "embroidery_wrist_left"], "wholesale")).toBe(675);
    expect(mixedExtraCents(HOODIE, ["front_large", "embroidery_wrist_left"], "retail")).toBe(1500);
    expect(mixedExtraCents(HOODIE, ["front_large", "back"], "wholesale")).toBe(0);
  });

  it("never prices a mixed top below either reading of Printful's price", async () => {
    // Printful, 2026-12-12 (v2 /prices, discounted): the variant where embroidery costs the most
    // over DTG on each top, the front at its v2 price, and a stitched spot at its v2 price.
    // Reading A: a DTG item, the first printed spot free, every other spot at its v2 price.
    // Reading B: a stitched item, one stitched spot free, every printed spot paid, the front at
    // v2 and the rest at the hand list.
    const printful: Record<number, { dtg: number; embroidery: number; front: number; stitch: number; spot: Record<string, number> }> = {
      380: { dtg: 2877, embroidery: 3234, front: 650, stitch: 325, spot: { back: 650 } },
      411: { dtg: 2095, embroidery: 2325, front: 650, stitch: 325, spot: { back: 650 } },
      586: { dtg: 1243, embroidery: 1519, front: 650, stitch: 325, spot: { back: 650 } },
      753: { dtg: 2035, embroidery: 2212, front: 553, stitch: 274, spot: { back: 553 } },
    };
    const cases: [number, string[]][] = [
      [380, ["front", "embroidery_wrist_left"]],
      [380, ["back", "embroidery_wrist_left", "embroidery_chest_left"]],
      [380, ["front", "back", "embroidery_wrist_right"]],
      [411, ["front", "embroidery_wrist_left"]],
      [586, ["back", "embroidery_chest_left"]],
      [753, ["back", "embroidery_chest_left"]],
    ];
    const provider = createSandboxProvider();
    const ids: Record<number, string> = { 380: "hoodie-pullover", 411: "crew-sweat", 586: "tee-heavy", 753: "longsleeve-block" };
    for (const [id, spots] of cases) {
      const top = printful[id]!;
      const blank = houseBlank(ids[id]!)!;
      const product: CatalogProduct = await provider.getProduct(ids[id]!);
      const ours = top.dtg + placementExtraCents(blank, spots) + mixedExtraCents(product, spots, "wholesale");
      const printed = spots.filter((key) => !key.startsWith("embroidery_"));
      const stitched = spots.filter((key) => key.startsWith("embroidery_"));
      const readingA = top.dtg + printed.slice(1).reduce((sum, key) => sum + (top.spot[key] ?? 0), 0) + stitched.length * top.stitch;
      const readingB =
        top.embroidery +
        printed.reduce((sum, key) => sum + (key === "front" ? top.front : placementExtraCents(blank, [key])), 0) +
        (stitched.length - 1) * top.stitch;
      expect(ours, `${id} ${spots.join(" + ")} under A`).toBeGreaterThanOrEqual(readingA);
      expect(ours, `${id} ${spots.join(" + ")} under B`).toBeGreaterThanOrEqual(readingB);
    }
  });
  it("never prices the box tee, the new hoodies or the shorts below either reading when mixed", async () => {
    // Printful, 2026-12-12 (v2 /prices, list): the S-XL DTG and embroidery bases, the front's
    // price, and a stitched spot's price. The same readings as above.
    const printful: Record<
      string,
      { dtg: number; embroidery: number; front: number; stitch: number }
    > = {
      "hoodie-oversized": { dtg: 3723, embroidery: 3927, front: 595, stitch: 295 },
      "tee-box": { dtg: 1780, embroidery: 1988, front: 595, stitch: 295 },
      "hoodie-zip": { dtg: 2749, embroidery: 2953, front: 595, stitch: 295 },
      "hoodie-dyed": { dtg: 4075, embroidery: 4279, front: 595, stitch: 295 },
      "shorts-fleece": { dtg: 2647, embroidery: 2647, front: 595, stitch: 295 },
    };
    const cases: [string, string[], number][] = [
      // ours: the base, the spots' surcharges, and the mix charge when the free front is stitched beside.
      ["hoodie-oversized", ["front", "embroidery_wrist_left"], 4613],
      ["tee-box", ["back", "embroidery_chest_left"], 2670],
      ["hoodie-zip", ["back", "embroidery_chest_left"], 3639],
      ["hoodie-dyed", ["sleeve_left", "embroidery_chest_left"], 4965],
      ["shorts-fleece", ["leg_back_left", "embroidery_corner_left"], 3537],
    ];
    const provider = createSandboxProvider();
    for (const [id, spots, expected] of cases) {
      const top = printful[id]!;
      const blank = houseBlank(id)!;
      const product = await provider.getProduct(id);
      const ours =
        top.dtg + placementExtraCents(blank, spots) + mixedExtraCents(product, spots, "wholesale");
      expect(ours, id).toBe(expected);
      const printed = spots.filter((key) => !key.startsWith("embroidery_"));
      const stitched = spots.filter((key) => key.startsWith("embroidery_"));
      const readingA =
        top.dtg +
        printed.slice(1).reduce((sum, key) => sum + placementExtraCents(blank, [key]), 0) +
        stitched.length * top.stitch;
      const readingB =
        top.embroidery +
        printed.reduce(
          (sum, key) => sum + (key === "front" ? top.front : placementExtraCents(blank, [key])),
          0,
        ) +
        (stitched.length - 1) * top.stitch;
      expect(ours, `${id} ${spots.join(" + ")} under A`).toBeGreaterThanOrEqual(readingA);
      expect(ours, `${id} ${spots.join(" + ")} under B`).toBeGreaterThanOrEqual(readingB);
    }
  });
});
