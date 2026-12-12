import type { CatalogProduct, DesignLayer } from "@/lib/pod/types";
import { shownLayers } from "@/lib/studio/layers";

export type PrintedSpot = { placement: string; layers: DesignLayer[] };

/** Every spot of this blank that has layers, shown or hidden, in the blank's own order. The spot on screen reads from `layers`. */
export function keptSpots(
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

/** Every spot of this blank that prints: it has a layer that is not hidden. */
export function printedSpots(
  product: CatalogProduct | null,
  placement: string,
  layers: DesignLayer[],
  spotLayers: Record<string, DesignLayer[]>,
): PrintedSpot[] {
  return keptSpots(product, placement, layers, spotLayers).filter((spot) => shownLayers(spot).length > 0);
}

/**
 * How a save sends the kept spots. The main spot is the one on screen when it prints,
 * else the first that prints. Every other spot rides along; only those that print get a
 * print file. Null when no spot has layers.
 */
export function spotsToSave(
  kept: PrintedSpot[],
  placement: string,
): { main: PrintedSpot; rest: (PrintedSpot & { prints: boolean })[] } | null {
  const prints = (spot: PrintedSpot) => shownLayers(spot).length > 0;
  const main = kept.find((spot) => spot.placement === placement && prints(spot)) ?? kept.find(prints) ?? kept[0];
  if (!main) return null;
  return {
    main,
    rest: kept.filter((spot) => spot !== main).map((spot) => ({ ...spot, prints: prints(spot) })),
  };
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
