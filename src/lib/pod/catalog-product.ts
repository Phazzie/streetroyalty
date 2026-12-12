/**
 * A synced Printful piece as the studio's product: the DTG spots the studio prints, each
 * with its surcharge, and only the variants Printful priced. Sandbox and live both build
 * a non-house piece from this, so the studio shows the same piece either way.
 */
import { compareSizes, sortSizes, type CatalogPiece } from "./catalog-rules.ts";
import { sizeCode } from "./house-blanks.ts";
import { applyMarkup } from "./money.ts";
import { PRINT_DPI, type CatalogProduct, type CatalogVariant } from "./types.ts";

/** Where the provider finds synced pieces. Injected so the providers stay free of the database. */
export type PiecesSource = {
  piece(productId: string): Promise<CatalogPiece | null>;
  productForVariant(variantId: string): Promise<string | null>;
};

/** A stable id for a colour, so size pickers and the cart can tell colours apart. */
export function colorCodeFor(color: string): string {
  return color.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "color";
}

/** Each colour's sizes small to big, the colours in the order they first appear. */
export function bySize(variants: readonly CatalogVariant[]): CatalogVariant[] {
  const colours = new Map<string, CatalogVariant[]>();
  for (const variant of variants) {
    const key = variant.colorCode ?? variant.color;
    colours.set(key, [...(colours.get(key) ?? []), variant]);
  }
  return [...colours.values()].flatMap((sizes) => sizes.sort((a, b) => compareSizes(a.size, b.size)));
}

export function pieceVariants(piece: CatalogPiece, markup: number): CatalogVariant[] {
  const { summary } = piece;
  return bySize(piece.variants.map((variant) => ({
    id: variant.id,
    productId: summary.id,
    name: `${summary.name} / ${variant.color} / ${variant.size}`,
    size: variant.size,
    sizeCode: sizeCode(variant.size),
    color: variant.color,
    colorCode: colorCodeFor(variant.color),
    colorHex: variant.hex || "#111111",
    wholesaleCents: variant.cents,
    retailCents: applyMarkup(variant.cents, markup),
    currency: "USD",
    printAreas: variant.areas.map((area) => ({ ...area, dpi: PRINT_DPI })),
    ...(variant.imageUrl ? { imageUrl: variant.imageUrl } : {}),
    // The sync keeps only variants Printful has in stock for the USA.
    inStock: true,
  })));
}

export function pieceProduct(piece: CatalogPiece, markup: number): CatalogProduct {
  const { summary } = piece;
  return {
    id: summary.id,
    name: summary.name,
    type: summary.type,
    ...(summary.brand ? { brand: summary.brand } : {}),
    description: summary.description,
    ...(summary.imageUrl ? { imageUrl: summary.imageUrl } : {}),
    discontinued: false,
    techniques: [{ key: "dtg", title: "DTG printing", isDefault: true }],
    placements: summary.spots.map((spot) => ({
      placement: spot.placement,
      technique: "dtg",
      title: spot.title,
      ...(spot.extraCents && spot.extraCents > 0
        ? { extraRetailCents: applyMarkup(spot.extraCents, markup), extraWholesaleCents: spot.extraCents }
        : {}),
    })),
    colors: summary.colors.map((color) => ({ ...color, code: colorCodeFor(color.name) })),
    sizes: sortSizes(summary.sizes),
    variants: pieceVariants(piece, markup),
  };
}
