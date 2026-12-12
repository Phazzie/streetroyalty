/**
 * The one way a store's look and kit are read.
 *
 * The look always comes from look_json: every version of the code writes it, so a page
 * never changes during a deploy or after a rollback. The kit is the look plus whatever
 * a look doesn't hold (extra colours, garment colours, voice, rules), from kit_json.
 * A house shop's kit is its file; a database row is never trusted as one.
 */
import { readLook, type StoreLook } from "../stores/look.ts";
import { houseKitForMaker, isHouseShop } from "./house.ts";
import { kitFromLook, kitWithLook, parseKit, readKit, type BrandKit } from "./kit.ts";

export type StoreKitRow = { look_json: string | null; kit_json?: string | null };

/** Whose store it is. The kit's id, name and handle come from here, never from the kit. */
export type StoreOwner = { id: string; name: string; handle: string };

export type StoreKit = {
  look: StoreLook;
  kit: BrandKit;
  /** A house shop: its kit is the file, and its row keeps only its look. */
  house: boolean;
  /** kit_json is a version this code can't read. Leave it exactly as it is. */
  refused: boolean;
};

/** The store's name is the owner's display name, else the name it was opened with. */
export function storeOwner(
  id: string,
  storeName: string,
  profile: { display_name?: string | null; handle?: string | null } | null,
): StoreOwner {
  const name = String(profile?.display_name ?? "").trim() || storeName;
  return { id, name, handle: profile?.handle ?? "" };
}

/** A store's look: always look_json, which every version of the code writes. */
export function storeLook(row: StoreKitRow | null): StoreLook {
  return readLook(row?.look_json);
}

export function storeKit(row: StoreKitRow | null, owner: StoreOwner): StoreKit {
  const look = storeLook(row);
  const file = houseKitForMaker(owner.id);
  if (file && isHouseShop(file)) {
    return { look, kit: parseKit(file, "house"), house: true, refused: false };
  }
  const identity = { name: owner.name, handle: owner.handle };
  const raw = row?.kit_json;
  const stored = raw?.trim() ? readKit(raw, identity) : null;
  // A stale kit_json (the copy 0031 made, or one old code saved past) never shows an old look.
  const base = stored?.ok ? stored.kit : kitFromLook(look, identity);
  return { look, kit: kitWithLook(base, look), house: false, refused: stored?.ok === false };
}
