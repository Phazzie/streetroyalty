/**
 * The drift check: where a house piece's hand prices (house-blanks.ts) sit under what Printful
 * charges. Pure, so it runs offline on pasted pages and live on fresh ones
 * (house-prices.live.test.ts).
 */
import { higherPriceRead, readPrices } from "./catalog-rules.ts";
import { STITCHED } from "./embroidery.ts";
import type { HouseBlank } from "./house-blanks.ts";

/**
 * One plain line for each hand figure under Printful's, read from every page of
 * `/v2/catalog-products/{id}/prices` for the blank (both reads, see `pricePaths`). Empty means
 * none. A hand figure over Printful's is fine: prices are never lowered to match.
 */
export function houseDrift(blank: HouseBlank, pages: readonly unknown[]): string[] {
  const prices = readPrices(higherPriceRead(pages));
  const stitchedBlank = blank.technique === STITCHED;
  const variantPrices = stitchedBlank ? prices.stitchVariants : prices.variants;
  const drift: string[] = [];
  for (const color of blank.colors) {
    for (const [size, known] of Object.entries(color.variants)) {
      const name = `${blank.id} ${color.code} ${size} (${known.id})`;
      const theirs = variantPrices.get(String(known.id));
      if (theirs == null) drift.push(`${name}: not in Printful's prices`);
      else if (known.cents < theirs) drift.push(`${name}: ours ${known.cents}, Printful ${theirs}`);
    }
  }
  // A stitched spot on a printed top also covers the most embroidery costs over DTG on any variant.
  let gap = 0;
  for (const [id, dtg] of prices.variants) gap = Math.max(gap, (prices.stitchVariants.get(id) ?? dtg) - dtg);
  const front = stitchedBlank ? "embroidery_front" : "front";
  for (const spot of blank.placements) {
    const name = `${blank.id} ${spot.placement}`;
    const technique = spot.technique ?? blank.technique;
    const theirs = (technique === STITCHED ? prices.stitchSpots : prices.spots).get(spot.placement);
    if (theirs == null) {
      drift.push(`${name}: not in Printful's placements`);
    } else if (spot.extraCents === 0) {
      // The variant price includes one placement: only the front may ride on it.
      if (spot.placement !== front) drift.push(`${name}: free here, but only the front comes with the piece`);
    } else {
      const needed = technique === blank.technique ? theirs : Math.max(theirs, gap);
      if (spot.extraCents < needed) drift.push(`${name}: ours ${spot.extraCents}, Printful ${needed}`);
    }
  }
  return drift;
}
