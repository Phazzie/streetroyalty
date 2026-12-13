import { stitchQuoteCents } from "../pod/embroidery.ts";
import { readMarkup } from "../pod/index.ts";
import type { CatalogProduct, CatalogVariant } from "../pod/types.ts";
import {
  designSpots,
  spotExtraCents,
  spotExtraWholesaleCents,
  type DesignRow,
} from "../studio/shared.server.ts";
import { readMoneyFees } from "../made/money-settings.ts";
import { floorWithFee, makingCentsOf, unitCents, type PriceRules } from "./pricing.ts";
import { readStoreSettings } from "./settings.ts";

/** The store rules and the card fee in use now, read from settings. */
export function livePriceRules(): Required<PriceRules> {
  const { houseBps, minKeepCents } = readStoreSettings();
  return { houseBps, minKeepCents, fees: readMoneyFees() };
}

export type PiecePrice = {
  /** The site price for this size: the printer's price times the markup, plus spots. */
  siteCents: number;
  /** What making one costs. */
  makingCents: number;
  /** The lowest price the designer may ask. */
  floorCents: number;
  /** What a buyer pays. */
  unitCents: number;
};

/**
 * The one place a piece's price is worked out, for the bag, checkout, the piece page and
 * the designer's price box. Null when the printer has no price for that size.
 */
export function pricePiece(
  row: DesignRow,
  product: CatalogProduct,
  variant: Pick<CatalogVariant, "retailCents" | "wholesaleCents">,
): PiecePrice | null {
  if (variant.retailCents == null) return null;
  const placements = designSpots(row).map((spot) => spot.placement);
  const siteCents = variant.retailCents + spotExtraCents(product, placements);
  const makingCents = makingCentsOf({
    wholesaleCents: variant.wholesaleCents,
    extraWholesaleCents: spotExtraWholesaleCents(product, placements),
    siteCents,
    markup: readMarkup(process.env),
  });
  const rules = livePriceRules();
  // The fee stays unpaid until a sale covers it, and stays due after a refund once Printful
  // has stitched the file, so the floor keeps the fee for as long as the piece is stitched.
  const stitchFeeCents = stitchQuoteCents(designSpots(row));
  return {
    siteCents,
    makingCents,
    floorCents: floorWithFee(makingCents, stitchFeeCents, rules),
    unitCents: unitCents({
      siteCents,
      makingCents,
      deltaCents: Number(row.price_delta_cents ?? 0),
      rules,
      stitchFeeCents,
    }),
  };
}
