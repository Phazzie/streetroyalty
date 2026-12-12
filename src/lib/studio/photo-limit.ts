/**
 * Printful photo jobs share the shop's key with checkout and shipping quotes (120 calls a
 * minute for the whole shop, then a minute locked out), so each person gets a few at a time.
 * Per person: 30 jobs a day, 3 a minute, 30 status checks a minute. For the site: 600 jobs a
 * day, 6 a minute, 40 checks a minute. A count that can't be stored refuses.
 */

import { FALLBACK, PublicError } from "../errors.ts";

export const PHOTO_DAY_CAP = { visitor: 30, global: 600 };
export const PHOTO_MINUTE_CAP = { visitor: 3, global: 6 };
export const PHOTO_POLL_CAP = { visitor: 30, global: 40 };

export const PHOTO_DAY_MESSAGE =
  "That's today's 30 Printful photos. They come back tomorrow. The drawn mockup still works.";
export const PHOTO_BURST_MESSAGE = "Printful is still on your last photos. Try again in a minute.";

/** The UTC hour and minute, so each minute counts under a kind of its own. */
function minuteOf(at: Date): string {
  return at.toISOString().slice(11, 16).replace(":", "");
}

async function counted(
  kind: string,
  cap: { visitor: number; global: number },
  userId: string,
  at: Date,
  overMessage: string,
): Promise<void> {
  const { count } = await import("../ai/guard.server.ts");
  const verdict = await count(kind, cap, userId, { onStoreError: "closed", at });
  if (verdict.ok) return;
  // "global" is also what a count that couldn't be stored says.
  throw new PublicError(verdict.reason === "visitor" ? overMessage : FALLBACK.photos, 429);
}

/** One photo job. Call it once the request has passed its own checks, before Printful hears of it. */
export async function assertPhotoAllowed(userId: string, at: Date = new Date()): Promise<void> {
  // The day first: an account past its 30 stops here and never touches the site's minute.
  await counted("photo", PHOTO_DAY_CAP, userId, at, PHOTO_DAY_MESSAGE);
  await counted(`photo-min:${minuteOf(at)}`, PHOTO_MINUTE_CAP, userId, at, PHOTO_BURST_MESSAGE);
}

/** One status check on a job still rendering. */
export async function assertPhotoPollAllowed(userId: string, at: Date = new Date()): Promise<void> {
  await counted(`photo-poll:${minuteOf(at)}`, PHOTO_POLL_CAP, userId, at, PHOTO_BURST_MESSAGE);
}
