import { readMarkup } from "../pod/index.ts";
import type { CatalogProduct, CatalogVariant } from "../pod/types.ts";
import { isAopProduct } from "../studio/garments.ts";
import {
  designSpots,
  spotExtraCents,
  spotExtraWholesaleCents,
  type DesignRow,
} from "../studio/shared.server.ts";
import { floorCents, makingCentsOf, unitCents } from "./pricing.ts";
import { readStoreSettings } from "./settings.ts";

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
  const templateId = row.template_id ?? row.product_id;
  const placements = isAopProduct(templateId) ? [] : designSpots(row).map((spot) => spot.placement);
  const siteCents = variant.retailCents + spotExtraCents(product, placements);
  const makingCents = makingCentsOf({
    wholesaleCents: variant.wholesaleCents,
    extraWholesaleCents: spotExtraWholesaleCents(product, placements),
    siteCents,
    markup: readMarkup(process.env),
  });
  const rules = readStoreSettings();
  return {
    siteCents,
    makingCents,
    floorCents: floorCents(makingCents, rules),
    unitCents: unitCents({
      siteCents,
      makingCents,
      deltaCents: Number(row.price_delta_cents ?? 0),
      rules,
    }),
  };
}
