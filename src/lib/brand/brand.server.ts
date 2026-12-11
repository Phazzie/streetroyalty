import { getSql } from "../db.ts";
import { storeIdFor } from "../stores/stores.server.ts";
import { brandOf, type PieceBrand } from "./brand.ts";

/** The brand a maker's pieces sell under, read from their store. */
export async function brandForMaker(makerId: string): Promise<PieceBrand | null> {
  const sql = await getSql();
  const rows = await sql<{ name: string | null; look_json: string | null }>`
    select name, look_json from stores where id = ${storeIdFor(makerId)}
  `;
  return brandOf(makerId, rows[0] ?? null);
}
