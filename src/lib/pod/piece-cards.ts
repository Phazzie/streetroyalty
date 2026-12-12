/**
 * What the All pieces screen shows for each piece. Pure and safe on the client: the
 * server builds the cards from the synced catalog and the house pieces, with the
 * shop's markup already on every price.
 */
import { PIECE_GROUPS, groupFor, shapeForGroup, sizeRange, type CatalogSummary, type PieceGroup } from "./catalog-rules.ts";
import { isStitched, STITCHED } from "./embroidery.ts";
import { HOUSE_BLANKS, blankDrawShape, type HouseBlank } from "./house-blanks.ts";
import { applyMarkup } from "./money.ts";

export type PieceCard = {
  /** What the studio opens: a house piece's own id, else Printful's catalog id. */
  id: string;
  printfulId: string;
  name: string;
  maker: string;
  imageUrl?: string;
  group: PieceGroup;
  /** The drawn garment to show when there is no photo. */
  shape: string;
  /** Each print spot. House pieces also know the spot's print area, in inches. */
  spots: { placement: string; title: string; extraCents: number; widthIn?: number; heightIn?: number }[];
  colors: { name: string; hex: string }[];
  sizes: string;
  /** Retail price of the cheapest variant with a front print. */
  fromCents: number;
  /** One of the shop's own regular pieces. */
  house: boolean;
};

export type PieceShelf = { key: PieceGroup; title: string; pieces: PieceCard[] };

function houseGroup(blank: HouseBlank): PieceGroup {
  return groupFor(blank.type, blank.name) ?? "tees";
}

/**
 * `labels` shows the neck label spots and a printed top's stitched spots. Practice mode
 * always offers them; live mode offers them only after reading Printful's product and
 * prices (printful.ts), which a card never reads, so live cards leave them off. A hat's
 * own stitched spots always show.
 */
export function houseCard(blank: HouseBlank, markup: number, labels = false): PieceCard {
  const cents = blank.colors.flatMap((color) => Object.values(color.variants).map((variant) => variant.cents));
  return {
    id: blank.id,
    printfulId: String(blank.printfulId),
    name: blank.name,
    maker: blank.model,
    group: houseGroup(blank),
    shape: blankDrawShape(blank),
    spots: blank.placements
      .filter((spot) => labels || (!/^label_/.test(spot.placement) && (blank.technique === STITCHED || !isStitched(spot))))
      .map((spot) => ({
      placement: spot.placement,
      title: spot.title,
      extraCents: spot.extraCents > 0 ? applyMarkup(spot.extraCents, markup) : 0,
      widthIn: spot.widthIn,
      heightIn: spot.heightIn,
    })),
    colors: blank.colors.map((color) => ({ name: color.name, hex: color.hex })),
    sizes: sizeRange(blank.sizes),
    fromCents: applyMarkup(Math.min(...cents), markup),
    house: true,
  };
}

export function catalogCard(summary: CatalogSummary, markup: number): PieceCard | null {
  if (summary.fromCents == null) return null;
  return {
    id: summary.id,
    printfulId: summary.id,
    name: summary.name,
    maker: [summary.brand, summary.model].filter(Boolean).join(" "),
    ...(summary.imageUrl ? { imageUrl: summary.imageUrl } : {}),
    group: summary.group,
    shape: shapeForGroup(summary.group),
    spots: summary.spots.map((spot) => ({
      placement: spot.placement,
      title: spot.title,
      extraCents: spot.extraCents && spot.extraCents > 0 ? applyMarkup(spot.extraCents, markup) : 0,
    })),
    colors: summary.colors,
    sizes: sizeRange(summary.sizes),
    fromCents: applyMarkup(summary.fromCents, markup),
    house: false,
  };
}

/**
 * Every piece on its shelf, house pieces first on each. A synced Printful product that is
 * also a house piece shows once, as the house piece, so it opens the studio's own colours.
 */
export function shelves(summaries: readonly CatalogSummary[], markup: number, options: { labels?: boolean } = {}): PieceShelf[] {
  const houseIds = new Set(HOUSE_BLANKS.map((blank) => String(blank.printfulId)));
  const cards = [
    ...HOUSE_BLANKS.map((blank) => houseCard(blank, markup, options.labels === true)),
    ...summaries.filter((summary) => !houseIds.has(summary.id)).flatMap((summary) => catalogCard(summary, markup) ?? []),
  ];
  return PIECE_GROUPS.map((group) => ({
    key: group.key,
    title: group.title,
    pieces: cards
      .filter((card) => card.group === group.key)
      .sort((a, b) => Number(b.house) - Number(a.house) || a.fromCents - b.fromCents || a.name.localeCompare(b.name)),
  })).filter((shelf) => shelf.pieces.length > 0);
}
