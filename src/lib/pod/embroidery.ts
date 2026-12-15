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

/**
 * Printed and stitched spots on one piece. Printful says it makes them ("Print and stitch on a
 * single product"), but no draft order from this shop has proven it. Live mode offers mixed
 * pieces only once a real Printful draft order has taken one; practice mode always does.
 */
export const MIXED_LIVE = false;

/** True when the techniques hold a stitched one and at least one other. */
export function isMixed(techniques: Iterable<string>): boolean {
  const kinds = new Set(techniques);
  return kinds.has(STITCHED) && kinds.size > 1;
}

type MixProduct = {
  placements: readonly { placement: string; technique: string; extraRetailCents?: number; extraWholesaleCents?: number }[];
  /** What a piece that is both printed and stitched adds, at retail. */
  mixedExtraRetailCents?: number;
  /** What a piece that is both printed and stitched adds, at Printful's price. */
  mixedExtraWholesaleCents?: number;
};

/**
 * The mix charge these spots add. Printful may price a printed and stitched piece as a stitched
 * one, whose price pays for one stitched spot and none printed: then the printed spot our price
 * gives free (the front) costs extra. So the charge applies when the spots hold a stitched spot
 * and a free printed one. The first placement is the piece's main spot: a printed one the
 * product no longer lists (an older piece the cart still sends) is priced free, so it counts as
 * the free printed spot. Any other spot the product doesn't list is left out.
 */
export function mixedExtraCents(
  product: MixProduct | null | undefined,
  placements: readonly string[],
  key: "retail" | "wholesale",
): number {
  if (!product) return 0;
  const [main] = placements;
  const listed = [...new Set(placements)].flatMap((placement) => {
    const found = product.placements.find((item) => item.placement === placement);
    return found ? [found] : [];
  });
  const oldMain = main != null && !isStitched({ placement: main }) && !product.placements.some((item) => item.placement === main);
  const chosenLegs = product.placements.some((item) => item.placement === "front")
    ? []
    : product.placements.filter(
        (item) => item.placement.startsWith("leg_") && placements.includes(item.placement),
      );
  const freeLeg = chosenLegs[0]?.placement;
  const freePrinted =
    oldMain ||
    listed.some(
      (spot) =>
        spot.technique !== STITCHED &&
        ((!spot.extraWholesaleCents && !spot.extraRetailCents) || spot.placement === freeLeg),
    );
  if (!freePrinted || !listed.some((spot) => spot.technique === STITCHED)) return 0;
  return (key === "retail" ? product.mixedExtraRetailCents : product.mixedExtraWholesaleCents) ?? 0;
}
