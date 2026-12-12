import { getSql, type Sql } from "../db.ts";
import { decodePicture, pictureHeaders, pictureMissing, plausibleId, type DecodedPicture } from "./picture.ts";

/**
 * The answer for `/api/pieces/<id>/picture`. A published piece's stored picture goes to
 * anyone, cached publicly, and never asks who is looking. Anything else (a draft, a piece
 * taken down) goes only to its owner or to an admin, cached privately. Everyone else, a
 * stored https link, a picture that doesn't decode and a bad id get the same 404 as a
 * missing piece, never a 500.
 */
export async function pictureAnswer(id: string, request?: Request): Promise<Response> {
  if (!plausibleId(id)) return pictureMissing();
  try {
    const sql = await getSql();
    const published = await sql<{ mockup_url: string | null }>`
      select mockup_url from designs
      where id = ${id} and status = 'published' and left(mockup_url, 5) = 'data:'
    `;
    if (published.length > 0) return served(decodePicture(published[0]?.mockup_url), "public");
    const viewer = await viewerOf(request);
    if (!viewer) return pictureMissing();
    return served(await privatePicture(sql, id, viewer), "private");
  } catch (error) {
    console.error("piece picture", { id, message: error instanceof Error ? error.message : String(error) });
    return pictureMissing();
  }
}

function served(picture: DecodedPicture | null, access: "public" | "private"): Response {
  if (!picture) return pictureMissing();
  const body = new ArrayBuffer(picture.bytes.byteLength);
  new Uint8Array(body).set(picture.bytes);
  return new Response(body, { headers: pictureHeaders(picture.type, access) });
}

/**
 * Who is asking, read from the session and nothing else, or null. A request with no cookie
 * and no Authorization header is a visitor and the session is never read. A request from a
 * sibling site is refused before the session is read, so it can't ride the cookie.
 */
async function viewerOf(request: Request | undefined): Promise<string | null> {
  if (!request) return null;
  if (!request.headers.get("cookie") && !request.headers.get("authorization")) return null;
  const { assertSameSiteRequest } = await import("../auth/isolation.server.ts");
  try {
    assertSameSiteRequest();
  } catch {
    return null;
  }
  const { getSessionUser } = await import("../auth/verify.server.ts");
  const user = await getSessionUser();
  return user?.id ?? null;
}

/**
 * The picture of a piece the viewer owns, or of any piece when the viewer runs the shop.
 * The picture itself is selected only once that is settled: the owner's read carries the
 * viewer in its where clause, and the admin's runs only after the admin check.
 */
async function privatePicture(sql: Sql, id: string, viewer: string): Promise<DecodedPicture | null> {
  const own = await sql<{ mockup_url: string | null }>`
    select mockup_url from designs
    where id = ${id} and user_id = ${viewer} and left(mockup_url, 5) = 'data:'
  `;
  if (own.length > 0) return decodePicture(own[0]?.mockup_url);
  const { runsShop } = await import("../studio/admin.server.ts");
  if (!(await runsShop(viewer, sql))) return null;
  const any = await sql<{ mockup_url: string | null }>`
    select mockup_url from designs where id = ${id} and left(mockup_url, 5) = 'data:'
  `;
  return decodePicture(any[0]?.mockup_url);
}
