/**
 * The regular (placement-printed) pieces the studio sells. Each one is a real
 * Printful catalog product, read from the public v1 API on 2026-11-26:
 * `GET https://api.printful.com/products/{id}` gives the variant ids, colour
 * hexes and stock below.
 *
 * Prices are Printful's v2 list prices from `/v2/catalog-products/{id}/prices`, read
 * 2026-12-12: list, not discounted, as a discounted price carries store discounts this store
 * may not have. Printful prices by selling region and which one bills a US order isn't known
 * yet, so each figure is the higher of the no-region and North America reads, and never lower
 * than the figure it replaced. The variant price includes the front; each other spot adds its
 * own price. house-prices.ts checks them against Printful.
 *
 * The sandbox serves these same products, colours and sizes, so a piece built
 * in sandbox is the piece Printful makes once the shop goes live. Sandbox ids
 * (`tee-heavy`, …) stay as they were so saved designs and carts still open.
 *
 * The tops print by DTG. The neck labels are DTG from one flat file like any other spot,
 * so the tops Printful prints them on list them. A stitched spot (the left chest, the
 * wrists, the hat and the beanie) takes the same flat file: Printful turns it into thread.
 * DTF needs another kind of file, so it is left out. A top can be printed and stitched at once
 * (Printful: "Print and stitch on a single product"), except a stitched left chest over a
 * printed front; live mode waits for `MIXED_LIVE`. Print sizes are Printful's own, from
 * `/v2/catalog-products/{id}/catalog-variants`; the stitched spots' surcharges are the
 * larger of Printful's placement price and, on a top, the most its embroidery base costs
 * over its DTG base (read 2026-12-12).
 */
import { STITCHED } from "./embroidery.ts";
import { PRINT_DPI, type PrintArea } from "./types.ts";

export type HouseColor = {
  code: string;
  name: string;
  hex: string;
  /** Printful catalog variant id per size label, and whether Printful had it in stock. */
  variants: Record<string, { id: number; cents: number; inStock: boolean }>;
};

export type HousePlacement = {
  placement: string;
  title: string;
  /** Printful's wholesale surcharge for printing this spot, in cents. */
  extraCents: number;
  /**
   * Print area the sandbox shows, Printful's own size. In live mode the studio
   * reads the sizes from Printful instead of from here.
   */
  widthIn: number;
  heightIn: number;
  /** Spots Printful prints only one of, with this one. Absent means none. */
  conflicts?: string[];
  /** Set on a stitched spot. Absent means the blank's own technique. */
  technique?: typeof STITCHED;
};

export type HouseBlank = {
  /** Sandbox product id. Saved designs use it. */
  id: string;
  printfulId: number;
  name: string;
  model: string;
  type: string;
  description: string;
  technique: "dtg" | typeof STITCHED;
  placements: HousePlacement[];
  sizes: string[];
  colors: HouseColor[];
  shape:
    | "tee"
    | "hoodie"
    | "hoodienocords"
    | "ziphoodie"
    | "crew"
    | "tote"
    | "joggers"
    | "shorts"
    | "hat"
    | "beanie"
    | "snapback"
    | "trucker"
    | "bucket";
  /**
   * What a piece both printed and stitched adds, in cents: Printful's v2 list price of the
   * front, read 2026-12-12. Only on a piece with printed and stitched spots.
   */
  mixCents?: number;
};

type Row = [size: string, id: number, dollars: number, inStock?: 0 | 1];

function color(code: string, name: string, hex: string, rows: Row[]): HouseColor {
  return {
    code,
    name,
    hex,
    variants: Object.fromEntries(
      rows.map(([size, id, dollars, inStock = 1]) => [
        size,
        { id, cents: Math.round(dollars * 100), inStock: inStock === 1 },
      ]),
    ),
  };
}

function spot(
  placement: string,
  title: string,
  extraDollars: number,
  widthIn: number,
  heightIn: number,
  conflicts: string[] = [],
): HousePlacement {
  return {
    placement,
    title,
    extraCents: Math.round(extraDollars * 100),
    widthIn,
    heightIn,
    ...(conflicts.length > 0 ? { conflicts } : {}),
  };
}

// Printful prints the back or the outside label (it sits just under the back collar), and
// the inside or the outside label, never both of a pair. A label's print size is Printful's
// for that piece; most tops share the one given here.
// Each top gets its own copies, so no two pieces share a spot or its list.
const backSpot = (dollars: number) => spot("back", "Back", dollars, 12, 16, ["label_outside"]);
const insideLabel = (dollars: number, widthIn = 2.5, heightIn = 0.94) =>
  spot("label_inside", "Inside label", dollars, widthIn, heightIn, ["label_outside"]);
const outsideLabel = (withInside: boolean, dollars: number, widthIn = 3, heightIn = 3) =>
  spot("label_outside", "Outside label", dollars, widthIn, heightIn, withInside ? ["back", "label_inside"] : ["back"]);

const stitch = (placement: string, title: string, extraDollars: number, widthIn: number, heightIn: number, conflicts?: string[]): HousePlacement => ({
  ...spot(placement, title, extraDollars, widthIn, heightIn, conflicts),
  technique: STITCHED,
});
// Our rule, not Printful's: the stitched chest sits inside the printed front, and Printful
// warns against stitching over heavy ink.
const chestLeft = (extraDollars: number) => stitch("embroidery_chest_left", "Left chest (stitched)", extraDollars, 4, 4, ["front"]);
// Printful stitches a wrist or prints the sleeves, never both.
const wrists = (extraDollars: number) => [
  stitch("embroidery_wrist_left", "Left wrist (stitched)", extraDollars, 2, 3, ["sleeve_left", "sleeve_right"]),
  stitch("embroidery_wrist_right", "Right wrist (stitched)", extraDollars, 2, 3, ["sleeve_left", "sleeve_right"]),
];

/** Every list two-way: a spot lists each spot that lists it. */
function twoWay(blank: HouseBlank): HouseBlank {
  const placements = blank.placements.map((item) => {
    const { conflicts: own = [], ...rest } = item;
    const conflicts = blank.placements
      .filter((other) => other !== item && (own.includes(other.placement) || Boolean(other.conflicts?.includes(item.placement))))
      .map((other) => other.placement);
    return conflicts.length > 0 ? { ...rest, conflicts } : rest;
  });
  return { ...blank, placements };
}

/**
 * Each spot's list of the blank's spots of the other technique: what keeps a piece printed or
 * stitched, never both, where mixing isn't offered (live, until `MIXED_LIVE`).
 */
export function techniqueClashes(blank: HouseBlank): Record<string, string[]> {
  const kind = (item: HousePlacement) => item.technique ?? blank.technique;
  return Object.fromEntries(
    blank.placements.map((item) => [
      item.placement,
      blank.placements.filter((other) => kind(other) !== kind(item)).map((other) => other.placement),
    ]),
  );
}

/** One size, one variant per colour. */
const oneSize = (code: string, name: string, hex: string, id: number, dollars: number) =>
  color(code, name, hex, [["One size", id, dollars]]);

/** Prices by size, the same across a product's colours. */
function sized(ids: number[], sizes: string[], prices: number[], stock: (0 | 1)[] = []): Row[] {
  return sizes.map((size, index) => [size, ids[index]!, prices[index]!, stock[index] ?? 1]);
}

const TEE_SIZES = ["S", "M", "L", "XL", "2XL", "3XL", "4XL"];
// Printful prices some colours apart from the rest.
const TEE_PRICES = [19.75, 19.75, 19.75, 19.75, 21.25, 20.5, 21.95];
const TEE_PRICES_VIOLET = [19.75, 19.75, 19.75, 19.75, 21.25, 22.5, 23.95];
const TEE_PRICES_IVORY = [19.75, 19.75, 19.75, 19.75, 21.25, 20.25, 21.95];
const TEE_PRICES_PASTEL = [17.25, 17.25, 17.25, 17.25, 18.75, 20.25, 21.75];
const HOODIE_SIZES = ["S", "M", "L", "XL", "2XL", "3XL"];
const HOODIE_PRICES_BLACK = [30.5, 30.5, 30.5, 30.5, 31.75, 33.25];
const HOODIE_PRICES_WHITE = [30.5, 30.5, 30.5, 30.5, 31.75, 31.84];
const HOODIE_PRICES = [27.84, 27.84, 27.84, 27.84, 29.84, 31.84];
const CREW_PRICES_BLACK = [27.25, 27.25, 26.75, 27.25, 28.75, 28.53];
const CREW_PRICES_WHITE = [27.25, 27.25, 27.25, 27.25, 28.75, 28.53];
const CREW_PRICES = [24.53, 24.53, 24.53, 24.53, 26.53, 28.53];
const LONG_PRICES = [20.01, 20.01, 20.01, 20.01, 22.01, 24.01];
const PANTS_SIZES = ["XS", "S", "M", "L", "XL", "2XL"];
const PANTS_PRICES = [29.98, 29.98, 29.98, 29.98, 29.98, 31.98];
const BOX_PRICES = [17.8, 17.8, 17.8, 17.8, 19.8, 21.8, 23.8];
const OVERSIZED_PRICES = [37.23, 37.23, 37.23, 37.23, 39.23, 41.23];
const ZIP_PRICES = [27.49, 27.49, 27.49, 27.49, 29.49, 31.49];
const DYED_PRICES = [40.75, 40.75, 40.75, 40.75, 42.75, 44.75];
const SHORTS_SIZES = ["S", "M", "L", "XL", "2XL"];
const SHORTS_PRICES = [26.47, 26.47, 26.47, 26.47, 28.47];

/** A hoodie's printed spots, each one's list price, and the stitched left chest. */
const hoodieSpots = (frontIn: number, label: [number, number]) => [
  spot("front", "Front", 0, frontIn, frontIn),
  backSpot(5.95),
  spot("sleeve_left", "Left sleeve", 5.95, 3, 12),
  spot("sleeve_right", "Right sleeve", 5.95, 3, 12),
  outsideLabel(false, 2.49, ...label),
  chestLeft(2.95),
];

export const HOUSE_BLANKS: readonly HouseBlank[] = ([
  {
    id: "tee-heavy",
    printfulId: 586,
    name: "Heavyweight Tee",
    model: "Comfort Colors 1717",
    type: "T-Shirt",
    description:
      "Garment-dyed heavyweight tee, 100% ring-spun cotton, relaxed fit. Prints on the front, the back and both sleeves.",
    technique: "dtg",
    placements: [
      spot("front", "Front", 0, 12, 16),
      backSpot(6.75),
      spot("sleeve_left", "Left sleeve", 2.75, 4, 3.5),
      spot("sleeve_right", "Right sleeve", 2.75, 4, 3.5),
      outsideLabel(false, 2.75),
      chestLeft(3.5),
    ],
    mixCents: 675,
    sizes: TEE_SIZES,
    colors: [
      color("black", "Black", "#1b1b1c", sized([15114, 15115, 15116, 15117, 15118, 16326, 17500], TEE_SIZES, TEE_PRICES)),
      color("ivory", "Ivory", "#fff4d9", sized([16523, 16524, 16525, 16526, 16527, 16528, 17507], TEE_SIZES, TEE_PRICES_IVORY)),
      color("white", "White", "#ffffff", sized([15124, 15125, 15126, 15127, 15128, 16335, 17508], TEE_SIZES, TEE_PRICES)),
      color("pepper", "Pepper", "#514f4c", sized([17693, 17694, 17695, 17696, 17697, 17698, 17699], TEE_SIZES, TEE_PRICES)),
      color("chalky-mint", "Chalky Mint", "#a1f2dc", sized([21513, 21514, 21515, 21516, 21517, 21518, 21519], TEE_SIZES, TEE_PRICES_PASTEL)),
      color("orchid", "Orchid", "#ead3f2", sized([21257, 21258, 21259, 21260, 21261, 21262, 21263], TEE_SIZES, TEE_PRICES_PASTEL)),
      color("violet", "Violet", "#9a8ad2", sized([15186, 15187, 15188, 15189, 15190, 16333, 17502], TEE_SIZES, TEE_PRICES_VIOLET)),
    ],
    shape: "tee",
  },
  {
    id: "hoodie-pullover",
    printfulId: 380,
    name: "Premium Pullover Hoodie",
    model: "Cotton Heritage M2580",
    type: "Hoodie",
    description:
      "Cotton-face fleece pullover with a pouch pocket. Prints on the front, the back and down both sleeves. Runs small.",
    technique: "dtg",
    placements: [
      spot("front", "Front", 0, 12, 12),
      backSpot(6.75),
      spot("sleeve_left", "Left sleeve", 6.75, 3, 12),
      spot("sleeve_right", "Right sleeve", 6.75, 3, 12),
      insideLabel(1.5),
      outsideLabel(true, 2.75),
      // 3.57 from before, over Printful's 3.50: never lowered.
      chestLeft(3.57),
      ...wrists(3.57),
    ],
    mixCents: 675,
    sizes: HOODIE_SIZES,
    colors: [
      color("black", "Black", "#080808", sized([10779, 10780, 10781, 10782, 10783, 13416], HOODIE_SIZES, HOODIE_PRICES_BLACK)),
      color("bone", "Bone", "#f5e8ce", sized([20284, 20285, 20286, 20287, 20288, 20289], HOODIE_SIZES, HOODIE_PRICES)),
      color("white", "White", "#ffffff", sized([10774, 10775, 10776, 10777, 10778, 13421], HOODIE_SIZES, HOODIE_PRICES_WHITE)),
      color("lavender", "Lavender", "#ffdcf3", sized([25005, 25006, 25007, 25008, 25009, 25010], HOODIE_SIZES, HOODIE_PRICES)),
      color("dusty-rose", "Dusty Rose", "#d27e6f", sized([13887, 13888, 13889, 13890, 13891, 13892], HOODIE_SIZES, HOODIE_PRICES)),
      color("sky-blue", "Sky Blue", "#d6edf7", sized([13917, 13918, 13919, 13920, 13921, 13922], HOODIE_SIZES, HOODIE_PRICES)),
      color("forest-green", "Forest Green", "#335231", sized([16162, 16163, 16164, 16165, 16166, 16167], HOODIE_SIZES, HOODIE_PRICES)),
    ],
    shape: "hoodie",
  },
  {
    id: "crew-sweat",
    printfulId: 411,
    name: "Premium Crewneck",
    model: "Cotton Heritage M2480",
    type: "Sweatshirt",
    description:
      "Cotton-face 3-end fleece crew with ribbed cuffs. Prints on the front, the back and down both sleeves.",
    technique: "dtg",
    placements: [
      spot("front", "Front", 0, 12, 16),
      backSpot(6.75),
      spot("sleeve_left", "Left sleeve", 6.75, 3, 12),
      spot("sleeve_right", "Right sleeve", 6.75, 3, 12),
      insideLabel(1.5),
      outsideLabel(true, 2.75),
      chestLeft(3.5),
      ...wrists(3.5),
    ],
    mixCents: 675,
    sizes: HOODIE_SIZES,
    colors: [
      color("black", "Black", "#101010", sized([11254, 11255, 11256, 11257, 11258, 13258], HOODIE_SIZES, CREW_PRICES_BLACK)),
      color("bone", "Bone", "#f5e8ce", sized([20357, 20356, 20355, 20354, 20353, 20352], HOODIE_SIZES, CREW_PRICES)),
      color("white", "White", "#ffffff", sized([11249, 11250, 11251, 11252, 11253, 13261], HOODIE_SIZES, CREW_PRICES_WHITE)),
      color("vintage-black", "Vintage Black", "#43413d", sized([20363, 20362, 20361, 20360, 20359, 20358], HOODIE_SIZES, CREW_PRICES)),
      color("lavender", "Lavender", "#ffdcf3", sized([25550, 25551, 25552, 25553, 25554, 25555], HOODIE_SIZES, CREW_PRICES)),
      color("agave", "Agave", "#c0d7d2", sized([13950, 13951, 13952, 13953, 13954, 13955], HOODIE_SIZES, CREW_PRICES)),
      color("dusty-rose", "Dusty Rose", "#f59382", sized([13863, 13864, 13865, 13866, 13867, 13868], HOODIE_SIZES, CREW_PRICES)),
    ],
    shape: "crew",
  },
  {
    id: "longsleeve-block",
    printfulId: 753,
    name: "Heavyweight Long-Sleeve",
    model: "Comfort Colors 6014",
    type: "Long-Sleeve",
    description:
      "Garment-dyed heavyweight long-sleeve, 100% ring-spun cotton. Prints on the front, the back and down both sleeves.",
    technique: "dtg",
    placements: [
      spot("front", "Front", 0, 12, 16),
      backSpot(5.95),
      spot("sleeve_left", "Left sleeve", 5.95, 3, 12),
      spot("sleeve_right", "Right sleeve", 5.95, 3, 12),
      outsideLabel(false, 2.49),
      chestLeft(2.95),
    ],
    mixCents: 595,
    sizes: HOODIE_SIZES,
    colors: [
      color("black", "Black", "#080808", sized([19412, 19419, 19426, 19433, 19440, 19447], HOODIE_SIZES, LONG_PRICES)),
      color("white", "White", "#ffffff", sized([19418, 19425, 19432, 19439, 19446, 19453], HOODIE_SIZES, LONG_PRICES, [1, 1, 1, 1, 0, 0])),
      color("blue-jean", "Blue Jean", "#6b7c8f", sized([19413, 19420, 19427, 19434, 19441, 19448], HOODIE_SIZES, LONG_PRICES)),
      color("violet", "Violet", "#9a8ad2", sized([19417, 19424, 19431, 19438, 19445, 19452], HOODIE_SIZES, LONG_PRICES, [1, 1, 1, 1, 0, 0])),
    ],
    shape: "tee",
  },
  {
    id: "jogger-court",
    printfulId: 412,
    name: "Fleece Sweatpants",
    model: "Cotton Heritage M7580",
    type: "Joggers",
    description:
      "Cotton-face fleece sweatpants with cuffed legs and front pockets. Each leg prints front and back.",
    technique: "dtg",
    placements: [
      spot("leg_front_left", "Left leg, front", 5.95, 3.5, 14.5),
      spot("leg_front_right", "Right leg, front", 5.95, 3.5, 14.5),
      spot("leg_back_left", "Left leg, back", 5.95, 3.5, 14.5),
      spot("leg_back_right", "Right leg, back", 5.95, 3.5, 14.5),
    ],
    sizes: PANTS_SIZES,
    colors: [
      color("black", "Black", "#141414", sized([11265, 11266, 11267, 11268, 11269, 11270], PANTS_SIZES, PANTS_PRICES)),
      color("white", "White", "#ffffff", sized([11271, 11272, 11273, 11274, 11275, 11276], PANTS_SIZES, PANTS_PRICES)),
      color("carbon-grey", "Carbon Grey", "#d2cec6", sized([11277, 11278, 11279, 11280, 11281, 11282], PANTS_SIZES, PANTS_PRICES)),
      color("dusty-rose", "Dusty Rose", "#f59382", sized([13833, 13834, 13835, 13836, 13837, 13838], PANTS_SIZES, PANTS_PRICES)),
      color("navy-blazer", "Navy Blazer", "#171f2c", sized([13851, 13852, 13853, 13854, 13855, 13856], PANTS_SIZES, PANTS_PRICES)),
      color("military-green", "Military Green", "#5c4f32", sized([13845, 13846, 13847, 13848, 13849, 13850], PANTS_SIZES, PANTS_PRICES)),
    ],
    shape: "joggers",
  },
  {
    id: "tote-corner",
    printfulId: 367,
    name: "Eco Tote",
    model: "Econscious EC8000",
    type: "Tote",
    description:
      "Organic cotton twill tote, 16 by 14.5 inches with a 5-inch gusset. Prints on both sides.",
    technique: "dtg",
    placements: [spot("front", "Front", 0, 10, 10), spot("back", "Back", 6.75, 10, 10)],
    sizes: ["One size"],
    colors: [
      color("black", "Black", "#101010", [["One size", 10457, 17.75]]),
      color("oyster", "Oyster", "#edcea5", [["One size", 10458, 17.75]]),
    ],
    shape: "tote",
  },
  {
    id: "cap-dad",
    printfulId: 206,
    name: "Embroidered Dad Hat",
    model: "Yupoong 6245CM",
    type: "Hat",
    description:
      "Low-profile cotton twill dad hat with an adjustable buckle strap. Stitched on the front and the back: Printful turns your art into thread.",
    technique: STITCHED,
    placements: [stitch("embroidery_front", "Front", 0, 4, 1.75), stitch("embroidery_back", "Back", 3.5, 2, 1)],
    sizes: ["One size"],
    colors: [
      oneSize("black", "Black", "#181717", 7854, 17.95),
      oneSize("white", "White", "#ffffff", 7853, 17.95),
      oneSize("khaki", "Khaki", "#b49771", 7855, 17.95),
      oneSize("stone", "Stone", "#d6bdad", 7859, 17.95),
      oneSize("navy", "Navy", "#182031", 7857, 17.95),
      oneSize("light-blue", "Light Blue", "#b5cbda", 7856, 17.95),
      oneSize("pink", "Pink", "#fab2ba", 7858, 17.95),
      oneSize("cranberry", "Cranberry", "#a3001b", 12735, 17.95),
      oneSize("dark-grey", "Dark Grey", "#39353a", 12736, 17.95),
      oneSize("spruce", "Spruce", "#183a31", 8745, 15.75),
      oneSize("green-camo", "Green Camo", "#415446", 9794, 15.75),
    ],
    shape: "hat",
  },
  {
    id: "beanie-cuffed",
    printfulId: 266,
    name: "Embroidered Beanie",
    model: "Yupoong 1501KC",
    type: "Beanie",
    description:
      "Soft knit beanie with a fold-up cuff. Stitched on the front of the cuff: Printful turns your art into thread.",
    technique: STITCHED,
    placements: [stitch("embroidery_front", "Front", 0, 5, 1.75)],
    sizes: ["One size"],
    colors: [
      oneSize("black", "Black", "#0c0c0c", 8936, 16.25),
      oneSize("white", "White", "#ffffff", 8938, 16.25),
      oneSize("heather-grey", "Heather Grey", "#a19f9b", 8937, 16.25),
      oneSize("dark-grey", "Dark Grey", "#2d2a2a", 12881, 16.25),
      oneSize("navy", "Navy", "#141323", 8940, 16.25),
      oneSize("royal", "Royal", "#222985", 17496, 16.25),
      oneSize("red", "Red", "#b91616", 8939, 16.25),
      oneSize("baby-pink", "Baby Pink", "#ffc6cd", 17494, 16.25),
      oneSize("gold", "Gold", "#ffa913", 12882, 16.25),
      oneSize("olive", "Olive", "#41401d", 17495, 16.25),
      oneSize("spruce", "Spruce", "#005234", 8941, 16.25),
      oneSize("brown", "Brown", "#1f0a03", 12880, 16.25),
    ],
    shape: "beanie",
  },
  // Snapback, retro trucker and bucket, read from the public catalog on 2026-12-12.
  // Variant ids, colour names and stock are Printful's. Prices are the public list
  // ($17.34, $13.56, $16.62), not the discounted figures: the v2 list could not be
  // read without a Printful key, and a hand price under Printful's would sell short.
  // Extra stitch spots use the dad hat's 350 cents, over the public 2.95 surcharge.
  // Two-tone colours are listed with one hex; painting both tones can wait.
  {
    id: "cap-snapback",
    printfulId: 77,
    name: "Embroidered Snapback",
    model: "Otto Cap 125-978",
    type: "Snapback",
    description:
      "Structured high-profile snapback with a flat visor and a plastic snap. Stitched on the front, the large front, the back and both sides: Printful turns your art into thread.",
    technique: STITCHED,
    placements: [
      stitch("embroidery_front", "Front", 0, 5.5, 2, ["embroidery_front_large"]),
      stitch("embroidery_front_large", "Front, large", 3.5, 6.3, 2.56, ["embroidery_front"]),
      stitch("embroidery_back", "Back", 3.5, 2, 1),
      stitch("embroidery_left", "Left side", 3.5, 2, 1),
      stitch("embroidery_right", "Right side", 3.5, 2, 1),
    ],
    sizes: ["One size"],
    colors: [
      oneSize("black", "Black", "#1a1616", 4468, 17.34),
      oneSize("white", "White", "#ffffff", 4473, 17.34),
      oneSize("charcoal-gray", "Charcoal gray", "#4d4f4c", 4474, 17.34),
      oneSize("kelly-green", "Kelly green", "#018b3b", 4470, 17.34),
      oneSize("navy-blue", "Navy blue", "#393150", 4469, 17.34),
      oneSize("red", "Red", "#c6142c", 4467, 17.34),
      oneSize("burgundy-maroon", "Burgundy maroon", "#501e29", 4569, 17.34),
      oneSize("aqua-blue-black-black", "Aqua blue / Black / Black", "#6fbdd3", 4574, 17.34),
      oneSize("black-charcoal-gray-charcoal-gray", "Black / Charcoal gray / Charcoal gray", "#4d4f4c", 4479, 17.34),
      oneSize("black-gray-gray", "Black / Gray / Gray", "#afadaa", 4477, 17.34),
      oneSize("black-red-red", "Black / Red / Red", "#c6142c", 4476, 17.34),
      oneSize("black-white-white", "Black / White / White", "#ffffff", 4478, 17.34),
      oneSize("gold-black-black", "Gold / Black / Black", "#fbc15b", 4481, 17.34),
      oneSize("gray-black-black", "Gray / Black / Black", "#afadaa", 4483, 17.34),
      oneSize("orange-black-black", "Orange / Black / Black", "#cf532d", 4485, 17.34),
      oneSize("purple-black-black", "Purple / Black / Black", "#443362", 4482, 17.34),
      oneSize("red-black-black", "Red / Black / Black", "#c6142c", 4475, 17.34),
    ],
    shape: "snapback",
  },
  {
    id: "cap-trucker",
    printfulId: 252,
    name: "Embroidered Retro Trucker",
    model: "Yupoong 6606",
    type: "Trucker",
    description:
      "Structured six-panel trucker with a mesh back and a curved visor. Stitched on the front and the large front: Printful turns your art into thread.",
    technique: STITCHED,
    placements: [
      stitch("embroidery_front", "Front", 0, 4, 1.75, ["embroidery_front_large"]),
      stitch("embroidery_front_large", "Front, large", 3.5, 5.9, 2, ["embroidery_front"]),
    ],
    sizes: ["One size"],
    colors: [
      oneSize("black", "Black", "#181818", 8747, 13.56),
      oneSize("white", "White", "#ffffff", 8746, 13.56),
      oneSize("caramel", "Caramel", "#97622e", 20394, 13.56),
      oneSize("charcoal", "Charcoal", "#3f3c38", 20390, 13.56),
      oneSize("cranberry", "Cranberry", "#7e293b", 20395, 13.56),
      oneSize("dark-heather-gray", "Dark Heather Gray", "#434344", 20391, 13.56),
      oneSize("evergreen", "Evergreen", "#385e3d", 20393, 13.56),
      oneSize("khaki", "Khaki", "#b3a58e", 8752, 13.56),
      oneSize("navy", "Navy", "#24303b", 8751, 13.56),
      oneSize("pink", "Pink", "#dd7d9a", 8753, 13.56),
      oneSize("red", "Red", "#c6172f", 8754, 13.56),
      oneSize("silver", "Silver", "#a4a4a3", 20392, 13.56),
      oneSize("black-white", "Black/White", "#ffffff", 8748, 13.56),
      oneSize("brown-khaki", "Brown/Khaki", "#4e3c32", 8749, 13.56),
      oneSize("charcoal-black", "Charcoal/Black", "#3f3c38", 16709, 13.56),
      oneSize("heather-grey-white", "Heather Grey/White", "#a4a3a3", 22454, 13.56),
      oneSize("heather-black", "Heather/Black", "#a4a3a3", 16710, 13.56),
      oneSize("moss-khaki", "Moss/Khaki", "#fcd18a", 8750, 13.56),
      oneSize("navy-white", "Navy/White", "#24303b", 8755, 13.56),
      oneSize("rustic-orange-khaki", "Rustic Orange/Khaki", "#e55a31", 8756, 13.56),
    ],
    shape: "trucker",
  },
  {
    id: "hat-bucket",
    printfulId: 379,
    name: "Embroidered Bucket Hat",
    model: "Big Accessories BX003",
    type: "Bucket Hat",
    description:
      "Unstructured cotton twill bucket hat with a classic brim and sewn eyelets. Stitched on the front: Printful turns your art into thread.",
    technique: STITCHED,
    placements: [stitch("embroidery_front", "Front", 0, 5.5, 2)],
    sizes: ["One size"],
    colors: [
      oneSize("black", "Black", "#070707", 10735, 16.62),
      oneSize("white", "White", "#ffffff", 10734, 16.62),
      oneSize("navy", "Navy", "#1c2432", 10736, 16.62),
    ],
    shape: "bucket",
  },
  {
    id: "tee-box",
    printfulId: 917,
    name: "Box Tee",
    model: "Cotton Heritage MC1087",
    type: "T-Shirt",
    description:
      "Boxy, drop-shoulder tee in 7 oz combed ring-spun cotton, cut oversized. Prints on the front, the back and both sleeves.",
    technique: "dtg",
    placements: [
      spot("front", "Front", 0, 12, 16),
      backSpot(5.95),
      spot("sleeve_left", "Left sleeve", 2.49, 4, 3.5),
      spot("sleeve_right", "Right sleeve", 2.49, 4, 3.5),
      insideLabel(0.99, 3, 1.13),
      outsideLabel(true, 2.49),
      chestLeft(2.95),
    ],
    mixCents: 595,
    sizes: TEE_SIZES,
    colors: [
      color("black", "Black", "#0e0e0e", sized([23577, 23578, 23579, 23580, 23581, 23582, 23583], TEE_SIZES, BOX_PRICES)),
      color("navy-blazer", "Navy Blazer", "#1b2229", sized([23584, 23585, 23586, 23587, 23588, 23589, 23590], TEE_SIZES, BOX_PRICES)),
      color("vintage-black", "Vintage Black", "#363533", sized([23591, 23592, 23593, 23594, 23595, 23596, 23597], TEE_SIZES, BOX_PRICES)),
      color("vintage-white", "Vintage White", "#fff9f2", sized([23598, 23599, 23600, 23601, 23602, 23603, 23604], TEE_SIZES, BOX_PRICES, [0, 0, 0, 0, 1, 1, 1])),
      color("white", "White", "#ffffff", sized([23605, 23606, 23607, 23608, 23609, 23610, 23611], TEE_SIZES, BOX_PRICES)),
    ],
    shape: "tee",
  },
  {
    id: "hoodie-oversized",
    printfulId: 892,
    name: "Oversized Hoodie",
    model: "Bella+Canvas 4719",
    type: "Hoodie",
    description:
      "Heavyweight 10 oz brushed fleece, roomy oversized fit, a double-layer hood with no drawcords. Prints on the front, the back and down both sleeves.",
    technique: "dtg",
    // No inside label: Printful prints none by DTG on this one.
    placements: [...hoodieSpots(11, [3, 3]), ...wrists(2.95)],
    mixCents: 595,
    sizes: HOODIE_SIZES,
    colors: [
      color("black", "Black", "#0e0b0b", sized([22958, 22960, 22962, 22964, 22966, 22968], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("true-royal", "True Royal", "#2353c4", sized([53802, 53805, 53808, 53811, 53814, 53817], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("vintage-heather-grey", "Vintage Heather Grey", "#fff6e3", sized([53820, 53821, 53822, 53823, 53824, 53825], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("asphalt", "Asphalt", "#716b63", sized([22951, 22952, 22953, 22954, 22955, 22956], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("athletic-heather", "Athletic Heather", "#f2f2f2", sized([22957, 22959, 22961, 22963, 22965, 22967], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("dust", "Dust", "#f4e7d6", sized([22969, 22971, 22973, 22975, 22977, 22979], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("forest", "Forest", "#233c27", sized([22970, 22972, 22974, 22976, 22978, 22980], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("maroon", "Maroon", "#621926", sized([22981, 22982, 22983, 22984, 22985, 22986], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("navy", "Navy", "#24283c", sized([22987, 22988, 22989, 22990, 22991, 22992], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("vintage-black", "Vintage Black", "#161816", sized([22993, 22994, 22995, 22996, 22997, 22998], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("vintage-brown", "Vintage Brown", "#9e7551", sized([22999, 23000, 23001, 23002, 23003, 23004], HOODIE_SIZES, OVERSIZED_PRICES)),
      color("white", "White", "#ffffff", sized([23005, 23006, 23007, 23008, 23009, 23010], HOODIE_SIZES, OVERSIZED_PRICES)),
    ],
    shape: "hoodienocords",
  },
  {
    id: "hoodie-zip",
    printfulId: 943,
    name: "Full-Zip Hoodie",
    model: "Lane Seven LS14003",
    type: "Zip Hoodie",
    description:
      "Soft 8.3 oz fleece zip hoodie, relaxed fit, kangaroo pockets. The zip runs down the middle of the front print, so front art sits either side of it. Prints on the front, the back and down both sleeves.",
    technique: "dtg",
    placements: hoodieSpots(13, [3, 3]),
    mixCents: 595,
    sizes: HOODIE_SIZES,
    colors: [
      color("black", "Black", "#1a1a1a", sized([24251, 24257, 24263, 24269, 24275, 25689], HOODIE_SIZES, ZIP_PRICES)),
      color("burgundy", "Burgundy", "#8c2f39", sized([25701, 25702, 25703, 25704, 25705, 25706], HOODIE_SIZES, ZIP_PRICES)),
      color("charcoal-heather", "Charcoal Heather", "#4b4844", sized([24252, 24258, 24264, 24270, 24276, 25690], HOODIE_SIZES, ZIP_PRICES)),
      color("heather-grey", "Heather Grey", "#cdcdcd", sized([24253, 24259, 24265, 24271, 24277, 25691], HOODIE_SIZES, ZIP_PRICES, [1, 0, 1, 1, 1, 1])),
      color("navy", "Navy", "#2b3339", sized([24254, 24260, 24266, 24272, 24278, 25692], HOODIE_SIZES, ZIP_PRICES)),
      color("oatmeal-heather", "Oatmeal Heather", "#f7f2eb", sized([24255, 24261, 24267, 24273, 24279, 25693], HOODIE_SIZES, ZIP_PRICES)),
      color("red", "Red", "#ec262d", sized([25707, 25708, 25709, 25710, 25711, 25712], HOODIE_SIZES, ZIP_PRICES)),
      color("sandshell", "Sandshell", "#fff6e3", sized([25719, 25720, 25721, 25722, 25723, 25724], HOODIE_SIZES, ZIP_PRICES, [1, 1, 1, 1, 1, 0])),
      color("seafoam", "Seafoam", "#cde0cd", sized([25713, 25714, 25715, 25716, 25717, 25718], HOODIE_SIZES, ZIP_PRICES, [1, 1, 1, 1, 1, 0])),
      color("white", "White", "#ffffff", sized([25695, 25696, 25697, 25698, 25699, 25700], HOODIE_SIZES, ZIP_PRICES)),
    ],
    shape: "ziphoodie",
  },
  {
    id: "hoodie-dyed",
    printfulId: 970,
    name: "Garment-Dyed Hoodie",
    model: "Comfort Colors 1567",
    type: "Hoodie",
    description:
      "Garment-dyed 9.5 oz hoodie with a washed, worn-in colour, relaxed fit. Prints on the front, the back and down both sleeves.",
    technique: "dtg",
    placements: hoodieSpots(14, [2, 2]),
    mixCents: 595,
    sizes: HOODIE_SIZES,
    colors: [
      color("pepper", "Pepper", "#5c574f", sized([24850, 24851, 24852, 24853, 24854, 24855], HOODIE_SIZES, DYED_PRICES)),
      color("blue-jean", "Blue Jean", "#939dab", sized([24808, 24809, 24810, 24811, 24812, 24813], HOODIE_SIZES, DYED_PRICES)),
      color("blue-spruce", "Blue Spruce", "#5a7260", sized([24814, 24815, 24816, 24817, 24818, 24819], HOODIE_SIZES, DYED_PRICES)),
      color("crimson", "Crimson", "#c75b5b", sized([24820, 24821, 24822, 24823, 24824, 24825], HOODIE_SIZES, DYED_PRICES)),
      color("denim", "Denim", "#6c6e7a", sized([24826, 24827, 24828, 24829, 24830, 24831], HOODIE_SIZES, DYED_PRICES)),
      color("flo-blue", "Flo Blue", "#8695d4", sized([24832, 24833, 24834, 24835, 24836, 24837], HOODIE_SIZES, DYED_PRICES, [1, 0, 1, 1, 1, 1])),
      color("grey", "Grey", "#9e9a96", sized([24838, 24839, 24840, 24841, 24842, 24843], HOODIE_SIZES, DYED_PRICES)),
      color("light-green", "Light Green", "#709875", sized([24844, 24845, 24846, 24847, 24848, 24849], HOODIE_SIZES, DYED_PRICES)),
      color("seafoam", "Seafoam", "#79b59f", sized([24856, 24857, 24858, 24859, 24860, 24861], HOODIE_SIZES, DYED_PRICES)),
      color("true-navy", "True Navy", "#2c334e", sized([24862, 24863, 24864, 24865, 24866, 24867], HOODIE_SIZES, DYED_PRICES)),
      color("white", "White", "#ffffff", sized([24868, 24869, 24870, 24871, 24872, 24873], HOODIE_SIZES, DYED_PRICES)),
    ],
    shape: "hoodie",
  },
  {
    id: "shorts-fleece",
    printfulId: 482,
    name: "Fleece Shorts",
    model: "Independent Trading Co. IND20SRT",
    type: "Shorts",
    description:
      "8.5 oz fleece shorts with an elastic waist, drawcord, hand pockets and a back pocket. Each leg prints front and back; the hem corners stitch.",
    technique: "dtg",
    // Each leg at its list price. The first printed leg comes with the piece.
    placements: [
      spot("leg_front_left", "Left leg, front", 5.95, 7, 8),
      spot("leg_front_right", "Right leg, front", 5.95, 7, 8),
      spot("leg_back_left", "Left leg, back", 5.95, 7, 8),
      spot("leg_back_right", "Right leg, back", 5.95, 7, 8),
      stitch("embroidery_corner_left", "Left corner (stitched)", 2.95, 4, 4),
      stitch("embroidery_corner_right", "Right corner (stitched)", 2.95, 4, 4),
    ],
    // Lets a printed and stitched piece check out. The first printed leg comes with the piece.
    mixCents: 595,
    sizes: SHORTS_SIZES,
    colors: [
      color("black", "Black", "#151515", sized([12444, 12445, 12446, 12447, 12448], SHORTS_SIZES, SHORTS_PRICES)),
      color("heather-grey", "Heather Grey", "#b9b9b9", sized([12449, 12450, 12451, 12452, 12453], SHORTS_SIZES, SHORTS_PRICES)),
      color("white", "White", "#ffffff", sized([12454, 12455, 12456, 12457, 12458], SHORTS_SIZES, SHORTS_PRICES)),
    ],
    shape: "shorts",
  },
] satisfies HouseBlank[]).map(twoWay);

/** Sandbox ids of the regular pieces, in studio order. */
export const HOUSE_BLANK_IDS = HOUSE_BLANKS.map((blank) => blank.id);

/**
 * The drawing to use for a blank. The long-sleeve prints like a tee but has to
 * be drawn with long sleeves, the same way the sandbox mockups resolve it.
 */
export function blankDrawShape(blank: Pick<HouseBlank, "shape" | "type">): string {
  return /long/i.test(blank.type) ? "longsleeve" : blank.shape;
}

export function houseBlank(id: string): HouseBlank | null {
  return HOUSE_BLANKS.find((blank) => blank.id === id) ?? null;
}

export function houseBlankByPrintfulId(id: string | number): HouseBlank | null {
  return HOUSE_BLANKS.find((blank) => String(blank.printfulId) === String(id)) ?? null;
}

/** Every Printful variant id of a blank, across colours and sizes. */
export function houseVariantIds(blank: HouseBlank): string[] {
  return blank.colors.flatMap((item) => Object.values(item.variants).map((v) => String(v.id)));
}

export function houseAreas(blank: HouseBlank): PrintArea[] {
  return blank.placements.map((item) => ({
    placement: item.placement,
    widthIn: item.widthIn,
    heightIn: item.heightIn,
    dpi: PRINT_DPI,
  }));
}

/**
 * The leg Printful's variant price already includes: the first chosen leg, in the blank's
 * own order. Each other leg adds its own price.
 */
export function includedLeg(
  placements: readonly string[],
  order: readonly { placement: string }[],
): string | undefined {
  // A piece with a front already includes that print. Only a leg piece includes its first leg.
  if (order.some((item) => item.placement === "front")) return undefined;
  const chosen = new Set(placements);
  return order.find((item) => item.placement.startsWith("leg_") && chosen.has(item.placement))?.placement;
}

/**
 * What printing these spots adds to the wholesale price, in cents. Printful's variant price
 * includes one placement, the front, or the first chosen leg; each other spot adds its own price.
 */
export function placementExtraCents(blank: HouseBlank | null, placements: readonly string[]): number {
  if (!blank) return 0;
  const keys = [...new Set(placements)];
  const free = includedLeg(keys, blank.placements);
  return keys.reduce(
    (sum, key) => sum + (key === free ? 0 : (blank.placements.find((item) => item.placement === key)?.extraCents ?? 0)),
    0,
  );
}

/** Size code used in sandbox variant ids: "M" → "m", "One size" → "one-size". */
export function sizeCode(size: string): string {
  return size.trim().toLowerCase().replaceAll(" ", "-");
}

/**
 * The Printful variant for a sandbox variant id (`tee-heavy-black-m`), so a
 * piece made in sandbox can be ordered once the shop is live. Null for any
 * other id.
 */
export function printfulVariantFor(sandboxVariantId: string): string | null {
  for (const blank of HOUSE_BLANKS) {
    if (!sandboxVariantId.startsWith(`${blank.id}-`)) continue;
    const rest = sandboxVariantId.slice(blank.id.length + 1);
    for (const item of blank.colors) {
      if (!rest.startsWith(`${item.code}-`)) continue;
      const code = rest.slice(item.code.length + 1);
      const found = Object.entries(item.variants).find(([size]) => sizeCode(size) === code);
      if (found) return String(found[1].id);
    }
  }
  return null;
}
