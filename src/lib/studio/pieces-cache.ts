/**
 * The studio's catalog, fetched once per tab. The start screen and the blank picker both
 * want every piece; without this each mount asked the server again. Client-side only: the
 * /pieces loader still calls allPieces itself, since it runs on the server too.
 */
import { allPieces } from "./pieces-api.ts";

type AllPieces = Awaited<ReturnType<typeof allPieces>>;

/** How long one read serves the tab before the next mount reads again. */
export const PIECES_TTL_MS = 5 * 60_000;

let kept: { promise: Promise<AllPieces>; at: number } | null = null;

/** Every piece the studio can make, from the read already under way or done in the last 5 minutes. */
export function loadAllPieces(): Promise<AllPieces> {
  const now = Date.now();
  if (kept && now - kept.at < PIECES_TTL_MS) return kept.promise;
  const promise = allPieces();
  const entry = { promise, at: now };
  kept = entry;
  // A failed read, or one that only got the house pieces, is dropped, so the next mount
  // tries again instead of keeping it for five minutes.
  promise.then(
    (result) => {
      if (result.complete === false && kept === entry) kept = null;
    },
    () => {
      if (kept === entry) kept = null;
    },
  );
  return promise;
}

/** Forget the kept read. For tests, and nothing else needs it. */
export function forgetAllPieces(): void {
  kept = null;
}
