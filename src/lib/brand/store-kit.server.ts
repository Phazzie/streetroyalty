import { getSql } from "../db.ts";
import type { StoreLook } from "../stores/look.ts";
import { storeKit, storeLook, storeOwner, type StoreKit } from "./store-kit.ts";

/** Just a store's look, for a page that shows it and needs no kit. Null with no store yet. */
export async function readStoreLook(ownerId: string): Promise<StoreLook | null> {
  const sql = await getSql();
  const rows = await sql<{ look_json: string | null }>`
    select look_json from stores where owner_id = ${ownerId}
  `;
  return rows[0] ? storeLook(rows[0]) : null;
}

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
