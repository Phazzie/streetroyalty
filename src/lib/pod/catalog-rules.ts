/**
 * Which of Printful's catalog products the studio can really make, and why the
 * rest are left out. Pure: it reads the shapes Printful's v2 catalog returns
 * (`GET /v2/catalog-products`, `/prices`, `/catalog-variants`) and decides, so the
 * rules can be tested without a key or a request. Safe on the client.
 *
 * The studio exports one flat picture per print spot, printed by DTG. A piece is
 * shown only when it is clothing or a bag, Printful still makes it, and it has at
 * least one DTG spot that takes a picture file. Everything else is left out with a
 * plain reason, so the owner can see why it is missing.
 */
import { applyMarkup, printfulPriceCents } from "./money.ts";

/* --------------------------------------------------------------- groups */

export type PieceGroup =
  | "tees"
  | "long-sleeves"
  | "tanks"
  | "hoodies"
  | "sweatshirts"
  | "jackets"
  | "bottoms"
  | "dresses"
  | "kids"
  | "hats"
  | "bags";

/** The groups in the order the All pieces screen shows them. */
export const PIECE_GROUPS: readonly { key: PieceGroup; title: string }[] = [
  { key: "tees", title: "Tees" },
  { key: "hoodies", title: "Hoodies" },
  { key: "sweatshirts", title: "Sweatshirts" },
  { key: "long-sleeves", title: "Long sleeves" },
  { key: "tanks", title: "Tanks" },
  { key: "jackets", title: "Jackets" },
  { key: "bottoms", title: "Bottoms" },
  { key: "dresses", title: "Dresses" },
  { key: "kids", title: "Kids and baby" },
  { key: "hats", title: "Hats" },
  { key: "bags", title: "Bags" },
];

/** Checked in this order: the first match wins, so "kids hoodie" is kids and "sweatpants" is bottoms. */
const GROUP_WORDS: readonly [PieceGroup, RegExp][] = [
  ["kids", /\b(kids?|youth|toddler|baby|infant|onesie|bodysuit)\b/],
  ["hats", /\b(hats?|caps?|beanies?|bucket|visor|snapback|trucker)\b/],
  ["bags", /\b(tote|bags?|backpacks?|fanny|drawstring|duffle)\b/],
  ["hoodies", /\b(hoodies?|hooded)\b/],
  ["bottoms", /\b(joggers?|sweatpants|pants|shorts|leggings|skirts?|trousers|bottoms?)\b/],
  ["jackets", /\b(jackets?|windbreakers?|bombers?|coats?|vests?)\b/],
  ["sweatshirts", /\b(sweatshirts?|crewnecks?|crew neck|pullovers?)\b/],
  ["dresses", /\bdress(es)?\b/],
  ["tanks", /\b(tank|tanks|sleeveless|muscle)\b/],
  ["long-sleeves", /\blong[- ]?sleeves?\b/],
  ["tees", /\b(t-shirts?|tees?|t shirts?|shirts?|polos?|crop tops?|tops?)\b/],
];

/** Things that share a word with clothing ("sweatshirt blanket", "hoodie pillow") but are not worn. */
const NOT_WORN =
  /\b(blankets?|pillows?|mugs?|posters?|canvas(?! (tote|bag|backpack))|stickers?|cases?|towels?|tumblers?|bottles?|ornaments?|puzzles?|mouse ?pads?|desk mats?|flags?|rugs?|tapestr(y|ies)|aprons?|socks|shoes|sneakers|flip[- ]?flops|slides|masks?|bandanas?|pet|dog|cat|journals?|notebooks?|candles?|magnets?|coasters?|framed|prints?)\b/;

/**
 * Clothing the studio has no shelf for. Such a piece is still left out, but for how it is
 * printed (all-over, embroidery), not as "not clothing", so the left-out list is honest.
 */
const WORN_ELSEWHERE =
  /\b(bras?|sports bra|swim ?suits?|swimwear|bikinis?|rash ?guards?|jerseys?|socks|boxers?|briefs|underwear|aprons?|leggings|dress(es)?|skirts?|bodysuits?|one-?piece|robes?|pajamas?|onesies?|headbands?|beanies?|caps?|hats?|gloves?|scarf|scarves|face masks?|shoes|sneakers|flip[- ]?flops|slides)\b/;

export function wornElsewhere(type: string, name: string): boolean {
  return WORN_ELSEWHERE.test(` ${type} ${name} `.toLowerCase());
}

/** The group a product belongs to, or null when it is not clothing or a bag. */
export function groupFor(type: string, name: string): PieceGroup | null {
  // "Bella + Canvas" is a clothing brand, not wall art.
  const words = ` ${type} ${name} `.toLowerCase().replaceAll("_", " ").replace(/bella\s*\+?\s*canvas/g, "bella");
  if (NOT_WORN.test(words) && !/\ball[- ]over print\b/.test(words)) return null;
  return GROUP_WORDS.find(([, pattern]) => pattern.test(words))?.[0] ?? null;
}

/** The drawn garment the sandbox uses for a group. */
export function shapeForGroup(group: PieceGroup): string {
  switch (group) {
    case "long-sleeves":
      return "longsleeve";
    case "hoodies":
      return "hoodie";
    case "sweatshirts":
      return "crew";
    case "jackets":
      return "trackjacket";
    case "bottoms":
      return "jogger";
    case "bags":
      return "tote";
    case "hats":
      return "hat";
    default:
      return "tee";
  }
}

/* ---------------------------------------------------------------- spots */

export type CatalogSpot = {
  placement: string;
  title: string;
  /** Printful's wholesale surcharge for printing this spot, once prices are read. */
  extraCents?: number;
};

const SPOT_TITLES: Record<string, string> = {
  front: "Front",
  back: "Back",
  sleeve_left: "Left sleeve",
  sleeve_right: "Right sleeve",
  front_large: "Front, large",
  back_large: "Back, large",
  pocket_area: "Pocket",
  left_chest: "Left chest",
  right_chest: "Right chest",
  leg_front_left: "Left leg, front",
  leg_front_right: "Right leg, front",
  leg_back_left: "Left leg, back",
  leg_back_right: "Right leg, back",
  hood: "Hood",
};

export function spotTitle(placement: string): string {
  const known = SPOT_TITLES[placement];
  if (known) return known;
  const words = placement.replaceAll("_", " ").trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : "Print";
}

/**
 * Placements Printful lists that this catalog never makes a spot: neck and sleeve labels,
 * and "mockup", the placement Printful uses only to draw mockups. The house tops offer the
 * neck labels by hand (house-blanks.ts), so readVariants still keeps their print areas.
 */
function isLabel(placement: string): boolean {
  return /label/.test(placement) || placement === "mockup";
}

/* --------------------------------------------------------------- reading */

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function techniqueKey(value: unknown): string {
  return str(value).toLowerCase().replaceAll("_", "-");
}

const ALL_OVER = new Set(["sublimation", "cut-sew", "all-over", "allover"]);

export type CatalogSummary = {
  /** Printful's catalog product id. */
  id: string;
  name: string;
  type: string;
  brand?: string;
  model?: string;
  imageUrl?: string;
  group: PieceGroup;
  description: string;
  colors: { name: string; hex: string }[];
  sizes: string[];
  spots: CatalogSpot[];
  /** Cheapest variant's wholesale price, once prices are read. */
  fromCents?: number;
};

export type Verdict = {
  id: string;
  name: string;
  type: string;
  printable: boolean;
  /** Why a piece is left out. Empty when it is shown. */
  reason: string;
  summary: CatalogSummary | null;
};

export const REASONS = {
  discontinued: "Printful stopped making it",
  notClothing: "Not clothing or a bag",
  allOver: "All-over print: needs panel files the studio can't make yet",
  embroidery: "Embroidery only: needs a stitch file the studio can't make yet",
  otherTechnique: "Printed a way the studio can't make files for yet",
  noSpots: "No spot the studio can print a picture on",
  noVariants: "Printful lists no colours or sizes for it",
  soldOut: "Every colour and size is out of stock at Printful",
  gone: "No longer in Printful's catalog",
} as const;

/**
 * The DTG spots of a product that take a picture file, in Printful's order. A spot
 * that conflicts with one already taken (a large front over the front) is skipped,
 * because Printful prints only one of the two.
 */
export function dtgSpots(raw: Record<string, unknown>): CatalogSpot[] {
  const taken: CatalogSpot[] = [];
  const blocked = new Set<string>();
  for (const entry of list(raw.placements)) {
    const item = record(entry);
    if (!item) continue;
    const placement = str(item.placement ?? item.id);
    if (!placement || isLabel(placement)) continue;
    if (techniqueKey(item.technique ?? item.technique_key) !== "dtg") continue;
    const layers = list(item.layers).map((layer) => str(record(layer)?.type));
    if (layers.length > 0 && !layers.includes("file")) continue;
    if (blocked.has(placement) || taken.some((spot) => spot.placement === placement)) continue;
    taken.push({ placement, title: spotTitle(placement) });
    for (const other of list(item.conflicting_placements)) blocked.add(str(other));
  }
  return taken;
}

/** Decides one product from Printful's catalog list. */
export function classifyProduct(input: unknown): Verdict | null {
  const raw = record(input);
  const id = str(raw?.id);
  if (!raw || !id) return null;
  const name = str(raw.name) || `Printful ${id}`;
  const type = str(raw.type);
  const out = (reason: string): Verdict => ({ id, name, type, printable: false, reason, summary: null });

  if (raw.is_discontinued === true) return out(REASONS.discontinued);
  const techniques = list(raw.techniques).map((entry) => techniqueKey(record(entry)?.key ?? record(entry)?.technique_key));
  const group = groupFor(type, name);
  if (!group && !(wornElsewhere(type, name) && !techniques.includes("dtg"))) return out(REASONS.notClothing);

  if (!group || !techniques.includes("dtg")) {
    if (techniques.some((key) => ALL_OVER.has(key))) return out(REASONS.allOver);
    if (techniques.length > 0 && techniques.every((key) => key === "embroidery")) return out(REASONS.embroidery);
    return out(REASONS.otherTechnique);
  }
  const spots = dtgSpots(raw);
  if (spots.length === 0) return out(REASONS.noSpots);

  const colors = list(raw.colors).flatMap((entry) => {
    const color = record(entry);
    const colorName = str(color?.name);
    return colorName ? [{ name: colorName, hex: str(color?.value ?? color?.color_code) || "#111111" }] : [];
  });
  const summary: CatalogSummary = {
    id,
    name,
    type,
    ...(str(raw.brand) ? { brand: str(raw.brand) } : {}),
    ...(str(raw.model) ? { model: str(raw.model) } : {}),
    ...(str(raw.image) ? { imageUrl: str(raw.image) } : {}),
    group,
    description: str(raw.description).slice(0, 600),
    colors,
    sizes: list(raw.sizes).map(str).filter(Boolean),
    spots,
  };
  return { id, name, type, printable: true, reason: "", summary };
}

/* ---------------------------------------------------------------- prices */

export type CatalogPrices = {
  /** DTG wholesale price per variant id. */
  variants: Map<string, number>;
  /** Wholesale surcharge per placement. */
  spots: Map<string, number>;
  /** Printful's own title per placement, when it gives one. */
  titles: Map<string, string>;
  /** Embroidery wholesale price per variant id. Only the house tops' stitched spots use it. */
  stitchVariants: Map<string, number>;
  /** Embroidery surcharge per placement. */
  stitchSpots: Map<string, number>;
};

/** Reads `GET /v2/catalog-products/{id}/prices`. Unknown shapes read as no prices. */
export function readPrices(input: unknown): CatalogPrices {
  const prices: CatalogPrices = {
    variants: new Map(),
    spots: new Map(),
    titles: new Map(),
    stitchVariants: new Map(),
    stitchSpots: new Map(),
  };
  const data = record(input);
  for (const entry of list(record(data?.product)?.placements)) {
    const item = record(entry);
    const placement = str(item?.id ?? item?.placement);
    if (!item || !placement) continue;
    const technique = techniqueKey(item.technique_key ?? item.technique);
    const cents = printfulPriceCents(item);
    if (technique === "embroidery" && cents != null) prices.stitchSpots.set(placement, cents);
    if (technique && technique !== "dtg") continue;
    if (cents != null) prices.spots.set(placement, cents);
    const title = str(item.title).replace(/\s+print$/i, "");
    if (title) prices.titles.set(placement, title);
  }
  for (const entry of list(data?.variants)) {
    const item = record(entry);
    const id = str(item?.id ?? item?.catalog_variant_id);
    if (!item || !id) continue;
    for (const option of list(item.techniques)) {
      const technique = record(option);
      const key = techniqueKey(technique?.technique_key ?? technique?.technique);
      const cents = printfulPriceCents(technique);
      if (cents == null) continue;
      if (key === "dtg") prices.variants.set(id, cents);
      if (key === "embroidery") prices.stitchVariants.set(id, cents);
    }
  }
  return prices;
}

/**
 * Where Printful's prices are read. Prices differ by selling region, and which region bills a
 * US order isn't known until a real order at go-live, so both are read: no region, and North America.
 */
export function pricePaths(productId: string | number): string[] {
  const path = `/v2/catalog-products/${encodeURIComponent(String(productId))}/prices?currency=USD`;
  return [path, `${path}&selling_region_name=north_america`];
}

/**
 * Several reads of `/prices` (its pages, and both regions) as one, keeping the entry with the
 * higher list price for each variant's technique and each spot, so nothing is priced under either.
 */
export function higherPriceRead(reads: readonly unknown[]): Record<string, unknown> | null {
  let first: Record<string, unknown> | null = null;
  const higher = (known: Record<string, unknown> | undefined, item: Record<string, unknown>) =>
    known && (printfulPriceCents(known) ?? -1) >= (printfulPriceCents(item) ?? -1) ? known : item;
  const spots = new Map<string, Record<string, unknown>>();
  const variants = new Map<string, { item: Record<string, unknown>; techniques: Map<string, Record<string, unknown>> }>();
  for (const read of reads) {
    const data = record(read);
    if (!data) continue;
    first ??= data;
    for (const entry of list(record(data.product)?.placements)) {
      const item = record(entry);
      const key = str(item?.id ?? item?.placement);
      if (item && key) spots.set(key, higher(spots.get(key), item));
    }
    for (const entry of list(data.variants)) {
      const item = record(entry);
      const id = str(item?.id ?? item?.catalog_variant_id);
      if (!item || !id) continue;
      const known = variants.get(id) ?? { item, techniques: new Map() };
      for (const option of list(item.techniques)) {
        const technique = record(option);
        const key = techniqueKey(technique?.technique_key ?? technique?.technique);
        if (technique && key) known.techniques.set(key, higher(known.techniques.get(key), technique));
      }
      variants.set(id, known);
    }
  }
  if (!first) return null;
  return {
    ...first,
    product: { ...record(first.product), placements: [...spots.values()] },
    variants: [...variants.values()].map(({ item, techniques }) => ({ ...item, techniques: [...techniques.values()] })),
  };
}

/**
 * Whether every region's read came back whole: each has a prices payload, and all list the
 * same variants and spots. A region that came back empty or short would leave the other
 * region to price alone, which can be under what Printful bills, so callers treat it as failed.
 */
export function regionsAgree(regions: readonly (readonly unknown[])[]): boolean {
  const keys = regions.map((pages) => {
    const read = higherPriceRead(pages);
    const variants = list(read?.variants).map((item) => str(record(item)?.id)).sort().join();
    const spots = list(record(read?.product)?.placements).map((item) => str(record(item)?.id)).sort().join();
    return read ? `${variants}|${spots}` : null;
  });
  return keys.length > 0 && keys.every((key) => key != null && key === keys[0]);
}

/* -------------------------------------------------------------- variants */

export type CatalogPieceVariant = {
  /** Printful catalog variant id. */
  id: string;
  size: string;
  color: string;
  hex: string;
  imageUrl?: string;
  /** DTG wholesale price, in cents. */
  cents: number;
  /** Print area of each spot on this variant, in inches. */
  areas: { placement: string; widthIn: number; heightIn: number }[];
  /** Embroidery wholesale price, in cents, kept for a house top's stitched spots. */
  stitchCents?: number;
};

/** Reads `GET /v2/catalog-products/{id}/catalog-variants`, keeping only priced variants. */
/** A printable piece with everything the studio needs to design on it and order it. */
export type CatalogPiece = {
  /** The rules it was read under (`DETAIL_VERSION`). */
  v?: number;
  summary: CatalogSummary;
  variants: CatalogPieceVariant[];
  /** Printful's surcharge for each of a house top's stitched spots, in cents. */
  stitchSpotCents?: Record<string, number>;
};

/**
 * Bumped whenever the rules for reading a piece's details change, so every piece is read
 * again on the next sync runs instead of waiting a week, and a house piece's older copy is
 * passed over for a live read until then. 2: stock and print-size checks. 3: label print
 * areas. 4: stitched areas and prices on house pieces. 5: list prices, the higher of no
 * region and North America. 6: stitched areas and prices of the five new house pieces.
 * 7: embroidery availability on house tops.
 */
export const DETAIL_VERSION = 7;

/** Neck labels whose print areas are kept for the house tops, which offer them by hand. */
const LABEL_AREAS = new Set(["label_inside", "label_outside"]);

/**
 * `stitched` is a house top's stitched spots: their areas go after the labels, and each
 * variant keeps its embroidery price.
 */
export function readVariants(
  input: unknown,
  prices: CatalogPrices,
  spots: readonly CatalogSpot[],
  stitched: readonly string[] = [],
): CatalogPieceVariant[] {
  const wanted = new Set(spots.map((spot) => spot.placement));
  return list(input).flatMap((entry) => {
    const item = record(entry);
    const id = str(item?.id);
    const cents = prices.variants.get(id);
    if (!item || !id || cents == null) return [];
    const areas = list(item.placement_dimensions).flatMap((area) => {
      const dims = record(area);
      const placement = str(dims?.placement);
      const widthIn = Number(dims?.width);
      const heightIn = Number(dims?.height);
      if (!wanted.has(placement) || !(widthIn > 0) || !(heightIn > 0)) return [];
      return [{ placement, widthIn, heightIn }];
    });
    // The labels go after the spots, whatever order Printful sends, so the first area stays
    // the same. Printful lists the inside label five times; its own label strip is the smallest.
    const labels: CatalogPieceVariant["areas"] = [];
    for (const area of list(item.placement_dimensions)) {
      const dims = record(area);
      const placement = str(dims?.placement);
      const widthIn = Number(dims?.width);
      const heightIn = Number(dims?.height);
      if (wanted.has(placement) || !LABEL_AREAS.has(placement) || !(widthIn > 0) || !(heightIn > 0)) continue;
      const at = labels.findIndex((label) => label.placement === placement);
      if (at < 0) labels.push({ placement, widthIn, heightIn });
      else if (heightIn < labels[at]!.heightIn) labels[at] = { placement, widthIn, heightIn };
    }
    const stitches = stitched.flatMap((placement) => {
      const dims = list(item.placement_dimensions).map(record).find((area) => str(area?.placement) === placement);
      const widthIn = Number(dims?.width);
      const heightIn = Number(dims?.height);
      return !wanted.has(placement) && widthIn > 0 && heightIn > 0 ? [{ placement, widthIn, heightIn }] : [];
    });
    const stitchCents = stitched.length > 0 ? prices.stitchVariants.get(id) : undefined;
    const image = str(item.image);
    return [
      {
        id,
        size: str(item.size) || "One size",
        color: str(item.color) || "Default",
        // Empty when Printful gives no colour code, so a house piece can leave the colour out.
        hex: str(item.color_code),
        ...(image ? { imageUrl: image } : {}),
        cents,
        areas: [...areas, ...labels, ...stitches],
        ...(stitchCents != null ? { stitchCents } : {}),
      },
    ];
  });
}

/**
 * The variants Printful can make with `technique` (DTG unless asked) in the USA right now,
 * from `GET /v2/catalog-products/{id}/availability`. Anything else ("out of stock", "not
 * fulfillable", no entry for that technique at all) can't be ordered, so it isn't offered.
 */
export function readAvailability(input: unknown, technique = "dtg"): Set<string> {
  const inStock = new Set<string>();
  for (const entry of list(input)) {
    const item = record(entry);
    const id = str(item?.catalog_variant_id ?? item?.id);
    if (!item || !id) continue;
    const own = list(item.techniques).map(record).find((option) => techniqueKey(option?.technique ?? option?.technique_key) === technique);
    const regions = list(own?.selling_regions).map(record);
    const named = regions.filter((region) => str(region?.name));
    const local =
      named.length === 0
        ? regions
        : named.filter((region) => ["usa", "us", "united states"].includes(str(region?.name).toLowerCase()));
    if (local.some((region) => str(region?.availability).toLowerCase() === "in stock")) inStock.add(id);
  }
  return inStock;
}

/** A summary with Printful's prices on it: spot surcharges, spot titles and the starting price. */
export function pricedSummary(summary: CatalogSummary, prices: CatalogPrices, variants: readonly CatalogPieceVariant[]): CatalogSummary {
  // A spot counts only when Printful gives it a size on at least one variant: a spot with
  // no print area can't get a print file, and its price would be charged for nothing.
  const sized = new Set(variants.flatMap((variant) => variant.areas.map((area) => area.placement)));
  summary = { ...summary, spots: summary.spots.filter((spot) => sized.has(spot.placement)) };
  const charged = (placement: string) => {
    const extra = prices.spots.get(placement);
    return extra != null && extra > 0 ? extra : 0;
  };
  // Printful's variant price already pays for one print, but it lists a price for every
  // spot, that one included. When no spot comes back free, the front is the one the
  // variant price covers, so a front-only piece is never charged for its print twice.
  const included = summary.spots.some((spot) => charged(spot.placement) === 0)
    ? null
    : (summary.spots.find((spot) => spot.placement === "front") ??
        summary.spots.find((spot) => spot.placement === "front_large") ??
        summary.spots[0])?.placement;
  const spots = summary.spots.map((spot) => {
    const extra = spot.placement === included ? 0 : charged(spot.placement);
    return { ...spot, ...(extra > 0 ? { extraCents: extra } : {}) };
  });
  const cents = variants.map((variant) => variant.cents);
  // Colours and sizes as Printful actually sells them, in its order.
  const colors = [...new Map(variants.map((variant) => [variant.color, { name: variant.color, hex: variant.hex || "#111111" }])).values()];
  const sizes = [...new Set(variants.map((variant) => variant.size))];
  return {
    ...summary,
    spots,
    colors: colors.length > 0 ? colors : summary.colors,
    sizes: sizes.length > 0 ? sizes : summary.sizes,
    ...(cents.length > 0 ? { fromCents: Math.min(...cents) } : {}),
  };
}

/** The price a shopper sees on the cheapest variant, front print only. */
export function retailFromCents(summary: Pick<CatalogSummary, "fromCents">, markup: number): number | null {
  return summary.fromCents == null ? null : applyMarkup(summary.fromCents, markup);
}

const GARMENT_SIZES = ["XXS", "XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "5XL", "6XL"];
const SIZE_ALIASES: Record<string, string> = { XXL: "2XL", XXXL: "3XL", XXXXL: "4XL", XXXXXL: "5XL", "2XS": "XXS" };

/** Where a size sits from small to big, or null for a label that isn't a garment size ("One size", "11oz"). */
function sizeRank(size: string): number | null {
  const key = size.trim().toUpperCase();
  const rank = GARMENT_SIZES.indexOf(SIZE_ALIASES[key] ?? key);
  return rank < 0 ? null : rank;
}

/**
 * Sizes from small to big. Printful lists them in its own order (a tee came back "4XL" before
 * "XL"). Labels that aren't garment sizes keep their order, after the garment sizes.
 */
export function sortSizes<T extends string>(sizes: readonly T[]): T[] {
  return [...sizes].sort(compareSizes);
}

/** The same size, even under two names ("XXL" and "2XL"). */
export function sameSize(a: string, b: string): boolean {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const rank = sizeRank(a);
  return rank != null && rank === sizeRank(b);
}

/** Small before big, for sorting anything by its size. Stable sorts keep other labels in order. */
export function compareSizes(a: string, b: string): number {
  return (sizeRank(a) ?? GARMENT_SIZES.length) - (sizeRank(b) ?? GARMENT_SIZES.length);
}

/** "S to 3XL", "One size". */
export function sizeRange(sizes: readonly string[]): string {
  if (sizes.length === 0) return "";
  if (sizes.length === 1) return sizes[0]!;
  const sorted = sortSizes(sizes);
  return `${sorted[0]} to ${sorted.at(-1)}`;
}
