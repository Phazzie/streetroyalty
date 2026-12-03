import { describe, expect, it } from "vitest";
import { CatalogReadError, createCatalogReader } from "./catalog-reader.server.ts";

function readerWith(respond: (url: string) => Response | Promise<Response>, maxWaitMs = 60_000) {
  const urls: string[] = [];
  const reader = createCatalogReader({
    apiKey: "k",
    pauseMs: 0,
    maxWaitMs,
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

  it("reads a list with no paging as empty-ended, and prices with no data as none", async () => {
    const { reader } = readerWith((url) =>
      Response.json(url.includes("/prices") ? {} : { data: "nope" }),
    );
    expect(await reader.listPage(0, 100)).toEqual({ items: [], total: 0 });
    expect(await reader.prices("71")).toBeNull();
  });

  it("passes on Printful's own error message", async () => {
    const { reader } = readerWith(() => Response.json({ error: { message: "Bad key" } }, { status: 401 }));
    await expect(reader.variants("71")).rejects.toMatchObject({ status: 401, message: "Bad key" });
  });
});
