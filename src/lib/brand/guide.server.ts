import { getSql } from "../db.ts";
import { markTileForHandle } from "../qr/brand-mark.ts";
import { brandChoices } from "./brand-choices.server.ts";
import {
  GUIDE_PIECES_MAX,
  guideColours,
  guideFace,
  guideGarments,
  guidePiece,
  guideSpots,
  markCard,
  type GuideData,
} from "./guide.ts";
import { DATA_MARKER, pictureAddress } from "../social/picture.ts";
import { isHouseShop } from "./house.ts";
import { storeKit, storeOwner } from "./store-kit.ts";
import { readStoreKit } from "./store-kit.server.ts";

/** A guide, where a held old handle moved, a brand with nothing on the rack yet, or nobody. */
export type GuideRead = GuideData | { moved: string } | { closed: true; handle: string } | null;

/**
 * A brand's public guide by handle. A house shop always has one; anyone else once a piece
 * of theirs is on the rack. Only what the page shows leaves here: never the kit itself, its
 * ids or its words-we-never-say. Spots and published pieces are public. A database failure
 * throws, so the page can say so.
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
  const counted = await sql<{ n: number }>`
    select count(*)::int as n from designs
    where user_id = ${userId} and status = 'published'
  `;
  const published = await sql<{
    id: string;
    title: string;
    slug: string;
    product_name: string;
    color_name: string;
    placement: string;
    mockup_url: string | null;
    updated_at: Date | string;
  }>`
    select id, title, slug, product_name, color_name, placement, updated_at,
      case when left(mockup_url, 5) = ${DATA_MARKER} then ${DATA_MARKER} else mockup_url end
        as mockup_url
    from designs
    where user_id = ${userId} and status = 'published' and slug <> ''
    order by updated_at desc, id desc
    limit ${GUIDE_PIECES_MAX}
  `;
  return {
    name: kit.name || maker.name,
    handle: maker.handle,
    mark: markTileForHandle(maker.handle).href,
    markCard: { name: colours.find((colour) => colour.hex === card)?.name ?? "Ground", hex: card },
    face: guideFace(kit),
    colours,
    garments: guideGarments(kit.garmentColors, choices),
    tagline: kit.voice.tagline,
    pieces: published.flatMap((row) => {
      const piece = guidePiece(
        {
          title: row.title,
          slug: row.slug,
          picture: pictureAddress(row.id, row.mockup_url, row.updated_at),
          productName: row.product_name,
          colorName: row.color_name,
          placement: row.placement,
        },
        choices,
      );
      return piece ? [piece] : [];
    }),
    pieceCount: Number(counted[0]?.n ?? 0),
    spots: guideSpots(kit.rules.markSpots, choices),
  };
}
