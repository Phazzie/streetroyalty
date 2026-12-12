import type { CatalogProduct, DesignLayer } from "@/lib/pod/types";

export type PrintedSpot = { placement: string; layers: DesignLayer[] };

/** Every spot of this blank that has art, in the blank's own order. The spot on screen reads from `layers`. */
export function printedSpots(
  product: CatalogProduct | null,
  placement: string,
  layers: DesignLayer[],
  spotLayers: Record<string, DesignLayer[]>,
): PrintedSpot[] {
  return (product?.placements ?? [])
    .map((item) => ({
      placement: item.placement,
      layers: item.placement === placement ? layers : (spotLayers[item.placement] ?? []),
    }))
    .filter((spot) => spot.layers.length > 0);
}

/** What the extra printed spots add, at retail or at Printful's price. */
export function extraSpotCents(
  product: CatalogProduct | null,
  spots: PrintedSpot[],
  key: "extraRetailCents" | "extraWholesaleCents",
): number {
  return spots.reduce(
    (sum, spot) => sum + (product?.placements.find((item) => item.placement === spot.placement)?.[key] ?? 0),
    0,
  );
}

/**
 * Each pair of printed spots the printer prints only one of, once, as `[earlier, later]` in
 * the spots' own order. `printed` is the spots that have art. A pair counts when either
 * side lists the other.
 */
export function clashPairs(
  spots: readonly { placement: string; conflicts?: readonly string[] }[],
  printed: readonly string[],
): [string, string][] {
  const has = new Set(printed);
  const shown = spots.filter((spot) => has.has(spot.placement));
  const pairs: [string, string][] = [];
  shown.forEach((earlier, index) => {
    for (const later of shown.slice(index + 1)) {
      if (earlier.conflicts?.includes(later.placement) || later.conflicts?.includes(earlier.placement)) {
        pairs.push([earlier.placement, later.placement]);
      }
    }
  });
  return pairs;
}

/** The pairs of printed spots this product says can't be printed together. The save and the design check both use it. */
export function spotClashes(product: CatalogProduct | null, printed: readonly string[]): [string, string][] {
  return clashPairs(product?.placements ?? [], printed);
}
