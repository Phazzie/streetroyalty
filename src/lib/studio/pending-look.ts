import type { StudioStart } from "./ideas.ts";

/**
 * A look picked while signed out, kept for the trip to the sign-in page and back, so
 * signing in to publish doesn't throw the look (or the uploaded logo) away. Kept in this
 * tab only, and taken back once.
 */
const KEY = "studio:pending-look";

export function savePendingLook(start: StudioStart): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(start));
  } catch {
    // Storage full or blocked: signing in still works, the look just isn't kept.
  }
}

/** The kept look, if it is for this piece. Read once: it is cleared either way. */
export function takePendingLook(pieceId: string): StudioStart | null {
  let raw: string | null = null;
  try {
    raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as StudioStart;
    const ok =
      (value?.kind === "idea" && Array.isArray(value.card?.ops)) ||
      (value?.kind === "logo" &&
        typeof value.src === "string" &&
        value.src.startsWith("data:image/"));
    return ok && value.card?.piece?.id === pieceId && typeof value.card.color?.name === "string"
      ? value
      : null;
  } catch {
    return null;
  }
}
