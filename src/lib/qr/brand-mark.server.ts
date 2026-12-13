import { brandForMaker } from "../brand/brand.server.ts";
import { houseBrandByHandle, type PieceBrand } from "../brand/brand.ts";
import { houseKitForMaker } from "../brand/house.ts";
import { PLATFORM } from "../brand/platform.ts";
import { getSql } from "../db.ts";
import { HANDLE_MAX, normalizeHandle } from "../social/handles.ts";
import { LOGO_MAX_BYTES } from "../stores/look.ts";
import { COLOR } from "../tokens.ts";
import { isSafeMarkHref, pieceMark } from "./brand-mark.ts";

/**
 * The mark for a maker, for places that only know a handle (rack cards, maker lines).
 * Public data only: the same logo and name the maker's store page shows.
 */
async function brandForHandle(raw: string): Promise<PieceBrand | null> {
  // A house brand's mark ships with the site, so no question for the database.
  const house = houseBrandByHandle(raw);
  if (house) return { name: house.name, mark: house.mark, accent: house.accent };
  // A lookup of a handle that may already exist: the characters a handle can hold, but not
  // the length rule for new ones, which older and seeded handles predate.
  const handle = normalizeHandle(raw);
  if (handle.length > HANDLE_MAX || !/^[a-z0-9_]+$/.test(handle)) return null;
  const sql = await getSql();
  const rows = await sql<{ user_id: string; display_name: string | null }>`
    select user_id, display_name from profiles where handle = ${handle}
  `;
  const profile = rows[0];
  if (!profile) return null;
  // The label's own pieces are the site's.
  if (houseKitForMaker(profile.user_id)?.site) return null;
  // No store yet: the maker's name still gets a label of its own, never the site's mark.
  return (
    (await brandForMaker(profile.user_id)) ?? {
      name: String(profile.display_name ?? ""),
      mark: null,
      accent: COLOR.accentDeco,
    }
  );
}

export async function markForHandle(handle: string): Promise<string> {
  return pieceMark(await brandForHandle(handle));
}

/** Every answer can sit at the edge for five minutes, and be served stale for a day. */
const COMMON = {
  "x-content-type-options": "nosniff",
  "cache-control": "public, max-age=300, s-maxage=300, stale-while-revalidate=86400",
};
const PICTURE_CSP = "default-src 'none'; style-src 'unsafe-inline'";

const LOGO = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/;

/** The first bytes each kind of picture starts with. */
function looksLike(type: string, bytes: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (type === "png") return bytes[0] === 0x89 && ascii(1, 4) === "PNG";
  if (type === "jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
}

/** The site's mark, which an <img> can always show. */
export function platformRedirect(): Response {
  return new Response(null, { status: 302, headers: { ...COMMON, location: PLATFORM.mark } });
}

/** The site's mark after a failed lookup: never cached, so a blip can't stick to a maker. */
function uncachedPlatformRedirect(): Response {
  return new Response(null, {
    status: 302,
    headers: { ...COMMON, "cache-control": "no-store", location: PLATFORM.mark },
  });
}

/**
 * A mark as an answer an <img> can always show: a path is a redirect, a logo is its own
 * bytes, a monogram is its SVG. Anything else is the site's mark, never a broken picture.
 */
export function markResponse(mark: string): Response {
  if (!isSafeMarkHref(mark)) return platformRedirect();
  if (mark.startsWith("/")) {
    return new Response(null, { status: 302, headers: { ...COMMON, location: mark } });
  }
  const logo = LOGO.exec(mark);
  if (logo) {
    const [, type = "", data = ""] = logo;
    const bytes = new Uint8Array(Buffer.from(data, "base64"));
    if (bytes.byteLength > LOGO_MAX_BYTES || !looksLike(type, bytes)) return platformRedirect();
    return new Response(bytes, {
      status: 200,
      headers: {
        ...COMMON,
        "content-type": `image/${type}`,
        "content-security-policy": PICTURE_CSP,
      },
    });
  }
  if (mark.startsWith("data:image/svg+xml,")) {
    const svg = decodeURIComponent(mark.slice("data:image/svg+xml,".length));
    if (!svg.startsWith("<svg")) return platformRedirect();
    return new Response(svg, {
      status: 200,
      headers: {
        ...COMMON,
        "content-type": "image/svg+xml",
        "content-security-policy": PICTURE_CSP,
      },
    });
  }
  return platformRedirect();
}

/** A short mark of the picture itself, so a new logo or monogram gets a new address. */
export function markVersion(mark: string): string {
  let hash = 2166136261;
  for (let index = 0; index < mark.length; index += 1) {
    hash ^= mark.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function versionedRedirect(request: Request, version: string): Response {
  const url = new URL(request.url);
  url.searchParams.set("v", version);
  return new Response(null, {
    status: 302,
    headers: {
      ...COMMON,
      "cache-control": "no-store",
      location: `${url.pathname}${url.search}`,
    },
  });
}

/** The answer for /api/marks/<handle>. A failed lookup is the site's mark too, uncached. */
export async function markAnswer(handle: string, request?: Request): Promise<Response> {
  try {
    const mark = await markForHandle(handle);
    if (request) {
      const version = markVersion(mark);
      if (new URL(request.url).searchParams.get("v") !== version) return versionedRedirect(request, version);
    }
    return markResponse(mark);
  } catch {
    return uncachedPlatformRedirect();
  }
}
