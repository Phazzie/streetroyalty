/**
 * Reads Printful's public catalog (v2) with the shop's key. Only reads: nothing here
 * spends money or touches the store. Calls are spaced out and a 429 waits as long as
 * Printful asks, so a full refresh stays inside Printful's rate limit.
 */

import { higherPriceRead, pricePaths, regionsAgree } from "./catalog-rules.ts";

type FetchLike = typeof fetch;

export type CatalogReader = {
  /** One page of `GET /v2/catalog-products`. */
  listPage(offset: number, limit: number): Promise<{ items: unknown[]; total: number }>;
  /** `GET /v2/catalog-products/{id}/prices` in US dollars, both regions as one read (see `pricePaths`). */
  prices(productId: string): Promise<unknown>;
  /** Every page of `GET /v2/catalog-products/{id}/catalog-variants`. */
  variants(productId: string): Promise<unknown[]>;
  /** Every page of `GET /v2/catalog-products/{id}/availability`, for the US. */
  availability(productId: string): Promise<unknown[]>;
};

export class CatalogReadError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "CatalogReadError";
    this.status = status;
  }
}

export function createCatalogReader(options: {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: FetchLike;
  /** Pause between calls, in ms. Tests pass 0. */
  pauseMs?: number;
  /** Longest wait a 429 may ask for before the run gives up, in ms. */
  maxWaitMs?: number;
  /** When the run must be done, in epoch ms. A 429 asking to wait past it gives up instead. */
  deadline?: number;
  /** One call's time limit, in ms. */
  timeoutMs?: number;
}): CatalogReader {
  const baseUrl = (options.baseUrl ?? "https://api.printful.com").replace(/\/$/, "");
  const fetchImpl = options.fetchImpl ?? fetch;
  const pauseMs = options.pauseMs ?? 400;
  const maxWaitMs = options.maxWaitMs ?? 60_000;
  const timeoutMs = options.timeoutMs ?? 20_000;
  let last = 0;

  const sleep = (ms: number) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve());

  /** A 5xx, a network error or a timeout: worth one more try. */
  const transient = (error: CatalogReadError) => error.status >= 500;

  async function get(path: string): Promise<Record<string, unknown>> {
    let repeated = false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await sleep(last + pauseMs - Date.now());
      last = Date.now();
      let failure: CatalogReadError;
      try {
        const response = await fetchImpl(`${baseUrl}${path}`, {
          headers: { Authorization: `Bearer ${options.apiKey}`, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.status === 429) {
          const seconds = Number(response.headers.get("retry-after"));
          const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 10_000;
          const left = (options.deadline ?? Number.POSITIVE_INFINITY) - Date.now() - 2_000;
          if (wait > maxWaitMs || wait > left) break;
          await sleep(wait);
          continue;
        }
        const raw = await response.text();
        let json: unknown = {};
        try {
          json = raw ? JSON.parse(raw) : {};
        } catch {
          throw new CatalogReadError(`Printful returned a non-JSON response (${response.status})`, response.status);
        }
        if (!response.ok) {
          const error = (json as { error?: { message?: string } }).error;
          throw new CatalogReadError(error?.message || `Printful error ${response.status}`, response.status);
        }
        return json && typeof json === "object" ? (json as Record<string, unknown>) : {};
      } catch (error) {
        if (error instanceof CatalogReadError) failure = error;
        else {
          const name = (error as { name?: unknown } | null)?.name;
          failure =
            name === "TimeoutError" || name === "AbortError"
              ? new CatalogReadError("Printful did not answer in time", 504)
              : new CatalogReadError(`Printful catalog request failed: ${error instanceof Error ? error.message : "network error"}`, 502);
        }
      }
      // One more try for a failure a repeat might get past, if the run has room for it.
      const left = (options.deadline ?? Number.POSITIVE_INFINITY) - Date.now() - 2_000;
      if (repeated || !transient(failure) || attempt >= 2 || left < pauseMs + timeoutMs) throw failure;
      repeated = true;
    }
    throw new CatalogReadError("Printful kept asking to slow down", 429);
  }

  const items = (json: Record<string, unknown>): unknown[] => (Array.isArray(json.data) ? json.data : []);

  async function everyPage(path: string): Promise<unknown[]> {
    const all: unknown[] = [];
    for (let offset = 0; offset < 2000; offset += 100) {
      const json = await get(`${path}limit=100&offset=${offset}`);
      const page = items(json);
      all.push(...page);
      const total = Number((json.paging as { total?: unknown } | undefined)?.total);
      if (page.length < 100 || (Number.isFinite(total) && all.length >= total)) break;
    }
    return all;
  }

  return {
    async listPage(offset, limit) {
      const json = await get(`/v2/catalog-products?limit=${limit}&offset=${offset}`);
      const paging = json.paging as { total?: unknown } | undefined;
      const total = Number(paging?.total);
      return { items: items(json), total: Number.isFinite(total) ? total : 0 };
    },
    async prices(productId) {
      // Prices come in pages of variants: keep reading and merge them, or later colours and sizes go missing.
      const regions: unknown[][] = [];
      for (const path of pricePaths(productId)) {
        const first = await get(`${path}&limit=100&offset=0`);
        const pages: unknown[] = [first.data];
        const total = Number((first.paging as { total?: unknown } | undefined)?.total);
        for (let offset = 100; Number.isFinite(total) && offset < Math.min(total, 2000); offset += 100) {
          const page = (await get(`${path}&limit=100&offset=${offset}`)).data as { variants?: unknown[] } | undefined;
          pages.push(page);
          if (!Array.isArray(page?.variants) || page.variants.length === 0) break;
        }
        regions.push(pages);
      }
      // An empty or short region fails the product, like a refusal: it keeps what it had.
      if (!regionsAgree(regions)) throw new CatalogReadError(`Printful's prices for ${productId} came back incomplete`, 502);
      return higherPriceRead(regions.flat());
    },
    variants(productId) {
      return everyPage(`/v2/catalog-products/${encodeURIComponent(productId)}/catalog-variants?`);
    },
    availability(productId) {
      // With no region named, Printful answers for the USA, where the shop sells.
      return everyPage(`/v2/catalog-products/${encodeURIComponent(productId)}/availability?`);
    },
  };
}
