/**
 * The brand a piece sells under: its store's name, mark and accent. A hang tag, a story
 * card or a maker's mark shows the piece's own brand, never the site's, so a designer's
 * buyers see the designer's name.
 */
import { readLook, type StoreLook } from "../stores/look.ts";
import { HOUSE_KITS, houseKitForMaker, isHouseShop } from "./house.ts";

export type PieceBrand = {
  name: string;
  /** A picture URL (a path or a data URL), or null when the brand has no mark yet. */
  mark: string | null;
  /** #rrggbb. */
  accent: string;
};

/** House brands whose marks ship with the site rather than being uploaded: the house shop kits. */
export const HOUSE_BRANDS: readonly (PieceBrand & {
  makerId: string;
  handle: string;
  mark: string;
  /** The card the mark sits on where a maker's mark is shown. */
  markGround: string;
})[] = HOUSE_KITS.filter(isHouseShop).map((kit) => ({
  makerId: kit.house.makerId,
  handle: kit.handle,
  name: kit.name,
  mark: kit.marks.primary,
  markGround: kit.house.markGround,
  accent: kit.palette.accent,
}));

export function houseBrandByHandle(handle: string) {
  const wanted = handle.trim().toLowerCase();
  return HOUSE_BRANDS.find((brand) => brand.handle === wanted) ?? null;
}

export function houseBrandByMaker(makerId: string) {
  return HOUSE_BRANDS.find((brand) => brand.makerId === makerId) ?? null;
}

/**
 * A piece's brand from its maker and their store row. A house brand keeps its own mark;
 * a designer's store brings its name, its uploaded logo and its accent. Null when the
 * maker has no store yet, so the site's own name stands in.
 */
export function brandOf(
  makerId: string,
  store: { name: string | null; look_json: string | null } | null,
): PieceBrand | null {
  // A store's look always comes from look_json (see ./store-kit.ts), so this needs no kit.
  return brandFromLook(makerId, store && { name: store.name, look: readLook(store.look_json) });
}

/** brandOf for a store whose look has been read already. */
export function brandFromLook(
  makerId: string,
  store: { name: string | null; look: StoreLook } | null,
): PieceBrand | null {
  // The label's own pieces are the site's, so they carry the site's name and mark.
  if (houseKitForMaker(makerId)?.site) return null;
  const house = houseBrandByMaker(makerId);
  if (house) return { name: house.name, mark: house.mark, accent: house.accent };
  if (!store) return null;
  const name = String(store.name ?? "").trim();
  if (!name) return null;
  return { name, mark: store.look.logo, accent: store.look.accent };
}
