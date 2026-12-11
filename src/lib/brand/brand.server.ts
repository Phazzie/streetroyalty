import { getSql } from "../db.ts";
import { storeIdFor } from "../stores/stores.server.ts";
import { brandOf, type PieceBrand } from "./brand.ts";

/**
 * The brand a maker's pieces sell under. The name is the maker's current display name,
 * the one their store page shows (the store row keeps the name it was opened with); the
 * logo and accent come from the store's look.
 */
export async function brandForMaker(makerId: string): Promise<PieceBrand | null> {
  const sql = await getSql();
  const rows = await sql<{ display_name: string | null; name: string | null; look_json: string | null }>`
    select p.display_name, s.name, s.look_json
    from stores s
    left join profiles p on p.user_id = s.owner_id
    where s.id = ${storeIdFor(makerId)}
  `;
  const row = rows[0];
  if (!row) return brandOf(makerId, null);
  const name = String(row.display_name ?? "").trim() || row.name;
  return brandOf(makerId, { name, look_json: row.look_json });
}
