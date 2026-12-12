/**
 * Stitched spots. Printful embroiders them from the same flat picture the studio exports
 * and turns the art into thread itself. Pure, safe on the client.
 */

import { formatMoney } from "./money.ts";

/** Printful's technique key for a stitched spot. */
export const STITCHED = "embroidery";

/** A spot Printful stitches instead of printing. Every stitched placement starts with `embroidery_`. */
export function isStitched(spot: { technique?: string; placement?: string }): boolean {
  return spot.technique === STITCHED || /^embroidery_/.test(spot.placement ?? "");
}

/** Shown under a stitched spot in the studio until stitch mode checks the art. */
export const STITCH_TIP = "Stitched: bold shapes and up to 6 thread colours work best. Fine lines and photos don't.";

/**
 * Printful's one-time fee for turning one stitched file into thread, at its top figure so the
 * quote is never short. One fee for each stitched spot: every spot is its own file.
 */
export const STITCH_FEE_CENTS_PER_SPOT = 650;

type FeeSpot = { technique?: string; placement?: string; printFileId?: string | null };

/** The stitch file fee a saved piece's spots carry: one for each stitched spot that has its file. */
export function stitchFeeCents(spots: readonly FeeSpot[]): number {
  return spots.filter((spot) => isStitched(spot) && Boolean(spot.printFileId)).length * STITCH_FEE_CENTS_PER_SPOT;
}

/** True when this size has a print area for every stitched spot: Printful stitches it in this size today. */
export function stitchesIn(
  variant: { printAreas: readonly { placement: string }[] },
  spots: readonly { technique?: string; placement?: string }[],
): boolean {
  return spots.filter(isStitched).every((spot) => variant.printAreas.some((area) => area.placement === spot.placement));
}

/** The fee the studio quotes before saving: every printed spot gets its own file when it is saved. */
export function stitchQuoteCents(printed: readonly { placement: string; technique?: string }[]): number {
  return printed.filter(isStitched).length * STITCH_FEE_CENTS_PER_SPOT;
}

/** How the fee is charged: Printful's own terms, true whatever the piece already paid. */
export const STITCH_FEE_RATE = `${formatMoney(STITCH_FEE_CENTS_PER_SPOT)} for each stitched spot's file, once per file`;

/**
 * Said when a stitched piece is published without the fee agreed, by the server and the
 * studio alike. The server knows how many of its files are new and names what publishing
 * adds; the studio doesn't, so it says the rate.
 */
export function stitchFeeRefusal(newFiles?: number): string {
  const adds =
    newFiles && newFiles > 0
      ? `, and publishing adds ${newFiles === 1 ? "1 new file" : `${newFiles} new files`}: ${formatMoney(newFiles * STITCH_FEE_CENTS_PER_SPOT)}`
      : "";
  return `This piece is stitched. Printful charges ${STITCH_FEE_RATE}${adds}. Tick the box to agree it comes out of what this piece earns, then publish.`;
}
