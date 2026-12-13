import { getSql } from "../db.ts";
import { markTileForHandle } from "../qr/brand-mark.ts";
import { brandChoices } from "./brand-choices.server.ts";
import { guideColours, guideFace, guideGarments, markCard, type GuideData } from "./guide.ts";
import { isHouseShop } from "./house.ts";
import { storeKit, storeOwner } from "./store-kit.ts";
import { readStoreKit } from "./store-kit.server.ts";

/** A guide, where a held old handle moved, a brand with nothing on the rack yet, or nobody. */
export type GuideRead = GuideData | { moved: string } | { closed: true; handle: string } | null;

/**
 * A brand's public guide by handle. A house shop always has one; anyone else once a piece
 * of theirs is on the rack. Only what the page shows leaves here: never the kit itself, its
 * ids or its words-we-never-say. A database failure throws, so the page can say so.
 */
export async function brandGuideFor(rawHandle: string): Promise<GuideRead> {
  const { makerPage } = await import("../social/makers.server.ts");
  let page: Awaited<ReturnType<typeof makerPage>>;
  try {
    page = await makerPage(null, rawHandle);
  } catch (reason) {
    if (reason instanceof Error && reason.message === "No maker goes by that handle.") return null;
    throw reason;
  }
  if ("moved" in page) return { moved: page.moved };
  const { maker } = page;

  const sql = await getSql();
  const rows = await sql<{ user_id: string }>`
    select user_id from profiles where handle = ${maker.handle}
  `;
  const userId = rows[0]?.user_id;
  if (!userId) return null;
  const store =
    (await readStoreKit(userId)) ??
    storeKit(
      null,
      storeOwner(userId, maker.name, { display_name: maker.name, handle: maker.handle }),
    );
  const kit = store.kit;
  if (!isHouseShop(kit) && maker.pieces < 1) return { closed: true, handle: maker.handle };

  const { choices } = await brandChoices();
  const colours = guideColours(kit, choices);
  const card = markCard(kit).toLowerCase();
  return {
    name: kit.name || maker.name,
    handle: maker.handle,
    mark: markTileForHandle(maker.handle).href,
    markCard: { name: colours.find((colour) => colour.hex === card)?.name ?? "Ground", hex: card },
    face: guideFace(kit),
    colours,
    garments: guideGarments(kit.garmentColors, choices),
    tagline: kit.voice.tagline,
  };
}
