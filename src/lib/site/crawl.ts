/**
 * What search engines read: robots.txt and sitemap.xml. Plain functions, so the server
 * routes only fetch and answer. Both name the site by its full address, so a crawler that
 * finds one copy of the site is pointed at the shop's own domain.
 */

/** Sitemaps stop at 50,000; this keeps one file small and quick to serve. */
export const SITEMAP_LIMIT = 5000;

/** Pages that answer the same for everyone and are worth finding. */
export const SITEMAP_PAGES = [
  "/",
  "/chey",
  "/rack",
  "/pieces",
  "/studio",
  "/made",
  "/sizes",
  "/shipping",
  "/returns",
  "/contact",
  "/privacy",
  "/terms",
] as const;

/** About one person, behind sign-in, or for the shop's staff: nothing for a search result. */
const KEPT_OUT = [
  "/api/",
  "/cart",
  "/checkout",
  "/orders",
  "/me",
  "/gallery",
  "/store",
  "/shop-orders",
  "/reports",
  "/budgets",
  "/go-live",
  "/login",
  "/reset-password",
];

/** APP_PUBLIC_URL's origin when it is an https address, otherwise the request's own. */
export function siteOrigin(configured: string | undefined, requestUrl: string): string {
  const value = configured?.trim();
  if (value) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:") return url.origin;
    } catch {
      // Not an address. The request knows where it came in.
    }
  }
  return new URL(requestUrl).origin;
}

/** Never a bare `Disallow: /`: crawlers must reach the home page to read the share tags. */
export function robotsTxt(origin: string): string {
  return [
    "User-agent: *",
    "Allow: /",
    // Piece pictures (7.12b) live under /api/ but are public; the longer rule wins.
    "Allow: /api/pieces/",
    ...KEPT_OUT.map((path) => `Disallow: ${path}`),
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

export type SitemapData = {
  /** Newest first. */
  pieces: { slug: string; updatedAt: Date }[];
  makers: string[];
  /** Handles whose brand guide is open. */
  guides: string[];
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** One path segment, escaped as a URL needs it; the characters a path may hold stay as they are. */
function segment(value: string): string {
  return encodeURIComponent(value).replace(/%(24|26|2B|2C|3B|3D|3A|40)/gi, (code) =>
    decodeURIComponent(code),
  );
}

function entry(loc: string, lastmod?: Date): string {
  const when =
    lastmod && !Number.isNaN(lastmod.getTime())
      ? `<lastmod>${escapeXml(lastmod.toISOString())}</lastmod>`
      : "";
  return `<url><loc>${escapeXml(loc)}</loc>${when}</url>`;
}

/** The site's pages, then pieces newest first, then makers, then open brand guides, cut at SITEMAP_LIMIT. */
export function sitemapXml(origin: string, data: SitemapData): string {
  const urls = [
    ...SITEMAP_PAGES.map((path) => entry(`${origin}${path}`)),
    ...data.pieces.map((piece) =>
      entry(`${origin}/rack/${segment(piece.slug)}`, piece.updatedAt),
    ),
    ...data.makers.map((handle) => entry(`${origin}/m/${segment(handle)}`)),
    ...data.guides.map((handle) => entry(`${origin}/guide/${segment(handle)}`)),
  ].slice(0, SITEMAP_LIMIT);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}
