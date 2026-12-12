import { getSql } from "../db.ts";
import { storeKit, storeOwner, type StoreKit } from "./store-kit.ts";

/** A store's look and kit, with the name it sells under. Null when the owner has no store yet. */
export async function readStoreKit(ownerId: string): Promise<(StoreKit & { name: string }) | null> {
  const sql = await getSql();
  const rows = await sql<{
    name: string;
    look_json: string | null;
    kit_json: string | null;
    display_name: string | null;
    handle: string | null;
  }>`
    select s.name, s.look_json, s.kit_json, p.display_name, p.handle
    from stores s
    left join profiles p on p.user_id = s.owner_id
    where s.owner_id = ${ownerId}
  `;
  const row = rows[0];
  if (!row) return null;
  const owner = storeOwner(ownerId, row.name, row);
  return { name: owner.name, ...storeKit(row, owner) };
}
