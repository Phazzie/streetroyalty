import { getSql } from "../db.ts";
import { SITEMAP_LIMIT, type SitemapData } from "./crawl.ts";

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
  return {
    pieces: pieces.map((row) => ({ slug: row.slug, updatedAt: new Date(row.updated_at) })),
    makers: makers.map((row) => row.handle),
  };
}
