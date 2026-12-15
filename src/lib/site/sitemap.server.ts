import { getSql } from "../db.ts";
import { HOUSE_KITS, isHouseShop } from "../brand/house.ts";
import { SITEMAP_LIMIT, type SitemapData } from "./crawl.ts";

/** Maker ids of the label's own shops, which always have a guide. */
const HOUSE_SHOPS = HOUSE_KITS.filter(isHouseShop).flatMap((kit) =>
  kit.house ? [kit.house.makerId] : [],
);

/**
 * Every published piece, newest first, and every maker with at least one. Published means
 * what the rack means by it (status 'published'), so a draft or a taken-down piece is never
 * listed. Throws when the database is down; the route answers 503.
 */
export async function sitemapData(): Promise<SitemapData> {
  const sql = await getSql();
  const pieces = await sql<{ slug: string; updated_at: Date | string }>`
    select slug, updated_at from designs
    where status = 'published' and slug <> ''
    order by updated_at desc, id desc
    limit ${SITEMAP_LIMIT}
  `;
  const makers = await sql<{ handle: string }>`
    select p.handle from profiles p
    join designs d on d.user_id = p.user_id and d.status = 'published'
    group by p.handle
    order by max(d.updated_at) desc
    limit ${SITEMAP_LIMIT}
  `;
  const handles = makers.map((row) => row.handle);
  const houses =
    HOUSE_SHOPS.length === 0
      ? []
      : await sql<{ handle: string }>`
          select handle from profiles
          where handle <> '' and user_id = any(string_to_array(${HOUSE_SHOPS.join(",")}, ','))
        `;
  const guides = [
    ...handles,
    ...houses.map((row) => row.handle).filter((handle) => !handles.includes(handle)),
  ];
  return {
    pieces: pieces.map((row) => ({ slug: row.slug, updatedAt: new Date(row.updated_at) })),
    makers: handles,
    guides,
  };
}
