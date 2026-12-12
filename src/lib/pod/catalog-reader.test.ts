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

  it("reads a list with no paging as empty-ended, and prices with no data as none", async () => {
    const { reader } = readerWith((url) =>
      Response.json(url.includes("/prices") ? {} : { data: "nope" }),
    );
    expect(await reader.listPage(0, 100)).toEqual({ items: [], total: 0 });
    expect(await reader.prices("71")).toBeNull();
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
