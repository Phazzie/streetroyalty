/**
 * The house kits: the site's own and the label's shops, kept as files in the repo. "Is this
 * a house maker?" is asked here rather than by comparing ids. A database row is never one
 * of these, whatever it says.
 *
 * Only types come from ../kit.ts, so the browser never loads zod through this file.
 */
import type { BrandKit, MarkRef } from "./kit.ts";
import { CHEY_KIT } from "./kits/chey.ts";
import { PLATFORM_KIT } from "./kits/platform.ts";

export const HOUSE_KITS: readonly BrandKit[] = [PLATFORM_KIT, CHEY_KIT];

/** A house kit with a shop of its own: a handle, a house block and a mark the site ships. */
export type HouseShopKit = BrandKit & {
  house: NonNullable<BrandKit["house"]>;
  marks: { primary: MarkRef };
};

/**
 * Chey Society is a shop. The site's kit is not: it has no handle, so the label's store page
 * reads its own row like a designer's.
 */
export function isHouseShop(kit: BrandKit): kit is HouseShopKit {
  return Boolean(kit.handle && kit.house && kit.marks.primary);
}

export function houseKitForMaker(makerId: string): BrandKit | null {
  if (!makerId) return null;
  return HOUSE_KITS.find((kit) => kit.house?.makerId === makerId) ?? null;
}

export function houseKitForHandle(handle: string): BrandKit | null {
  const wanted = handle.trim().toLowerCase();
  if (!wanted) return null;
  return HOUSE_KITS.find((kit) => kit.house && kit.handle === wanted) ?? null;
}

/** The label's own shops. Their stores are house stores: what a sale leaves goes to the house. */
export function isHouseMaker(makerId: string): boolean {
  return houseKitForMaker(makerId) !== null;
}
