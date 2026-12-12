import { brandForMaker } from "../brand/brand.server.ts";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import type { Sql } from "../db.ts";
import { ownedEmail } from "./admin.server.ts";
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

/**
 * The studio kit for a signed-in designer: a house brand's own when they are its maker or
 * really own an email listed for it, else no kit and their store's name. `name: false`
 * skips the store lookup, for callers that only need the id (the AI routes). Only reads.
 * A failed lookup gives no kit, so it never breaks the studio or an AI call.
 */
export async function studioKitFor(
  userId: string,
  { name: withName = true, sql }: { name?: boolean; sql?: Sql } = {},
): Promise<StudioKit> {
  try {
    const maker = HOUSE_KITS.find((kit) => kit.house.makerId === userId);
    if (maker) return { id: maker.id, name: maker.name };
    const designers = houseDesigners();
    if (designers.size > 0) {
      const email = await ownedEmail(userId, sql);
      const kit = email ? designers.get(email.trim().toLowerCase()) : undefined;
      if (kit) return { id: kit.id, name: kit.name };
    }
    if (!withName) return NO_KIT;
    const name = (await brandForMaker(userId))?.name.trim() ?? "";
    return { id: "", name: name === UNNAMED ? "" : name };
  } catch (error) {
    console.error("studio kit", error);
    return NO_KIT;
  }
}
