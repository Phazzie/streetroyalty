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

/** What the extra printed spots add, at retail or at Printful's price. An all-over piece prints whole, so nothing. */
export function extraSpotCents(
  product: CatalogProduct | null,
  spots: PrintedSpot[],
  aop: boolean,
  key: "extraRetailCents" | "extraWholesaleCents",
): number {
  return aop
    ? 0
    : spots.reduce(
        (sum, spot) => sum + (product?.placements.find((item) => item.placement === spot.placement)?.[key] ?? 0),
        0,
      );
}
