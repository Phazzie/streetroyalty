import { describe, expect, it } from "vitest";
import { pricePaths } from "./catalog-rules.ts";
import { HOUSE_BLANKS } from "./house-blanks.ts";
import { houseDrift } from "./house-prices.ts";

/**
 * The drift check against Printful's live prices: fails when Printful charges more than the
 * hand list in house-blanks.ts for any house piece. Runs only with LIVE=1 (`npm run test:live`)
 * and the shop's key. Free GET reads of the public catalog's prices, nothing else.
 */

const key = process.env.PRINTFUL_API_KEY?.trim() || "";

/** Every page of one price read, as the `data` of each. */
async function everyPage(path: string): Promise<unknown[]> {
  const pages: unknown[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const response = await fetch(`https://api.printful.com${path}&limit=100&offset=${offset}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    });
    expect(response.status, path).toBe(200);
    const json = (await response.json()) as { data?: { variants?: unknown[] }; paging?: { total?: number } };
    pages.push(json.data);
    const total = Number(json.paging?.total);
    if (!Number.isFinite(total) || offset + 100 >= total || (json.data?.variants?.length ?? 0) === 0) break;
  }
  return pages;
}

describe.skipIf(!key)("the house prices against Printful's live prices", () => {
  for (const blank of HOUSE_BLANKS) {
    it(`${blank.id} is never priced under what Printful charges`, async () => {
      const reads = [];
      for (const path of pricePaths(blank.printfulId)) reads.push(await everyPage(path));
      // What the store's key sees for the first hand variant: list and discounted, each read.
      const first = String(Object.values(blank.colors[0]!.variants)[0]!.id);
      for (const [index, pages] of reads.entries()) {
        const row = pages
          .flatMap((page) => ((page as { variants?: { id: number; techniques?: unknown[] }[] } | undefined)?.variants ?? []))
          .find((item) => String(item.id) === first);
        console.info(`[house prices] ${blank.id} ${first} ${index === 0 ? "no region" : "north_america"}:`, JSON.stringify(row?.techniques));
      }
      expect(houseDrift(blank, reads.flat())).toEqual([]);
    });
  }
});
