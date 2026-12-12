import { describe, expect, it } from "vitest";
import { CatalogReadError, createCatalogReader } from "./catalog-reader.server.ts";
import { readPrices } from "./catalog-rules.ts";

function readerWith(respond: (url: string) => Response | Promise<Response>, maxWaitMs = 60_000, deadline?: number) {
  const urls: string[] = [];
  const reader = createCatalogReader({
    apiKey: "k",
    pauseMs: 0,
    maxWaitMs,
    deadline,
    fetchImpl: (async (input: string | URL | Request) => {
      urls.push(String(input));
      return respond(String(input));
    }) as typeof fetch,
  });
  return { reader, urls };
}

describe("the catalog reader", () => {
  it("says what failed when Printful can't be reached", async () => {
    const { reader } = readerWith(() => {
      throw new Error("socket hang up");
    });
    await expect(reader.listPage(0, 100)).rejects.toMatchObject({ status: 502, message: /socket hang up/ });
  });

  it("refuses a reply that isn't JSON", async () => {
    const { reader } = readerWith(() => new Response("<html>", { status: 502 }));
    await expect(reader.prices("71")).rejects.toBeInstanceOf(CatalogReadError);
  });

  it("gives up when Printful asks it to wait longer than a run can", async () => {
    const { reader, urls } = readerWith(() => new Response(null, { status: 429, headers: { "retry-after": "600" } }), 1000);
    await expect(reader.listPage(0, 100)).rejects.toMatchObject({ status: 429 });
    expect(urls).toHaveLength(1);
  });

  it("never waits past the run's deadline for Printful to let it back in", async () => {
    const started = Date.now();
    const { reader, urls } = readerWith(
      () => new Response(null, { status: 429, headers: { "retry-after": "5" } }),
      60_000,
      Date.now() + 3_000,
    );
    await expect(reader.prices("71")).rejects.toMatchObject({ status: 429 });
    expect(urls).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("tries once more after a 503", async () => {
    let calls = 0;
    const { reader, urls } = readerWith(() => {
      calls += 1;
      return calls === 1 ? new Response("<html>busy</html>", { status: 503 }) : Response.json({ data: [{ id: 1 }], paging: { total: 1 } });
    });
    expect(await reader.listPage(0, 100)).toEqual({ items: [{ id: 1 }], total: 1 });
    expect(urls).toHaveLength(2);
  });

  it("gives up on a call that hangs at its time limit", async () => {
    const urls: string[] = [];
    const reader = createCatalogReader({
      apiKey: "k",
      pauseMs: 0,
      timeoutMs: 30,
      fetchImpl: ((input: string | URL | Request, init?: RequestInit) => {
        urls.push(String(input));
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }) as typeof fetch,
    });
    const started = Date.now();
    await expect(reader.listPage(0, 100)).rejects.toMatchObject({ status: 504 });
    expect(urls).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("skips the retry when the run's deadline has no room for it", async () => {
    const { reader, urls } = readerWith(() => new Response(null, { status: 502 }), 60_000, Date.now() + 3_000);
    await expect(reader.listPage(0, 100)).rejects.toMatchObject({ status: 502 });
    expect(urls).toHaveLength(1);
  });

  it("reads every page of a product's stock", async () => {
    const { reader, urls } = readerWith((url) => {
      const offset = Number(new URL(url).searchParams.get("offset"));
      const ids = Array.from({ length: offset === 0 ? 100 : 5 }, (_, index) => ({ catalog_variant_id: offset + index }));
      return Response.json({ data: ids, paging: { total: 105, offset, limit: 100 } });
    });
    expect(await reader.availability("765")).toHaveLength(105);
    expect(urls.map((url) => new URL(url).pathname + new URL(url).search)).toEqual([
      "/v2/catalog-products/765/availability?limit=100&offset=0",
      "/v2/catalog-products/765/availability?limit=100&offset=100",
    ]);
  });

  it("reads a list with no paging as empty-ended, and prices with no data as a failed read", async () => {
    const { reader } = readerWith((url) =>
      Response.json(url.includes("/prices") ? {} : { data: "nope" }),
    );
    expect(await reader.listPage(0, 100)).toEqual({ items: [], total: 0 });
    await expect(reader.prices("71")).rejects.toMatchObject({ status: 502 });
  });

  it("fails a product's prices when one region's read is empty, short or refused, rather than price from the other", async () => {
    const tee = (offset: number, count: number) => ({
      data: {
        product: { placements: [{ id: "back", technique_key: "dtg", price: "6.75" }] },
        variants: Array.from({ length: count }, (_, index) => ({ id: offset + index, techniques: [{ technique_key: "dtg", price: "17.25" }] })),
      },
      paging: { total: 101 },
    });
    const america = (url: string) => new URL(url).searchParams.get("selling_region_name") === "north_america";
    const offset = (url: string) => Number(new URL(url).searchParams.get("offset"));
    const page = (url: string) => tee(offset(url), offset(url) === 0 ? 100 : 1);
    const cases: ((url: string) => Response)[] = [
      // 200 with an empty body, or no data.
      (url) => (america(url) ? new Response("", { status: 200 }) : Response.json(page(url))),
      (url) => (america(url) ? Response.json({ data: null }) : Response.json(page(url))),
      // The second page of North America comes back empty: its last variant would be priced from the other region.
      (url) => (america(url) && offset(url) === 100 ? Response.json({ data: { variants: [] } }) : Response.json(page(url))),
    ];
    for (const respond of cases) {
      const { reader } = readerWith(respond);
      await expect(reader.prices("586")).rejects.toMatchObject({ status: 502, message: /incomplete/ });
    }
    const { reader } = readerWith((url) => (america(url) ? Response.json({}, { status: 500 }) : Response.json(page(url))));
    await expect(reader.prices("586")).rejects.toMatchObject({ status: 500 });
  });

  it("reads a product's prices with no region and for North America, every page, and keeps the higher of each", async () => {
    const { reader, urls } = readerWith((url) => {
      const query = new URL(url).searchParams;
      const offset = Number(query.get("offset"));
      const america = query.get("selling_region_name") === "north_america";
      const variants = Array.from({ length: offset === 0 ? 100 : 1 }, (_, index) => ({
        id: offset + index,
        techniques: [{ technique_key: "dtg", price: america && index === 0 ? "19.75" : "17.25", discounted_price: "14.75" }],
      }));
      const back = { id: "back", technique_key: "dtg", price: america ? "5.75" : "6.75", discounted_price: "5.50" };
      return Response.json({ data: { currency: "USD", product: { placements: [back] }, variants }, paging: { total: 101 } });
    });
    const prices = readPrices(await reader.prices("586"));
    expect(prices.variants.size).toBe(101);
    expect(prices.variants.get("0")).toBe(1975);
    expect(prices.variants.get("100")).toBe(1975);
    expect(prices.variants.get("1")).toBe(1725);
    expect(prices.spots.get("back")).toBe(675);
    expect(urls.map((url) => new URL(url).search)).toEqual([
      "?currency=USD&limit=100&offset=0",
      "?currency=USD&limit=100&offset=100",
      "?currency=USD&selling_region_name=north_america&limit=100&offset=0",
      "?currency=USD&selling_region_name=north_america&limit=100&offset=100",
    ]);
  });

  it("passes on Printful's own error message", async () => {
    const { reader } = readerWith(() => Response.json({ error: { message: "Bad key" } }, { status: 401 }));
    await expect(reader.variants("71")).rejects.toMatchObject({ status: 401, message: "Bad key" });
  });
});
