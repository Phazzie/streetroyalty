import { pricePaths } from "./catalog-rules.ts";
import { HOUSE_BLANKS } from "./house-blanks.ts";
import { houseDrift } from "./house-prices.ts";

/**
 * The v2 price drift check. Catalog price reads only: nothing here places an order.
 * Tries the public catalog first, and uses the shop key only when Printful refuses a keyless read.
 */
export async function checkHousePriceDrift(
  fetchImpl: typeof fetch = fetch,
): Promise<{ drift: string[]; checked: number }> {
  const drift: string[] = [];
  let checked = 0;
  for (const blank of HOUSE_BLANKS) {
    const pages: unknown[] = [];
    for (const path of pricePaths(blank.printfulId)) {
      for (let offset = 0; offset < 2000; offset += 100) {
        const url = `https://api.printful.com${path}&limit=100&offset=${offset}`;
        const read = (headers: Record<string, string>) =>
          fetchImpl(url, { method: "GET", headers, signal: AbortSignal.timeout(15_000) });
        let response: Response;
        try {
          response = await read({ Accept: "application/json" });
        } catch {
          response = await read({ Accept: "application/json" });
        }
        if (response.status === 429 || response.status >= 500) response = await read({ Accept: "application/json" });
        const key = process.env.PRINTFUL_API_KEY?.trim();
        if ((response.status === 401 || response.status === 403) && key) {
          response = await read({ Accept: "application/json", Authorization: `Bearer ${key}` });
        }
        if (!response.ok) throw new Error(`Printful prices ${response.status}`);
        const json = (await response.json()) as {
          data?: { variants?: unknown[] };
          paging?: { total?: number };
        };
        pages.push(json.data);
        const total = Number(json.paging?.total);
        if (!Number.isFinite(total) || offset + 100 >= total || (json.data?.variants?.length ?? 0) === 0) break;
      }
    }
    drift.push(...houseDrift(blank, pages));
    checked += 1;
  }
  return { drift, checked };
}
