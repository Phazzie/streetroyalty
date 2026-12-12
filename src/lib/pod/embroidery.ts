/**
 * Stitched spots. Printful embroiders them from the same flat picture the studio exports
 * and turns the art into thread itself. Pure, safe on the client.
 */

/** Printful's technique key for a stitched spot. */
export const STITCHED = "embroidery";

/** A spot Printful stitches instead of printing. Every stitched placement starts with `embroidery_`. */
export function isStitched(spot: { technique?: string; placement?: string }): boolean {
  return spot.technique === STITCHED || /^embroidery_/.test(spot.placement ?? "");
}

/** Shown under a stitched spot in the studio until stitch mode checks the art. */
export const STITCH_TIP = "Stitched: bold shapes and up to 6 thread colours work best. Fine lines and photos don't.";
