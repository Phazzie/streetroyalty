import { getSql } from "../db.ts";
import { decodePicture, pictureHeaders, pictureMissing, plausibleId } from "./picture.ts";

/**
 * The answer for `/api/pieces/<id>/picture`: a published piece's stored picture, and
 * nothing else. A draft, a stored https link, a picture that doesn't decode or a bad id is
 * the same 404 as a missing piece, never a 500.
 */
export async function pictureAnswer(id: string): Promise<Response> {
  if (!plausibleId(id)) return pictureMissing();
  try {
    const sql = await getSql();
    const rows = await sql<{ mockup_url: string | null }>`
      select mockup_url from designs
      where id = ${id} and status = 'published' and left(mockup_url, 5) = 'data:'
    `;
    const picture = decodePicture(rows[0]?.mockup_url);
    if (!picture) return pictureMissing();
    const body = new ArrayBuffer(picture.bytes.byteLength);
    new Uint8Array(body).set(picture.bytes);
    return new Response(body, { headers: pictureHeaders(picture.type) });
  } catch (error) {
    console.error("piece picture", { id, message: error instanceof Error ? error.message : String(error) });
    return pictureMissing();
  }
}
