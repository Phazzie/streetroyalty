import { getSql } from "../db.ts";
import { normalizeHandle } from "../social/handles.ts";

/** What a shared piece link says about the piece: its tab title and search line. */
export type PieceHead = {
  title: string;
  productName: string;
  colorName: string;
  retailCents: number;
  makerName: string;
  makerHandle: string | null;
};

export type MakerHead = { name: string; handle: string; bio: string };

/** A handle its maker left, while it still leads to them. */
export type MakerMoved = { moved: string };

/**
 * One published piece by slug, or null when it is a draft, was taken down or never was.
 * Published means what the rack and the piece page mean by it: status 'published'.
 */
export async function pieceHeadFor(slug: string): Promise<PieceHead | null> {
  if (!slug) return null;
  const sql = await getSql();
  const rows = await sql<{
    title: string;
    product_name: string;
    color_name: string;
    retail_cents: number;
    maker_name: string;
    maker_handle: string | null;
  }>`
    select d.title, d.product_name, d.color_name, d.retail_cents,
      coalesce(p.display_name, 'A maker') as maker_name, p.handle as maker_handle
    from designs d
    left join profiles p on p.user_id = d.user_id
    where d.slug = ${slug} and d.status = 'published'
    limit 1
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    title: row.title,
    productName: row.product_name,
    colorName: row.color_name,
    retailCents: Number(row.retail_cents),
    makerName: row.maker_name,
    makerHandle: row.maker_handle,
  };
}

/**
 * A maker by handle. When nobody has it, the maker page itself decides: a held old handle
 * answers `{ moved }` (7.4b's lookup), the label's own shops are made on first visit, and
 * anything else is null. A database failure throws, so the page can still try in the browser.
 */
export async function makerHeadFor(rawHandle: string): Promise<MakerHead | MakerMoved | null> {
  const handle = normalizeHandle(rawHandle);
  if (!handle) return null;
  const sql = await getSql();
  const rows = await sql<{ handle: string; display_name: string; bio: string }>`
    select handle, display_name, bio from profiles where handle = ${handle} limit 1
  `;
  const row = rows[0];
  if (row) return { name: row.display_name, handle: row.handle, bio: row.bio };

  const { makerPage } = await import("../social/makers.server.ts");
  try {
    const page = await makerPage(null, handle);
    if ("moved" in page) return { moved: page.moved };
    return { name: page.maker.name, handle: page.maker.handle, bio: page.maker.bio };
  } catch (reason) {
    if (reason instanceof Error && reason.message === "No maker goes by that handle.") return null;
    throw reason;
  }
}
