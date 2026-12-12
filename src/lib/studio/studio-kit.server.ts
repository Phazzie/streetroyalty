import { brandFromLook } from "../brand/brand.ts";
import type { BrandKit } from "../brand/kit.ts";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import { readStoreKit } from "../brand/store-kit.server.ts";
import type { Sql } from "../db.ts";
import { provenEmail } from "./admin.server.ts";
import { brandColours } from "./my-colours.ts";
import { NO_KIT, type StudioKit } from "./studio-kit.ts";

/** House brands whose designers get the brand's own studio kit. */
const HOUSE_KITS = [CHEY_KIT];

/**
 * Who designs for a house brand, as `kit-id=email` pairs. Nobody signs in as a house
 * maker (it is an account the site stocks pieces under), so the brand's designer is
 * named by the email they sign in with. HOUSE_DESIGNER_EMAILS replaces this; set to ""
 * it links nobody.
 */
export const DEFAULT_HOUSE_DESIGNER_EMAILS = "chey-society=chey@cheysociety.com";

/** A profile nobody named shows as this (social/makers.server.ts), which is no brand name. */
const UNNAMED = "Maker";

/** The house kit each listed email designs for. Pairs that don't parse or name no house kit are skipped. */
export function houseDesigners(
  raw: string = process.env.HOUSE_DESIGNER_EMAILS ?? DEFAULT_HOUSE_DESIGNER_EMAILS,
): Map<string, (typeof HOUSE_KITS)[number]> {
  const out = new Map<string, (typeof HOUSE_KITS)[number]>();
  for (const pair of raw.split(",")) {
    const at = pair.indexOf("=");
    if (at < 0) continue;
    const kit = HOUSE_KITS.find((item) => item.id === pair.slice(0, at).trim().toLowerCase());
    const email = pair.slice(at + 1).trim().toLowerCase();
    if (kit && email.includes("@")) out.set(email, kit);
  }
  return out;
}

/** The kit with the brand's colours on it, when it picked any. Colours that can't be read are left off. */
function withColours(kit: StudioKit, brand: Pick<BrandKit, "palette" | "garmentColors">): StudioKit {
  try {
    const colours = brandColours(brand);
    return colours ? { ...kit, colours } : kit;
  } catch (error) {
    console.error("studio kit colours", error);
    return kit;
  }
}

/** The house kit a designer designs for, by an email they really own. */
async function houseDesignedFor(userId: string, sql: Sql | undefined) {
  const designers = houseDesigners();
  if (designers.size === 0) return undefined;
  const email = await provenEmail(userId, { sql, grandfather: true });
  return email ? designers.get(email.trim().toLowerCase()) : undefined;
}

/**
 * The studio kit for a signed-in designer: a house brand's own when they are its maker or
 * really own an email listed for it, else no kit and their store's name, each with the
 * brand's colours when it picked any. `name: false` skips the store lookup and the colours,
 * for callers that only need the id (the AI routes). Only reads. A failed lookup gives no
 * kit, so it never breaks the studio or an AI call.
 */
export async function studioKitFor(
  userId: string,
  { name: withName = true, sql }: { name?: boolean; sql?: Sql } = {},
): Promise<StudioKit> {
  try {
    const maker = HOUSE_KITS.find((kit) => kit.house.makerId === userId);
    const house = maker ?? (await houseDesignedFor(userId, sql));
    if (house) {
      const kit = { id: house.id, name: house.name };
      return withName ? withColours(kit, house) : kit;
    }
    if (!withName) return NO_KIT;
    const store = await readStoreKit(userId);
    const name = brandFromLook(userId, store)?.name.trim() ?? "";
    const kit = { id: "", name: name === UNNAMED ? "" : name };
    // A kit this code can't read stands in with the look's, which picked nothing.
    return store && !store.refused ? withColours(kit, store.kit) : kit;
  } catch (error) {
    console.error("studio kit", error);
    return NO_KIT;
  }
}
