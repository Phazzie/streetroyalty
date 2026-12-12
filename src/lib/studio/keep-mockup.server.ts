/**
 * Printful's photo links are removed after a day, so a save keeps its own copy as a data URL.
 * 1,400,000 bytes is about 1,870,000 characters of base64, inside the 2,000,000 a picture may be.
 */
import { PublicError } from "../errors.ts";
import { parseMockupUrl } from "./validate.ts";

export const KEPT_MOCKUP_MAX_BYTES = 1_400_000;

const TYPES = ["image/jpeg", "image/png", "image/webp"];

const DIDNT_SAVE = "The Printful photo didn't save. Shoot it again, or save with the drawn mockup.";

/** Reads the body, giving up as soon as it passes `max` bytes. */
async function readCapped(response: Response, max: number): Promise<Uint8Array | null> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
}

function didntSave(status: string | number): PublicError {
  console.error("keep mockup", { status });
  return new PublicError(DIDNT_SAVE, 502);
}

/** Fetches a Printful photo and returns it as `data:<type>;base64,...`. */
export async function keepMockup(
  url: string,
  { fetchImpl = fetch }: { fetchImpl?: typeof fetch } = {},
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    // A redirect, a timeout or no answer at all.
    throw didntSave(error instanceof Error ? error.name : "no answer");
  }
  const type = (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (response.status !== 200 || !TYPES.includes(type)) {
    void response.body?.cancel().catch(() => undefined);
    throw didntSave(`${response.status} ${type || "no type"}`);
  }
  let bytes: Uint8Array | null;
  try {
    bytes = await readCapped(response, KEPT_MOCKUP_MAX_BYTES);
  } catch (error) {
    throw didntSave(error instanceof Error ? error.name : "cut off");
  }
  if (!bytes?.byteLength) throw didntSave(bytes ? "empty" : "too large");
  return `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
}

export const PICTURE_KEPT =
  "The Printful photo didn't save, so the piece keeps its last picture. Shoot it again to swap it.";

/**
 * The rack picture a save stores: the one it already has when it is sent back unchanged, a
 * studio drawing as it is, or a copy of a Printful photo. A piece that already has a picture
 * keeps it when the copy fails, with a warning; a piece with none fails the save.
 */
export async function savedPicture(
  sent: unknown,
  stored: string | null | undefined,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<{ mockup: string | null; warning?: string }> {
  if (stored && sent === stored) return { mockup: stored };
  const picture = parseMockupUrl(sent);
  if (!picture) return { mockup: stored ?? null };
  if (picture.kind === "data") return { mockup: picture.value };
  try {
    return { mockup: await keepMockup(picture.url, deps) };
  } catch (error) {
    if (!stored) throw error;
    return { mockup: stored, warning: PICTURE_KEPT };
  }
}
