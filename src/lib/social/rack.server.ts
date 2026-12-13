import { getSql } from "../db.ts";
import { isFirstPage, pageAsk, type PageAsk } from "./paging.ts";
import { DATA_MARKER, pictureAddress } from "./picture.ts";
import { getShopDesign } from "../studio/designs.server.ts";
import { summary, type DesignRow } from "../studio/shared.server.ts";
import type { ShopPiece } from "../studio/models.ts";
import type { RackPiece, RackSort } from "./types.ts";

type PieceRow = DesignRow & {
  maker_handle: string | null;
  maker_name: string | null;
  crown_count: number;
  crowned_by_me: boolean;
  /** updated_at in whole microseconds since 1970, so a page key loses nothing. */
  page_micros: string;
};

/**
 * A page of pieces. `next` is where the page after this one starts: hand it back as `after`.
 * A key, not a count, so a piece published or taken down between pages doesn't shift the
 * rest (no piece twice, none skipped).
 */
export type PiecesPage = { pieces: RackPiece[]; more: boolean; next: string | null };

type PageKey = { crowns: string; micros: string; id: string };

/**
 * crowns.microseconds.id. Each number is short enough to always fit a bigint (and the
 * microseconds a timestamp), so a forged key is refused here, never by Postgres.
 */
const KEY = /^(\d{1,12})\.(-?\d{1,16})\.([A-Za-z0-9_-]{1,64})$/;

function keyOf(row: PieceRow, sort: RackSort): string {
  return `${sort === "crowned" ? Number(row.crown_count) : 0}.${row.page_micros}.${row.id}`;
}

/** A page key from the client, or null for the first page. A key that doesn't read is refused. */
export function readPageKey(value: string | null | undefined): PageKey | null {
  if (value == null || value === "") return null;
  const match = KEY.exec(value);
  if (!match) throw new Error("That page of pieces did not load. Reload the page.");
  return { crowns: match[1] ?? "0", micros: match[2] ?? "0", id: match[3] ?? "" };
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function fullHex(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!HEX.test(text)) return null;
  const hex = text.slice(1).toLowerCase();
  if (hex.length === 6) return `#${hex}`;
  return `#${[...hex].map((digit) => digit + digit).join("")}`;
}

/** Garment colour first, then each distinct text colour in layer order, as #rrggbb. */
export function paletteOf(colorHex: string, layersJson: string): string[] {
  const palette: string[] = [];
  const add = (value: unknown) => {
    const hex = fullHex(value);
    if (hex && !palette.includes(hex)) palette.push(hex);
  };
  add(colorHex);
  try {
    const layers: unknown = JSON.parse(layersJson);
    if (Array.isArray(layers)) {
      for (const layer of layers) {
        if (typeof layer !== "object" || layer === null) continue;
        if ("type" in layer && layer.type === "text" && "color" in layer) add(layer.color);
      }
    }
  } catch {
    // A piece whose layers do not parse still has its garment colour.
  }
  return palette;
}

function toPiece(row: PieceRow): RackPiece {
  return {
    ...summary(row),
    // Lists link the picture by its own address; only the single piece carries it whole.
    mockupUrl: pictureAddress(row.id, row.mockup_url, row.updated_at),
    maker: { handle: row.maker_handle ?? "", name: row.maker_name ?? "A maker" },
    crowns: Number(row.crown_count),
    crownedByMe: Boolean(row.crowned_by_me),
    palette: paletteOf(row.color_hex, row.layers_json),
  };
}

/**
 * Published pieces with their maker and crowns, one page per query. Drafts never match.
 * Makers who have no profile yet get one made afterwards, so every card can link
 * to a maker page. The picture itself is never read: a data URL comes back as the marker
 * and the piece links it by its own address.
 */
export async function piecesFor(
  options: {
    viewerId: string | null;
    sort: RackSort;
    makerId?: string;
    slug?: string;
  } & PageAsk,
): Promise<PiecesPage> {
  const { viewerId, sort } = options;
  // Nobody to follow from: signed out, the following rack is empty and the page says why.
  if (sort === "following" && !viewerId) return { pieces: [], more: false, next: null };
  const { offset, limit, after } = pageAsk(options);
  const key = readPageKey(after);
  const viewer = viewerId ?? "";
  const makerId = options.makerId ?? "";
  const slug = options.slug ?? "";
  const sql = await getSql();
  const rows = await sql<PieceRow>`
    select d.id, d.user_id, d.collection_id, d.title, d.slug, d.status, d.product_id,
      d.product_name, d.product_type, d.variant_id, d.variant_label, d.color_name, d.color_hex,
      d.size_label, d.placement, d.technique, d.print_file_id, d.retail_cents,
      d.currency, d.provider_product_id, d.updated_at, d.blurb, d.tags_json,
      case when left(d.mockup_url, 5) = ${DATA_MARKER} then ${DATA_MARKER} else d.mockup_url end
        as mockup_url,
      (extract(epoch from d.updated_at) * 1000000)::bigint::text as page_micros,
      coalesce((
        select json_agg(json_build_object('type', 'text', 'color', layer ->> 'color'))::text
        from json_array_elements(
          case when json_typeof(d.layers_json::json) = 'array' then d.layers_json::json else '[]'::json end
        ) layer
        where layer ->> 'type' = 'text'
      ), '[]') as layers_json,
      p.handle as maker_handle,
      coalesce(p.display_name, 'A maker') as maker_name,
      coalesce(k.crown_count, 0)::int as crown_count,
      exists(
        select 1 from crowns mine where mine.design_id = d.id and mine.user_id = ${viewer}
      ) as crowned_by_me
    from designs d
    left join profiles p on p.user_id = d.user_id
    left join "user" u on u."id" = d.user_id
    left join (
      select design_id, count(*) as crown_count from crowns group by design_id
    ) k on k.design_id = d.id
    where d.status = 'published'
      and (${makerId}::text = '' or d.user_id = ${makerId})
      and (${slug}::text = '' or d.slug = ${slug})
      and (
        ${sort}::text <> 'following'
        or d.user_id in (select maker_id from follows where follower_id = ${viewer})
      )
      and (
        ${key === null}::boolean
        or (
          case when ${sort}::text = 'crowned' then coalesce(k.crown_count, 0) else 0 end,
          d.updated_at,
          d.id
        ) < (
          ${key?.crowns ?? "0"}::bigint,
          timestamptz 'epoch' + ${key?.micros ?? "0"}::bigint * interval '1 microsecond',
          ${key?.id ?? ""}::text
        )
      )
    order by
      case when ${sort}::text = 'crowned' then coalesce(k.crown_count, 0) else 0 end desc,
      d.updated_at desc,
      d.id desc
    limit ${limit + 1} offset ${offset}
  `;
  const more = rows.length > limit;
  if (more) rows.length = limit;

  const missing = [...new Set(rows.filter((row) => !row.maker_handle).map((row) => row.user_id))];
  if (missing.length > 0) {
    const { ensureProfile } = await import("./makers.server.ts");
    for (const userId of missing) {
      try {
        const profile = await ensureProfile(userId);
        for (const row of rows) {
          if (row.user_id !== userId) continue;
          row.maker_handle = profile.handle;
          row.maker_name = profile.display_name;
        }
      } catch {
        // The account is gone. The piece still shows, credited to "A maker" with no page.
      }
    }
  }
  const last = rows.at(-1);
  return {
    pieces: rows.map(toPiece),
    more,
    next: more && last ? keyOf(last, sort) : null,
  };
}

/**
 * The rack, a page at a time. Fresh is newest first, crowned is most crowns first, following
 * is your makers only. The label's own stock is checked on the first page only.
 */
export async function rackList(
  viewerId: string | null,
  sort: RackSort,
  page: PageAsk = {},
): Promise<PiecesPage> {
  if (isFirstPage(page)) {
    const { ensureLabelStock } = await import("../label/stock.server.ts");
    await ensureLabelStock();
  }
  return piecesFor({ viewerId, sort, ...page });
}

/** One piece: everything the shop page needs to sell it, plus who made it and its crowns. */
export async function rackPiece(
  viewerId: string | null,
  slug: string,
): Promise<ShopPiece & Pick<RackPiece, "maker" | "crowns" | "crownedByMe" | "palette">> {
  // A direct link can be a fresh server's first visit: settle the label's pieces first.
  const { ensureLabelStock } = await import("../label/stock.server.ts");
  await ensureLabelStock();
  const shop = await getShopDesign(slug);
  const [social] = (await piecesFor({ viewerId, sort: "fresh", slug, limit: 1 })).pieces;
  if (!social) throw new Error("That piece is not on the rack.");
  return {
    ...shop,
    maker: social.maker,
    crowns: social.crowns,
    crownedByMe: social.crownedByMe,
    palette: social.palette,
  };
}

/**
 * Crown a published piece, or take the crown back. With `want` left out it flips;
 * with it set, the call lands on that state however many times it is sent.
 */
export async function toggleCrown(
  userId: string,
  designId: string,
  want?: boolean,
): Promise<{ crowned: boolean; crowns: number }> {
  const sql = await getSql();
  const pieces = await sql<{ id: string }>`
    select id from designs where id = ${designId} and status = 'published'
  `;
  if (!pieces[0]) throw new Error("That piece is not on the rack.");
  // A crown names you in the maker's activity, so you get a maker name of your own first.
  const { ensureProfile } = await import("./makers.server.ts");
  await ensureProfile(userId);

  const already = await sql<{ user_id: string }>`
    select user_id from crowns where user_id = ${userId} and design_id = ${designId}
  `;
  const crowned = want ?? already.length === 0;
  if (crowned) {
    await sql`
      insert into crowns (user_id, design_id) values (${userId}, ${designId})
      on conflict do nothing
    `;
  } else {
    await sql`delete from crowns where user_id = ${userId} and design_id = ${designId}`;
  }
  const counts = await sql<{ count: number }>`
    select count(*)::int as count from crowns where design_id = ${designId}
  `;
  return { crowned, crowns: Number(counts[0]?.count ?? 0) };
}
