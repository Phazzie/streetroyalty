import { getSql } from "../db.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import { activePrinter, catalogLookupId, findVariant } from "../studio/garment-bridge.ts";
import type { DesignRow } from "../studio/shared.server.ts";
import { pricePiece } from "./price.server.ts";

/**
 * Writes each design's current unit price back to `retail_cents`, so rack cards show
 * the price the piece has now. A designer's own price change is kept: `pricePiece`
 * still adds `price_delta_cents`. A piece the printer cannot price keeps its stored figure.
 */
export async function recomputeRetailCents(): Promise<number> {
  const sql = await getSql();
  const rows = await sql<DesignRow>`select * from designs`;
  const printer = activePrinter(readPodMode(process.env));
  let updated = 0;
  for (const row of rows) {
    try {
      const lookup = catalogLookupId(
        printer,
        row.template_id ?? row.product_id,
        row.provider_catalog_id,
      );
      if (!lookup) continue;
      const product = await getPodProvider().getProduct(lookup);
      const variant = findVariant(product, printer, row.variant_id);
      const priced = variant ? pricePiece(row, product, variant) : null;
      if (!priced || priced.unitCents === Number(row.retail_cents)) continue;
      await sql`update designs set retail_cents = ${priced.unitCents} where id = ${row.id}`;
      updated += 1;
    } catch {
      // Leave the stored price when the printer cannot be read for this piece.
    }
  }
  return updated;
}
