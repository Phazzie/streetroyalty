import { describe, expect, it } from "vitest";
import {
  classifyProduct,
  DETAIL_VERSION,
  dtgSpots,
  groupFor,
  higherPriceRead,
  pricePaths,
  pricedSummary,
  readAvailability,
  readPrices,
  readVariants,
  REASONS,
  retailFromCents,
  shapeForGroup,
  sameSize,
  sizeRange,
  sortSizes,
  spotTitle,
} from "./catalog-rules.ts";
import { catalogAvailability, catalogPrices, catalogProduct, catalogVariants } from "../../test/fixtures/printful-catalog.ts";

describe("the rules a piece's details are read under", () => {
  it("are on version 6, so the sync reads the five new house pieces' stitched areas and prices", () => {
    expect(DETAIL_VERSION).toBe(7);
  });
});

describe("which group a Printful product belongs to", () => {
  it.each([
    ["T-SHIRT", "Unisex Staple T-Shirt", "tees"],
    ["HOODIE", "Unisex Premium Pullover Hoodie", "hoodies"],
    ["SWEATSHIRT", "Unisex Crew Neck Sweatshirt", "sweatshirts"],
    ["", "Unisex Fleece Sweatpants", "bottoms"],
    ["", "Men's Long Sleeve Shirt", "long-sleeves"],
    ["", "Unisex Tank Top", "tanks"],
    ["", "Youth Heavy Blend Hoodie", "kids"],
    ["", "Baby Short Sleeve One Piece", "kids"],
    ["", "Large Organic Tote Bag", "bags"],
    ["", "Unisex Windbreaker Jacket", "jackets"],
    ["", "Distressed Dad Hat", "hats"],
    ["", "Women's Crop Top", "tees"],
    ["T-SHIRT", "Unisex Staple T-Shirt | Bella + Canvas 3001", "tees"],
    ["HOODIE", "Unisex Sponge Fleece Hoodie | Bella+Canvas 3719", "hoodies"],
    ["", "Large Canvas Tote", "bags"],
  ])("%s %s is %s", (type, name, group) => {
    expect(groupFor(type, name)).toBe(group);
  });

  it("is nothing for things that are not clothing or bags", () => {
    expect(groupFor("MUG", "White Glossy Mug")).toBeNull();
    expect(groupFor("POSTER", "Enhanced Matte Paper Poster")).toBeNull();
    expect(groupFor("", "Sweatshirt Blanket")).toBeNull();
    expect(groupFor("", "Pet Hoodie")).toBeNull();
    expect(groupFor("", "Ankle Socks")).toBeNull();
    expect(groupFor("CANVAS", "Canvas (in)")).toBeNull();
    // An all-over hoodie is clothing; it is left out later, for how it is printed.
    expect(groupFor("", "All-Over Print Hoodie")).toBe("hoodies");
  });

  it("draws each group as a garment the sandbox knows", () => {
    expect(shapeForGroup("hoodies")).toBe("hoodie");
    expect(shapeForGroup("bottoms")).toBe("jogger");
    expect(shapeForGroup("tanks")).toBe("tee");
    expect(shapeForGroup("long-sleeves")).toBe("longsleeve");
    expect(shapeForGroup("sweatshirts")).toBe("crew");
    expect(shapeForGroup("jackets")).toBe("trackjacket");
    expect(shapeForGroup("bags")).toBe("tote");
    expect(shapeForGroup("hats")).toBe("hat");
  });
});

describe("the spots the studio can print", () => {
  it("keeps DTG picture spots, skips labels, embroidery and a spot that clashes with one taken", () => {
    const spots = dtgSpots(catalogProduct(71) as unknown as Record<string, unknown>);
    expect(spots.map((spot) => spot.placement)).toEqual(["front", "back", "sleeve_left"]);
    expect(spots[2]?.title).toBe("Left sleeve");
  });

  it("never offers Printful's mockup placement, which only draws mockups", () => {
    const raw = catalogProduct(438, { placements: [{ placement: "mockup", technique: "dtg", layers: [{ type: "file" }] }] });
    expect(dtgSpots(raw as unknown as Record<string, unknown>)).toEqual([]);
    expect(classifyProduct(raw)).toMatchObject({ printable: false, reason: REASONS.noSpots });
  });

  it("names a spot it has no title for", () => {
    expect(spotTitle("pocket_area")).toBe("Pocket");
    expect(spotTitle("lower_hem")).toBe("Lower hem");
    expect(spotTitle("")).toBe("Print");
  });
});

describe("deciding a product", () => {
  it("shows a DTG tee with its spots, colours and sizes", () => {
    const verdict = classifyProduct(catalogProduct(71));
    expect(verdict).toMatchObject({ id: "71", printable: true, reason: "" });
    expect(verdict?.summary).toMatchObject({
      group: "tees",
      brand: "Bella + Canvas",
      sizes: ["S", "M"],
      colors: [
        { name: "Black", hex: "#0c0c0c" },
        { name: "White", hex: "#ffffff" },
      ],
    });
  });

  it.each([
    [catalogProduct(1, { is_discontinued: true }), REASONS.discontinued],
    [catalogProduct(2, { type: "MUG", name: "White Glossy Mug" }), REASONS.notClothing],
    [catalogProduct(3, { techniques: [{ key: "sublimation" }], name: "All-Over Print Hoodie" }), REASONS.allOver],
    [catalogProduct(4, { techniques: [{ key: "cut_sew" }] }), REASONS.allOver],
    [catalogProduct(5, { techniques: [{ key: "embroidery" }], name: "Dad Hat" }), REASONS.embroidery],
    [catalogProduct(6, { techniques: [{ key: "dtfilm" }] }), REASONS.otherTechnique],
    [catalogProduct(7, { placements: [{ placement: "label_inside", technique: "dtg" }] }), REASONS.noSpots],
    [catalogProduct(9, { techniques: [{ key: "sublimation" }], name: "All-Over Print Sports Bra", type: "" }), REASONS.allOver],
    [catalogProduct(10, { techniques: [{ key: "cut-sew" }], name: "Rash Guard", type: "" }), REASONS.allOver],
    [catalogProduct(11, { techniques: [{ key: "embroidery" }], name: "Unisex Apron", type: "" }), REASONS.embroidery],
    [catalogProduct(12, { techniques: [{ key: "sublimation" }], name: "White Glossy Mug", type: "MUG" }), REASONS.notClothing],
    [catalogProduct(8, { placements: [{ placement: "front", technique: "dtg", layers: [{ type: "text" }] }] }), REASONS.noSpots],
  ])("leaves out %#: %s", (raw, reason) => {
    const verdict = classifyProduct(raw);
    expect(verdict).toMatchObject({ printable: false, reason, summary: null });
  });

  it("skips anything that is not a product", () => {
    expect(classifyProduct(null)).toBeNull();
    expect(classifyProduct({ name: "no id" })).toBeNull();
    expect(classifyProduct([1, 2])).toBeNull();
  });
});

describe("prices and variants", () => {
  const summary = classifyProduct(catalogProduct(71))!.summary!;
  const prices = readPrices(catalogPrices(71, [12.5, 12.5, 13.5, 14]).data);
  const variants = readVariants(catalogVariants(71).data, prices, summary.spots);

  it("reads the DTG price of each variant and each spot's surcharge, ignoring embroidery", () => {
    expect(prices.variants.get("7101")).toBe(1250);
    expect(prices.variants.get("7104")).toBe(1400);
    expect(prices.spots.get("back")).toBe(595);
    expect(prices.spots.has("embroidery_chest_left")).toBe(false);
    expect(prices.titles.get("back")).toBe("Back");
  });

  it("reads Printful's list price, not the discounted one, for variants and spots alike", () => {
    const listed = readPrices({
      product: {
        placements: [
          { id: "back", technique_key: "dtg", price: "6.75", discounted_price: "6.50" },
          { id: "embroidery_chest_left", technique_key: "embroidery", price: "3.50", discounted_price: "3.25" },
        ],
      },
      variants: [
        {
          id: 15114,
          techniques: [
            { technique_key: "dtg", price: "17.25", discounted_price: "14.75" },
            { technique_key: "embroidery", price: "19.95", discounted_price: "16.95" },
          ],
        },
        { id: 15115, techniques: [{ technique_key: "dtg", discounted_price: "15.60" }] },
      ],
    });
    expect(listed.variants.get("15114")).toBe(1725);
    expect(listed.spots.get("back")).toBe(675);
    expect(listed.stitchVariants.get("15114")).toBe(1995);
    expect(listed.stitchSpots.get("embroidery_chest_left")).toBe(350);
    // Only a discounted figure: that one.
    expect(listed.variants.get("15115")).toBe(1560);
  });

  it("keeps embroidery prices in their own maps, for a house top's stitched spots", () => {
    expect(prices.stitchSpots.get("embroidery_chest_left")).toBe(395);
    expect(prices.stitchVariants.get("7101")).toBe(1550);
    expect(prices.stitchVariants.get("7104")).toBe(1700);
    // The DTG maps hold no embroidery.
    expect([...prices.spots.keys()]).toEqual(["front", "back", "sleeve_left"]);
    expect(prices.variants.get("7101")).toBe(1250);
  });

  it("keeps a house top's stitched areas after the spots and labels, with each variant's embroidery price", () => {
    const data = catalogVariants(71).data.map((row) => ({
      ...row,
      placement_dimensions: [
        { placement: "embroidery_chest_left", width: 4, height: 4 },
        ...row.placement_dimensions,
        { placement: "label_outside", width: 3, height: 3 },
      ],
    }));
    const read = readVariants(data, prices, summary.spots, ["embroidery_chest_left", "embroidery_wrist_left"]);
    expect(read[0]?.areas.map((area) => area.placement)).toEqual(["front", "back", "sleeve_left", "label_outside", "embroidery_chest_left"]);
    expect(read[0]?.areas.at(-1)).toEqual({ placement: "embroidery_chest_left", widthIn: 4, heightIn: 4 });
    expect(read.map((variant) => variant.stitchCents)).toEqual([1550, 1550, 1650, 1700]);
    for (const [index, variant] of read.entries()) expect(variant.areas[0]).toEqual(variants[index]?.areas[0]);
    // Without stitched spots nothing changes: no area, no price.
    expect(readVariants(data, prices, summary.spots).every((variant) => variant.stitchCents === undefined)).toBe(true);
    expect(readVariants(data, prices, summary.spots, [])).toEqual(readVariants(data, prices, summary.spots));
    expect(pricedSummary(summary, prices, read)).toEqual(pricedSummary(summary, prices, readVariants(data, prices, summary.spots)));
  });

  it("keeps each variant's print areas for the studio's spots only", () => {
    expect(variants).toHaveLength(4);
    expect(variants[0]).toMatchObject({ id: "7101", size: "S", color: "Black", hex: "#0c0c0c", cents: 1250 });
    expect(variants[0]?.areas.map((area) => area.placement)).toEqual(["front", "back", "sleeve_left"]);
  });

  it("keeps the neck label areas after the spots' areas, the smallest of a repeated one, and changes nothing else", () => {
    // Printful sends the labels first on some products, and the inside label five times.
    const data = catalogVariants(71).data.map((row) => ({
      ...row,
      placement_dimensions: [
        { placement: "label_inside", width: 2.5, height: 2.5 },
        { placement: "label_outside", width: 3, height: 3 },
        { placement: "label_inside", width: 2.5, height: 0.94 },
        ...row.placement_dimensions,
        { placement: "label_inside", width: 2.5, height: 2.5 },
        { placement: "label_inside_dtf", width: 2.5, height: 0.94 },
      ],
    }));
    const read = readVariants(data, prices, summary.spots);
    expect(read[0]?.areas).toEqual([
      { placement: "front", widthIn: 12, heightIn: 16 },
      { placement: "back", widthIn: 12, heightIn: 16 },
      { placement: "sleeve_left", widthIn: 3.5, heightIn: 3.5 },
      { placement: "label_inside", widthIn: 2.5, heightIn: 0.94 },
      { placement: "label_outside", widthIn: 3, heightIn: 3 },
    ]);
    for (const [index, variant] of read.entries()) expect(variant.areas[0]).toEqual(variants[index]?.areas[0]);
    // A label area never makes a spot, so the summary is the same as without it.
    expect(pricedSummary(summary, prices, read)).toEqual(pricedSummary(summary, prices, variants));
  });

  it("drops a variant Printful gives no DTG price for", () => {
    const partial = readPrices(catalogPrices(71, [12.5]).data);
    expect(readVariants(catalogVariants(71).data, partial, summary.spots).map((item) => item.id)).toEqual(["7101"]);
  });

  it("puts the surcharges and the starting price on the summary", () => {
    const priced = pricedSummary(summary, prices, variants);
    expect(priced.fromCents).toBe(1250);
    expect(priced.spots).toEqual([
      { placement: "front", title: "Front" },
      { placement: "back", title: "Back", extraCents: 595 },
      { placement: "sleeve_left", title: "Left sleeve", extraCents: 249 },
    ]);
    expect(retailFromCents(priced, 2.2)).toBe(2800);
    expect(retailFromCents({}, 2.2)).toBeNull();
  });

  it("counts the front as the print the variant price pays for when every spot has a price", () => {
    const every = { ...prices, spots: new Map([["front", 595], ["back", 595], ["sleeve_left", 249]]) };
    expect(pricedSummary(summary, every, variants).spots).toEqual([
      { placement: "front", title: "Front" },
      { placement: "back", title: "Back", extraCents: 595 },
      { placement: "sleeve_left", title: "Left sleeve", extraCents: 249 },
    ]);
    const noFront = { ...summary, spots: summary.spots.filter((spot) => spot.placement !== "front") };
    expect(pricedSummary(noFront, every, variants).spots).toEqual([
      { placement: "back", title: "Back" },
      { placement: "sleeve_left", title: "Left sleeve", extraCents: 249 },
    ]);
  });

  it("drops a spot no variant gives a print size for, so nothing is charged for a spot that can't print", () => {
    const withPocket = { ...summary, spots: [...summary.spots, { placement: "pocket", title: "Pocket" }] };
    const pricey = { ...prices, spots: new Map([...prices.spots, ["pocket", 300]]) };
    const priced = pricedSummary(withPocket, pricey, variants);
    expect(priced.spots.map((spot) => spot.placement)).toEqual(["front", "back", "sleeve_left"]);
    expect(pricedSummary(summary, prices, []).spots).toEqual([]);
  });

  it("keeps only variants Printful can print by DTG in the USA today", () => {
    const stock = readAvailability(catalogAvailability(71, { 7102: "out of stock", 7103: "not fulfillable" }).data);
    expect([...stock]).toEqual(["7101", "7104"]);
    // No DTG entry at all is not sellable either.
    expect(
      readAvailability([
        { catalog_variant_id: 1, techniques: [{ technique: "embroidery", selling_regions: [{ name: "usa", availability: "in stock" }] }] },
        { catalog_variant_id: 2, techniques: [{ technique: "dtg", selling_regions: [] }] },
        { techniques: [] },
        null,
      ]).size,
    ).toBe(0);
    expect(readAvailability(null).size).toBe(0);
  });

  it("reads another technique's stock when asked", () => {
    const list = [
      { catalog_variant_id: 1, techniques: [{ technique: "embroidery", selling_regions: [{ name: "usa", availability: "in stock" }] }] },
      { catalog_variant_id: 2, techniques: [{ technique: "dtg", selling_regions: [{ name: "usa", availability: "in stock" }] }] },
    ];
    expect([...readAvailability(list, "embroidery")]).toEqual(["1"]);
    expect([...readAvailability(list)]).toEqual(["2"]);
    expect(
      readAvailability(
        [
          {
            catalog_variant_id: 3,
            techniques: [
              {
                technique: "embroidery",
                selling_regions: [
                  { name: "europe", availability: "in stock" },
                  { name: "usa", availability: "out of stock" },
                ],
              },
            ],
          },
        ],
        "embroidery",
      ).size,
    ).toBe(0);
  });

  it("reads nothing from a shape it doesn't know", () => {
    expect(readPrices(null).variants.size).toBe(0);
    expect(readVariants({ nope: true }, prices, summary.spots)).toEqual([]);
  });

  it("leaves the hex empty when Printful gives none, and the summary still draws the colour", () => {
    const data = catalogVariants(71).data.map((row) => (row.id === 7101 ? { ...row, color_code: undefined } : row));
    const read = readVariants(data, prices, summary.spots);
    expect(read.find((item) => item.id === "7101")?.hex).toBe("");
    const priced = pricedSummary(summary, prices, read.filter((item) => item.color === "Black" && item.hex === ""));
    expect(priced.colors).toEqual([{ name: "Black", hex: "#111111" }]);
  });

  it("knows two names for one size", () => {
    expect(sameSize("XXL", "2XL")).toBe(true);
    expect(sameSize("xxxl", "3XL")).toBe(true);
    expect(sameSize("One size", "one size")).toBe(true);
    expect(sameSize("XL", "2XL")).toBe(false);
    expect(sameSize("30", "32")).toBe(false);
  });

  it("says a size range plainly", () => {
    expect(sizeRange(["S", "M", "L", "3XL"])).toBe("S to 3XL");
    expect(sizeRange(["One size"])).toBe("One size");
    expect(sizeRange([])).toBe("");
  });

  it("reads a size range low to high, whatever order Printful lists the sizes in", () => {
    expect(sizeRange(["4XL", "XL", "S", "M"])).toBe("S to 4XL");
    expect(sizeRange(["XS", "2XL"])).toBe("XS to 2XL");
    expect(sizeRange(["XXL", "M"])).toBe("M to XXL");
    expect(sizeRange(["One size"])).toBe("One size");
  });

  it("sorts garment sizes and leaves other labels in their order", () => {
    expect(sortSizes(["2XL", "XXS", "5XL", "m", "XS", "L", "3XL", "S", "XL", "4XL"])).toEqual([
      "XXS", "XS", "S", "m", "L", "XL", "2XL", "3XL", "4XL", "5XL",
    ]);
    expect(sortSizes(["XXL", "XL", "XXXL"])).toEqual(["XL", "XXL", "XXXL"]);
    expect(sortSizes(["15oz", "11oz"])).toEqual(["15oz", "11oz"]);
    expect(sortSizes(["32", "30", "34"])).toEqual(["32", "30", "34"]);
    expect(sortSizes(["One size"])).toEqual(["One size"]);
  });
});

describe("prices read more than one way", () => {
  // GET /v2/catalog-products/586/prices, read 2026-12-12 with no region and for North America, trimmed.
  const noRegion = {
    currency: "USD",
    product: {
      id: 586,
      placements: [
        { id: "front", technique_key: "dtg", price: "6.75", discounted_price: "6.50" },
        { id: "back", technique_key: "dtg", price: "6.75", discounted_price: "6.50" },
        { id: "embroidery_chest_left", technique_key: "embroidery", price: "3.50", discounted_price: "3.25" },
      ],
    },
    variants: [
      {
        id: 15114,
        techniques: [
          { technique_key: "dtg", price: "17.25", discounted_price: "14.75" },
          { technique_key: "embroidery", price: "19.95", discounted_price: "16.95" },
        ],
      },
    ],
  };
  const northAmerica = {
    currency: "USD",
    product: {
      id: 586,
      placements: [
        { id: "front", technique_key: "dtg", price: "5.75", discounted_price: "5.50" },
        { id: "back", technique_key: "dtg", price: "5.75", discounted_price: "5.50" },
        { id: "embroidery_chest_left", technique_key: "embroidery", price: "2.95", discounted_price: "2.75" },
      ],
    },
    variants: [
      {
        id: 15114,
        techniques: [
          { technique_key: "dtg", price: "19.75", discounted_price: "16.50" },
          { technique_key: "embroidery", price: "20.25", discounted_price: "18.50" },
        ],
      },
    ],
  };

  it("keeps the higher list price of each variant and each spot", () => {
    const prices = readPrices(higherPriceRead([noRegion, northAmerica]));
    expect(prices.variants.get("15114")).toBe(1975);
    expect(prices.stitchVariants.get("15114")).toBe(2025);
    expect(prices.spots.get("back")).toBe(675);
    expect(prices.stitchSpots.get("embroidery_chest_left")).toBe(350);
    // The order of the reads doesn't matter.
    expect(readPrices(higherPriceRead([northAmerica, noRegion]))).toEqual(prices);
  });

  it("joins pages of variants into one read", () => {
    const second = { ...noRegion, variants: [{ id: 17497, techniques: [{ technique_key: "dtg", price: "21.95" }] }] };
    const prices = readPrices(higherPriceRead([noRegion, second]));
    expect([...prices.variants.entries()]).toEqual([
      ["15114", 1725],
      ["17497", 2195],
    ]);
    expect(higherPriceRead([noRegion, second])).toMatchObject({ currency: "USD", product: { id: 586 } });
  });

  it("reads nothing as nothing", () => {
    expect(higherPriceRead([])).toBeNull();
    expect(higherPriceRead([null, "nope", [1]])).toBeNull();
    expect(readPrices(higherPriceRead([{ variants: [{ id: 1 }, { techniques: [] }, "x"] }])).variants.size).toBe(0);
  });

  it("asks Printful for the no-region price and the North America one", () => {
    expect(pricePaths("586")).toEqual([
      "/v2/catalog-products/586/prices?currency=USD",
      "/v2/catalog-products/586/prices?currency=USD&selling_region_name=north_america",
    ]);
  });
});
