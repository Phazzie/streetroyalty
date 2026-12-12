import { mixedExtraCents } from "@/lib/pod/embroidery";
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
 * How a save sends the kept spots. The main spot is the first that prints, in the blank's
 * order (as before, and as the drawn mockup does), so which spot is on screen at save time
 * never changes it. Every other spot rides along; only those that print get a print file.
 * Null when no spot has layers.
 */
export function spotsToSave(
  kept: PrintedSpot[],
): { main: PrintedSpot; rest: (PrintedSpot & { prints: boolean })[] } | null {
  const prints = (spot: PrintedSpot) => shownLayers(spot).length > 0;
  const main = kept.find(prints) ?? kept[0];
  if (!main) return null;
  return {
    main,
    rest: kept.filter((spot) => spot !== main).map((spot) => ({ ...spot, prints: prints(spot) })),
  };
}

/** What the extra printed spots add, and the mix charge of a piece printed and stitched, at retail or at Printful's price. */
export function extraSpotCents(
  product: CatalogProduct | null,
  spots: PrintedSpot[],
  key: "extraRetailCents" | "extraWholesaleCents",
): number {
  return (
    spots.reduce(
      (sum, spot) => sum + (product?.placements.find((item) => item.placement === spot.placement)?.[key] ?? 0),
      0,
    ) +
    mixedExtraCents(
      product,
      spots.map((spot) => spot.placement),
      key === "extraRetailCents" ? "retail" : "wholesale",
    )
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
