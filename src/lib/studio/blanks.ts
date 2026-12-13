import { PRINT_DPI, type CatalogProduct, type CatalogVariant, type PrintArea } from "@/lib/pod/types";

/** A blank as the studio's picker lists it. */
export type CatalogCard = {
  id: string;
  name: string;
  type: string;
  imageUrl?: string;
};

/** What tells two colours of a blank apart: the stable code when there is one. */
export function colorKey(item: { color: string; colorCode?: string }): string {
  return item.colorCode ?? item.color;
}

/** One variant per colour, in the blank's own order, for the swatches. */
export function colorSwatches(product: CatalogProduct | null): CatalogVariant[] {
  return product ? [...new Map(product.variants.map((item) => [colorKey(item), item])).values()] : [];
}

/** The sizes the picked colour comes in. */
export function sizesInColor(product: CatalogProduct | null, variant: CatalogVariant | null): CatalogVariant[] {
  return product?.variants.filter((item) => colorKey(item) === (variant ? colorKey(variant) : "")) ?? [];
}

/** The colours a blank comes in, by name, as the design partner talks about them. */
export function namedColors(detail: CatalogProduct): { name: string; hex: string }[] {
  return [...new Map(detail.variants.map((item) => [item.color, { name: item.color, hex: item.colorHex }])).values()];
}

/** True for a neck or inside label, which is never a print spot to fall back to. */
export function isLabelArea(placement: string): boolean {
  return /label/.test(placement);
}

/**
 * The area for a spot, or the first area that is not a label. A live variant can list
 * `label_inside_dtf` first, and that size must not stand in for a missing spot.
 */
export function fallbackPrintArea(
  areas: readonly PrintArea[] | undefined,
  placement: string,
): PrintArea | undefined {
  return areas?.find((item) => item.placement === placement) ?? areas?.find((item) => !isLabelArea(item.placement));
}

/** The print area of one spot on this variant, with a safe stand-in while the catalog loads. */
export function printAreaFor(variant: CatalogVariant | null, placement: string): PrintArea {
  return (
    fallbackPrintArea(variant?.printAreas, placement) ?? { placement, widthIn: 12, heightIn: 16, dpi: PRINT_DPI }
  );
}

/** The spot to stay on after a blank change: the same one when the new blank has it, else its first. */
export function keepPlacement(detail: CatalogProduct, current: string): string {
  return detail.placements.some((item) => item.placement === current)
    ? current
    : (detail.placements[0]?.placement ?? "front");
}

/** The blanks the design partner may move a piece to. */
export function chatBlanks(catalog: CatalogCard[]): { id: string; name: string; type: string }[] {
  return catalog.map((item) => ({ id: item.id, name: item.name, type: item.type }));
}

/** The hoodie the Chey Society walk-through plays on, or null when the shop has none. */
export function demoHoodieId(catalog: CatalogCard[]): string | null {
  return catalog.find((item) => /hoodie/i.test(`${item.type} ${item.name}`))?.id ?? null;
}
