/**
 * A piece's picture by its own address, so lists can carry a short link instead of a whole
 * data URL. Pure: the address, the decoding and the answer's headers. The route that serves
 * it is `src/routes/api/pieces/$id.picture.ts`.
 */

/** What a list selects in place of a data URL: the marker, never the picture itself. */
export const DATA_MARKER = "data:";

/**
 * The picture a list should link. A data URL (or the marker a list selects for one) becomes
 * `/api/pieces/<id>/picture?v=<updated at, epoch ms>`; an https link, an empty value or null
 * passes through unchanged.
 */
export function pictureAddress(
  id: string,
  mockupUrl: string | null | undefined,
  updatedAt: string | Date | null | undefined,
): string | null {
  if (mockupUrl == null) return null;
  if (!mockupUrl.startsWith(DATA_MARKER)) return mockupUrl;
  const stamp = updatedAt == null ? Number.NaN : new Date(updatedAt).getTime();
  const version = Number.isFinite(stamp) ? stamp : 0;
  return `/api/pieces/${encodeURIComponent(id)}/picture?v=${version}`;
}

/** The only kinds the route hands out. Anything else is a 404. */
export const PICTURE_TYPES = [
  "image/svg+xml",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type PictureType = (typeof PICTURE_TYPES)[number];

export type DecodedPicture = { type: PictureType; bytes: Uint8Array };

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * The bytes and type of a stored data URL: base64, or URL-encoded text (the studio's SVG
 * mockups). Null for anything malformed or of a kind the route doesn't serve.
 */
export function decodePicture(value: string | null | undefined): DecodedPicture | null {
  if (!value?.startsWith(DATA_MARKER)) return null;
  const comma = value.indexOf(",");
  if (comma < 0) return null;
  const params = value.slice(DATA_MARKER.length, comma).split(";");
  const type = (params[0] ?? "").trim().toLowerCase();
  if (!(PICTURE_TYPES as readonly string[]).includes(type)) return null;
  const body = value.slice(comma + 1);
  const base64 = params.slice(1).some((param) => param.trim().toLowerCase() === "base64");
  if (base64) {
    const clean = body.replace(/\s+/g, "");
    if (clean.length === 0 || clean.length % 4 === 1 || !BASE64.test(clean)) return null;
    const bytes = Buffer.from(clean, "base64");
    return bytes.length > 0 ? { type: type as PictureType, bytes: new Uint8Array(bytes) } : null;
  }
  // Text is only safe to read for SVG; a PNG or JPEG without base64 is not a real picture.
  if (type !== "image/svg+xml") return null;
  let text: string;
  try {
    text = decodeURIComponent(body);
  } catch {
    return null;
  }
  if (text.trim().length === 0) return null;
  return { type, bytes: new TextEncoder().encode(text) };
}

/**
 * Same as the site's frame rule (src/lib/site/security-headers.ts), repeated here because a
 * header the answer sets itself may stand in for the route rule's.
 */
const FRAME_ANCESTORS = "frame-ancestors 'self' https://grok.com https://*.grok.com";

/** A stored SVG is the maker's own markup: no scripts, no outside loads, no frames. */
export const SVG_POLICY = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox; ${FRAME_ANCESTORS}`;

/**
 * Five minutes in the browser, an hour at the CDN, so a taken-down picture leaves a visitor's
 * screen soon (the CDN copy can still live up to an hour).
 */
export const PUBLIC_CACHE = "public, max-age=300, s-maxage=3600";

/**
 * A draft shown to its owner, or any piece shown to an admin: the viewer's browser only,
 * never a CDN. Its address changes whenever the piece is published or taken down (each flip
 * moves updated_at), so a private copy never stands in for a public one.
 */
export const PRIVATE_CACHE = "private, max-age=300";

export function pictureHeaders(type: PictureType, access: "public" | "private" = "public"): Headers {
  const headers = new Headers({
    "content-type": type,
    "cache-control": access === "private" ? PRIVATE_CACHE : PUBLIC_CACHE,
    "x-content-type-options": "nosniff",
  });
  if (type === "image/svg+xml") {
    // The built server's route rules put the site's own policy in place of this one (seen on
    // the Dec 12 build), so it is not the guard that counts. This next header is: an <img>
    // ignores it, and opening the address on its own downloads the SVG instead of running it.
    headers.set("content-security-policy", SVG_POLICY);
    headers.set("content-disposition", 'attachment; filename="picture.svg"');
  }
  return headers;
}

/** A plain 404 nobody keeps, so a piece published later isn't stuck behind it. */
export function pictureMissing(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

/** Design ids are UUIDs; anything that couldn't be one is refused before the database. */
export function plausibleId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}
