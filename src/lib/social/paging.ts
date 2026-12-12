/**
 * Paging the rack and a maker's rack. Pure, so the server functions' validators, the server
 * and the pages share one set of limits.
 */

/** One page: a multiple of the 2, 3 and 4 column grids. */
export const PAGE_SIZE = 48;
const MAX_OFFSET = 10_000;

/**
 * Which page to read. `after` is the `next` key the page before handed back; `offset` skips
 * rows past it (0-10,000); `limit` is 1-48.
 */
export type PageAsk = { offset?: number; limit?: number; after?: string | null };

function whole(value: unknown, min: number, max: number, fallback: number): number {
  const number = Math.floor(Number(value ?? fallback));
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

/** The page asked for, inside its limits. */
export function pageAsk(input: PageAsk | undefined): Required<PageAsk> {
  return {
    offset: whole(input?.offset, 0, MAX_OFFSET, 0),
    limit: whole(input?.limit, 1, PAGE_SIZE, PAGE_SIZE),
    after: typeof input?.after === "string" && input.after ? input.after.slice(0, 120) : null,
  };
}

/** The first page: no key and no offset. */
export function isFirstPage(page: PageAsk | undefined): boolean {
  return !page?.after && !(Number(page?.offset) > 0);
}

/** The list with a new page added on the end, leaving out any piece already shown. */
export function appendNew<T extends { id: string }>(current: readonly T[], page: readonly T[]): T[] {
  const seen = new Set(current.map((item) => item.id));
  const added = page.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return [...current, ...added];
}
