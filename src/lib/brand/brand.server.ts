import { brandFromLook, type PieceBrand } from "./brand.ts";
import { readStoreKit } from "./store-kit.server.ts";

/**
 * The brand a maker's pieces sell under. The name is the maker's current display name,
 * the one their store page shows (the store row keeps the name it was opened with); the
 * logo and accent come from the store's look.
 */
export async function brandForMaker(makerId: string): Promise<PieceBrand | null> {
  return brandFromLook(makerId, await readStoreKit(makerId));
}
