import { getSql } from "../db.ts";
import { decodePicture, pictureHeaders, pictureMissing, plausibleId } from "./picture.ts";

/** Who is asking, read only when the piece is a draft: a published picture needs no session. */
export type ViewerLookup = () => Promise<string | null>;

/**
 * The answer for `/api/pieces/<id>/picture`. Only a piece a visitor may see: a published
 * one, or the signed-in owner's own draft. Everything else, a stored https link, a picture
 * that doesn't decode, a bad id, is a 404 and never a 500.
 */
export async function pictureAnswer(id: string, viewer: ViewerLookup): Promise<Response> {
  if (!plausibleId(id)) return pictureMissing();
  try {
    const sql = await getSql();
    const rows = await sql<{ user_id: string; status: string; mockup_url: string | null }>`
      select user_id, status, mockup_url from designs
      where id = ${id} and left(mockup_url, 5) = 'data:'
    `;
    const row = rows[0];
    if (!row) return pictureMissing();
    let visibility: "public" | "owner";
    if (row.status === "published") visibility = "public";
    else if (row.status === "draft" && (await viewer().catch(() => null)) === row.user_id)
      visibility = "owner";
    else return pictureMissing();
    const picture = decodePicture(row.mockup_url);
    if (!picture) return pictureMissing();
    const body = new ArrayBuffer(picture.bytes.byteLength);
    new Uint8Array(body).set(picture.bytes);
    return new Response(body, { headers: pictureHeaders(picture.type, visibility) });
  } catch (error) {
    console.error("piece picture", { id, message: error instanceof Error ? error.message : String(error) });
    return pictureMissing();
  }
}

/** The signed-in visitor from the request's cookie, or null. */
export async function sessionViewer(): Promise<string | null> {
  const { getSessionUser } = await import("../auth/verify.server.ts");
  return (await getSessionUser())?.id ?? null;
}
