/**
 * The brand a piece sells under: its store's name, mark and accent. A hang tag, a story
 * card or a maker's mark shows the piece's own brand, never the site's, so a designer's
 * buyers see the designer's name.
 */
import { readLook } from "../stores/look.ts";
import { CHEY_MAKER, LABEL_MAKER } from "../label/launch.ts";

export type PieceBrand = {
  name: string;
  /** A picture URL (a path or a data URL), or null when the brand has no mark yet. */
  mark: string | null;
  /** #rrggbb. */
  accent: string;
};

/** House brands whose marks ship with the site rather than being uploaded. */
export const HOUSE_BRANDS: readonly (PieceBrand & {
  makerId: string;
  handle: string;
  mark: string;
  /** The card the mark sits on where a maker's mark is shown. */
  markGround: string;
})[] = [
  {
    makerId: CHEY_MAKER.id,
    handle: CHEY_MAKER.handle,
    name: CHEY_MAKER.name,
    mark: "/chey/chy-eye.svg",
    markGround: "#4a0d1a",
    accent: "#e0182d",
  },
];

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
  // The label's own pieces are the site's, so they carry the site's name and mark.
  if (makerId === LABEL_MAKER.id) return null;
  const house = houseBrandByMaker(makerId);
  if (house) return { name: house.name, mark: house.mark, accent: house.accent };
  if (!store) return null;
  const name = String(store.name ?? "").trim();
  if (!name) return null;
  const look = readLook(store.look_json);
  return { name, mark: look.logo, accent: look.accent };
}
