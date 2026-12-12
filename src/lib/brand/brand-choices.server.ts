import { HOUSE_BLANKS } from "../pod/house-blanks.ts";
import { mergeChoices, type BrandChoices, type ChoiceSource } from "./brand-choices.ts";

export type BrandChoicesRead = {
  choices: BrandChoices;
  /** False when a piece couldn't be read and its hand list stood in, so live colours may be missing. */
  complete: boolean;
};

const FRESH_MS = 10 * 60_000;
// A miss is tried again sooner, so one slow answer from the printer doesn't stick for ten minutes.
const RETRY_MS = 60_000;
// The printer's calls have no time limit of their own, and the store editor waits on these.
const READ_LIMIT_MS = 5_000;

let cache: { mode: string; until: number; read: Promise<BrandChoicesRead> } | null = null;

/**
 * The inks, blank colours and spots a brand may pick from, as the studio offers them: each
 * house piece read the way the studio reads it (in live mode, from the printer), all at once.
 * A piece that fails or takes over five seconds falls back to its hand list. Kept for ten
 * minutes. Never throws.
 */
export function brandChoices(): Promise<BrandChoicesRead> {
  const mode = process.env.POD_MODE ?? "";
  const now = Date.now();
  if (cache && cache.mode === mode && now < cache.until) return cache.read;
  const entry = { mode, until: now + FRESH_MS, read: readChoices() };
  cache = entry;
  void entry.read.then(
    ({ complete }) => {
      if (!complete) entry.until = Math.min(entry.until, Date.now() + RETRY_MS);
    },
    () => {
      // Never keep a failed read: the next caller tries again.
      if (cache === entry) cache = null;
    },
  );
  return entry.read;
}

export function resetBrandChoicesForTests(): void {
  cache = null;
}

async function readChoices(): Promise<BrandChoicesRead> {
  const failed: string[] = [];
  const studio = import("../studio/shared.server.ts");
  const products = await Promise.all(
    HOUSE_BLANKS.map(async (blank): Promise<ChoiceSource> => {
      try {
        return await withinLimit(studio.then((module) => module.loadProduct(blank.id)));
      } catch (error) {
        failed.push(`${blank.id} (${error instanceof Error ? error.message : String(error)})`);
        return blank;
      }
    }),
  );
  if (failed.length > 0) {
    console.warn(`Brand choices used the hand list for ${failed.join(", ")}`);
  }
  try {
    return { choices: mergeChoices(products), complete: failed.length === 0 };
  } catch (error) {
    // A piece the printer described in a way the merge can't read: use the hand lists alone.
    console.warn(`Brand choices used the hand lists: ${error instanceof Error ? error.message : String(error)}`);
    return { choices: mergeChoices(HOUSE_BLANKS), complete: false };
  }
}

function withinLimit<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("no answer in time")), READ_LIMIT_MS);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
