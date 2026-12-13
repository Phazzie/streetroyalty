import { getSql } from "../db.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import type { CatalogProduct } from "../pod/types.ts";
import { activePrinter, catalogLookupId, findVariant } from "../studio/garment-bridge.ts";
import type { DesignRow } from "../studio/shared.server.ts";
import { pricePiece } from "./price.server.ts";

/**
 * Writes each design's current unit price back to `retail_cents`, so rack cards show
 * the price the piece has now. A designer's own price change is kept: `pricePiece`
 * still adds `price_delta_cents`. A piece the printer cannot price keeps its stored figure.
 * Stops at `deadline` so a catalog sync can still release its lock. The next run
 * continues after the last design this one finished, then starts over once every
 * design has been priced.
 */
export async function recomputeRetailCents(
  deadline = Date.now() + 60_000,
  now: () => number = Date.now,
): Promise<number> {
  const sql = await getSql();
  const saved = await sql<{ after_id: string | null }>`
    select after_id from retail_recompute where id = 1
  `;
  const after = saved[0]?.after_id ?? null;
  const rows = after
    ? await sql<DesignRow>`select * from designs where id > ${after} order by id`
    : await sql<DesignRow>`select * from designs order by id`;
  const printer = activePrinter(readPodMode(process.env));
  const products = new Map<string, CatalogProduct>();
  let updated = 0;
  let last = after;
  let finished = true;
  for (const row of rows) {
    if (now() > deadline) {
      finished = false;
      break;
    }
    try {
      const lookup = catalogLookupId(
        printer,
        row.template_id ?? row.product_id,
        row.provider_catalog_id,
      );
      if (lookup) {
        let product = products.get(lookup);
        if (!product) {
          product = await getPodProvider().getProduct(lookup);
          products.set(lookup, product);
        }
        const variant = findVariant(product, printer, row.variant_id);
        const priced = variant ? pricePiece(row, product, variant) : null;
        if (priced && priced.unitCents !== Number(row.retail_cents)) {
          // Leave a price the designer changed after this row was read.
          const written = await sql<{ id: string }>`
            update designs set retail_cents = ${priced.unitCents}
            where id = ${row.id}
              and retail_cents = ${row.retail_cents}
              and coalesce(price_delta_cents, 0) = ${Number(row.price_delta_cents ?? 0)}
              and updated_at = ${row.updated_at}
            returning id
          `;
          if (written.length > 0) updated += 1;
        }
      }
    } catch (error) {
      console.error("retail recompute", row.id, error);
    }
    last = row.id;
  }
  const next = finished ? null : last;
  await sql`
    insert into retail_recompute (id, after_id) values (1, ${next})
    on conflict (id) do update set after_id = ${next}
  `;
  return updated;
}
