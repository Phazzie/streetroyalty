import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { catalogPiece, catalogStatus, listPieces, pieceForVariant, syncCatalog } from "./catalog.server.ts";
import { createCatalogReader } from "./catalog-reader.server.ts";
import { REASONS } from "./catalog-rules.ts";
import { truncateAll } from "../../test/db.ts";
import { catalogAvailability, catalogPage, catalogPrices, catalogProduct, catalogVariants } from "../../test/fixtures/printful-catalog.ts";
import { seenTo, server } from "../../test/msw/server.ts";

const API = "https://api.printful.com/v2/catalog-products";

/** Printful with these products; each printable one has four priced variants. */
function printfulHas(products: ReturnType<typeof catalogProduct>[], options: { pageSize?: number } = {}) {
  const pageSize = options.pageSize ?? 100;
  server.use(
    http.get(API, ({ request }) => {
      const url = new URL(request.url);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      return HttpResponse.json(catalogPage(products.slice(offset, offset + pageSize), products.length, offset));
    }),
    http.get(`${API}/:id/prices`, ({ params }) => HttpResponse.json(catalogPrices(Number(params.id)))),
    http.get(`${API}/:id/catalog-variants`, ({ params }) => HttpResponse.json(catalogVariants(Number(params.id)))),
    http.get(`${API}/:id/availability`, ({ params }) => HttpResponse.json(catalogAvailability(Number(params.id)))),
  );
}

const reader = () => createCatalogReader({ apiKey: "pf-test-key", pauseMs: 0 });

const LINEUP = [
  catalogProduct(71),
  catalogProduct(146, { type: "HOODIE", name: "Unisex Heavy Blend Hoodie" }),
  catalogProduct(19, { type: "MUG", name: "White Glossy Mug" }),
  catalogProduct(388, { techniques: [{ key: "sublimation" }], name: "All-Over Print Hoodie" }),
  catalogProduct(206, { techniques: [{ key: "embroidery" }], name: "Dad Hat" }),
  catalogProduct(12, { is_discontinued: true }),
];

beforeEach(async () => {
  await truncateAll();
});

describe("reading Printful's catalog", () => {
  it("shows the pieces the studio can print, with prices, and says why the rest are left out", async () => {
    printfulHas(LINEUP);
    const report = await syncCatalog({ reader: reader() });
    expect(report).toMatchObject({ listed: 6, printfulTotal: 6, detailed: 2, shown: 2, leftOut: 4 });
    expect(report.error).toBeUndefined();

    const pieces = await listPieces();
    expect(pieces.map((piece) => [piece.id, piece.group, piece.fromCents])).toEqual([
      ["146", "hoodies", 1250],
      ["71", "tees", 1250],
    ]);

    const status = await catalogStatus();
    expect(status).toMatchObject({ printfulTotal: 6, shown: 2, waiting: 0 });
    expect(status.leftOut).toEqual(
      expect.arrayContaining([
        { reason: REASONS.notClothing, count: 1, names: ["White Glossy Mug"] },
        { reason: REASONS.allOver, count: 1, names: ["All-Over Print Hoodie"] },
        { reason: REASONS.discontinued, count: 1, names: ["Unisex Tee 12"] },
      ]),
    );
    expect(status.leftOut.flatMap((group) => group.names)).not.toContain("Dad Hat");
    expect(status.lastReport?.shown).toBe(2);
    // Only printable pieces cost a detail read: prices with no region and for North America.
    expect(seenTo("api.printful.com").filter((call) => call.url.includes("/prices"))).toHaveLength(4);
  });

  it("opens one piece with its variants, and finds a piece by one of its variants", async () => {
    printfulHas(LINEUP);
    await syncCatalog({ reader: reader() });
    const piece = await catalogPiece("71");
    expect(piece?.variants.map((variant) => variant.id)).toEqual(["7101", "7102", "7103", "7104"]);
    expect(piece?.summary.spots.find((spot) => spot.placement === "back")?.extraCents).toBe(595);
    expect(await pieceForVariant("7103")).toBe("71");
    expect(await pieceForVariant("999999")).toBeNull();
    expect(await pieceForVariant("71'; drop table pod_catalog; --")).toBeNull();
    expect(await catalogPiece("19")).toBeNull();
    expect(await catalogPiece("not-a-number")).toBeNull();
  });

  it("pages through a long list", async () => {
    const many = Array.from({ length: 250 }, (_, index) => catalogProduct(1000 + index));
    printfulHas(many);
    const report = await syncCatalog({ reader: reader(), detailBudget: 3 });
    expect(report).toMatchObject({ listed: 250, printfulTotal: 250, detailed: 3, shown: 3 });
    expect((await catalogStatus()).waiting).toBe(247);
  });

  it("reads the rest of the details on the next run, without listing again the same day", async () => {
    printfulHas(LINEUP);
    const first = new Date("2026-12-03T06:00:00Z");
    await syncCatalog({ reader: reader(), now: first, detailBudget: 1 });
    expect((await catalogStatus()).waiting).toBe(1);
    const lists = () => seenTo("api.printful.com").filter((call) => new URL(call.url).pathname === "/v2/catalog-products").length;
    const before = lists();
    const second = await syncCatalog({ reader: reader(), now: new Date("2026-12-03T07:00:00Z") });
    expect(second).toMatchObject({ listed: 0, detailed: 1, shown: 2 });
    expect(lists()).toBe(before);
  });

  it("reads every piece again, without waiting a week, once the reading rules change", async () => {
    printfulHas(LINEUP);
    await syncCatalog({ reader: reader(), now: new Date("2026-12-03T06:00:00Z") });
    const sql = await getSql();
    // A piece read under the old rules: no version on its details.
    const [row] = await sql<{ detail_json: string }>`select detail_json from pod_catalog where product_id = '71'`;
    const { v: _v, ...old } = JSON.parse(row!.detail_json) as Record<string, unknown>;
    await sql`update pod_catalog set detail_json = ${JSON.stringify(old)} where product_id = '71'`;
    const again = await syncCatalog({ reader: reader(), now: new Date("2026-12-03T07:00:00Z") });
    expect(again).toMatchObject({ listed: 0, detailed: 1 });
  });

  it("drops a piece Printful no longer lists", async () => {
    printfulHas(LINEUP);
    await syncCatalog({ reader: reader(), now: new Date("2026-12-01T06:00:00Z") });
    printfulHas(LINEUP.filter((item) => item.id !== 146));
    await syncCatalog({ reader: reader(), now: new Date("2026-12-02T06:00:00Z") });
    expect((await listPieces()).map((piece) => piece.id)).toEqual(["71"]);
    expect(await catalogPiece("146")).toBeNull();
    const gone = (await catalogStatus()).leftOut.find((group) => group.reason === REASONS.gone);
    expect(gone?.names).toEqual(["Unisex Heavy Blend Hoodie"]);
  });

  it("leaves out a piece Printful gives no priced sizes for", async () => {
    printfulHas([catalogProduct(71)]);
    server.use(http.get(`${API}/71/prices`, () => HttpResponse.json({ data: { currency: "USD", product: { placements: [] }, variants: [] } })));
    const report = await syncCatalog({ reader: reader() });
    expect(report).toMatchObject({ shown: 0, leftOut: 1 });
    expect((await catalogStatus()).leftOut[0]?.reason).toBe(REASONS.noVariants);
  });

  it("reads a piece again once Printful prices it, without waiting a week", async () => {
    printfulHas([catalogProduct(71)]);
    server.use(http.get(`${API}/71/prices`, () => HttpResponse.json({ data: { currency: "USD", product: { placements: [] }, variants: [] } })));
    await syncCatalog({ reader: reader(), now: new Date("2026-12-01T06:00:00Z") });
    expect(await listPieces()).toEqual([]);
    printfulHas([catalogProduct(71)]);
    const report = await syncCatalog({ reader: reader(), now: new Date("2026-12-02T06:00:00Z") });
    expect(report).toMatchObject({ detailed: 1, shown: 1 });
  });
});

describe("what can really be ordered", () => {
  it("offers only the colours and sizes Printful has in stock", async () => {
    printfulHas([catalogProduct(71)]);
    server.use(
      http.get(`${API}/71/availability`, () =>
        HttpResponse.json(catalogAvailability(71, { 7102: "out of stock", 7103: "not fulfillable" })),
      ),
    );
    await syncCatalog({ reader: reader() });
    const piece = await catalogPiece("71");
    expect(piece?.variants.map((variant) => variant.id)).toEqual(["7101", "7104"]);
    expect(piece?.summary.sizes).toEqual(["S", "M"]);
    expect(piece?.summary.colors.map((color) => color.name)).toEqual(["Black", "White"]);
    expect(await pieceForVariant("7102")).toBeNull();
  });

  it("leaves out a piece with nothing in stock, and says so", async () => {
    printfulHas([catalogProduct(71)]);
    server.use(
      http.get(`${API}/71/availability`, () =>
        HttpResponse.json(catalogAvailability(71, { 7101: "out of stock", 7102: "out of stock", 7103: "out of stock", 7104: "not fulfillable" })),
      ),
    );
    expect(await syncCatalog({ reader: reader() })).toMatchObject({ shown: 0, leftOut: 1 });
    expect((await catalogStatus()).leftOut[0]?.reason).toBe(REASONS.soldOut);
  });

  it("leaves a house hat off the left-out list, and still names another embroidery hat", async () => {
    printfulHas([
      catalogProduct(206, { techniques: [{ key: "embroidery" }], name: "Dad Hat" }),
      catalogProduct(266, { techniques: [{ key: "embroidery" }], name: "Beanie" }),
      catalogProduct(999, { techniques: [{ key: "embroidery" }], name: "Bucket Hat", type: "HAT" }),
    ]);
    await syncCatalog({ reader: reader() });
    const names = (await catalogStatus()).leftOut.flatMap((group) => group.names);
    expect(names).toContain("Bucket Hat");
    expect(names).not.toContain("Dad Hat");
    expect(names).not.toContain("Beanie");
  });

  it("reads embroidery availability for a house top, and drops stitched areas when embroidery is out", async () => {
    printfulHas([catalogProduct(380, { type: "HOODIE", name: "Premium Pullover Hoodie" })]);
    server.use(
      http.get(`${API}/380/availability`, () => {
        const body = catalogAvailability(380, { 38002: "out of stock" });
        body.data[0]!.techniques[1]!.selling_regions[0]!.availability = "out of stock";
        return HttpResponse.json(body);
      }),
    );
    await syncCatalog({ reader: reader() });
    const piece = await catalogPiece("380");
    const first = piece?.variants.find((variant) => variant.id === "38001");
    const second = piece?.variants.find((variant) => variant.id === "38002");
    expect(first).toBeTruthy();
    expect(first?.areas.some((area) => area.placement === "embroidery_chest_left")).toBe(false);
    expect(first?.areas.some((area) => area.placement === "front")).toBe(true);
    expect(first?.stitchCents).toBeUndefined();
    // DTG out of stock, embroidery still in stock: the size stays for stitching.
    expect(second).toBeTruthy();
    expect(second?.areas.some((area) => area.placement === "embroidery_chest_left")).toBe(true);
    expect(second?.areas.some((area) => area.placement === "front")).toBe(false);
    const third = piece?.variants.find((variant) => variant.id === "38003");
    expect(third?.areas.some((area) => area.placement === "embroidery_chest_left")).toBe(true);
  });

  it("never offers the mockup placement, so the front isn't charged twice", async () => {
    printfulHas([catalogProduct(71)]);
    await syncCatalog({ reader: reader() });
    const piece = await catalogPiece("71");
    expect(piece?.summary.spots.map((spot) => spot.placement)).toEqual(["front", "back", "sleeve_left"]);
    expect(piece?.summary.spots[0]).toEqual({ placement: "front", title: "Front" });
  });
});

describe("keeping runs safe", () => {
  it("carries on past a product Printful fails on, and tries it again later", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    printfulHas(LINEUP);
    // Printful fails on the tee every time; the hoodie must still be read.
    server.use(http.get(`${API}/71/prices`, () => HttpResponse.json({ error: { message: "Internal" } }, { status: 500 })));
    const first = await syncCatalog({ reader: reader(), now: new Date("2026-12-03T06:00:00Z") });
    expect(first).toMatchObject({ detailed: 1, failed: 1, shown: 1 });
    expect(first.error).toBeUndefined();
    expect((await listPieces()).map((piece) => piece.id)).toEqual(["146"]);
    expect((await catalogStatus()).waiting).toBe(1);

    printfulHas(LINEUP);
    const second = await syncCatalog({ reader: reader(), now: new Date("2026-12-03T07:00:00Z") });
    expect(second).toMatchObject({ detailed: 1, shown: 2 });
  });

  it("keeps a piece whose weekly refresh failed due, so old prices aren't kept another week", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    printfulHas([catalogProduct(71)]);
    await syncCatalog({ reader: reader(), now: new Date("2026-12-01T06:00:00Z") });
    server.use(http.get(`${API}/71/prices`, () => HttpResponse.json({ error: { message: "Internal" } }, { status: 500 })));
    const failed = await syncCatalog({ reader: reader(), now: new Date("2026-12-09T06:00:00Z") });
    expect(failed).toMatchObject({ detailed: 0, failed: 1, shown: 1 });
    printfulHas([catalogProduct(71)]);
    const retried = await syncCatalog({ reader: reader(), now: new Date("2026-12-09T07:00:00Z") });
    expect(retried).toMatchObject({ listed: 0, detailed: 1 });
  });

  it("stops the whole run when Printful turns the key away", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    printfulHas(LINEUP);
    server.use(http.get(`${API}/:id/prices`, () => HttpResponse.json({ error: { message: "Bad key" } }, { status: 401 })));
    const report = await syncCatalog({ reader: reader() });
    expect(report.error).toBe("Bad key");
    expect(seenTo("api.printful.com").filter((call) => call.url.includes("/prices"))).toHaveLength(1);
  });

  it("does nothing without a Printful key", async () => {
    expect(await syncCatalog({ reader: null })).toMatchObject({ skipped: "no-key", shown: 0 });
  });

  it("waits half an hour between runs unless forced, and never runs twice at once", async () => {
    printfulHas(LINEUP);
    const now = new Date("2026-12-03T06:00:00Z");
    await syncCatalog({ reader: reader(), now });
    expect(await syncCatalog({ reader: reader(), now: new Date("2026-12-03T06:10:00Z") })).toMatchObject({ skipped: "recent" });
    expect((await syncCatalog({ reader: reader(), now: new Date("2026-12-03T06:10:00Z"), force: true })).skipped).toBeUndefined();

    const sql = await getSql();
    await sql`update pod_catalog_state set lock_until = ${new Date("2026-12-03T09:05:00Z")} where id = 1`;
    expect(await syncCatalog({ reader: reader(), now: new Date("2026-12-03T09:00:00Z"), force: true })).toMatchObject({ skipped: "running" });
    // A lock left by a run that died expires.
    expect((await syncCatalog({ reader: reader(), now: new Date("2026-12-03T09:06:00Z") })).skipped).toBeUndefined();
  });

  it("stops reading details at the deadline and finishes cleanly", async () => {
    printfulHas(LINEUP);
    const report = await syncCatalog({ reader: reader(), deadline: Date.now() - 1 });
    expect(report).toMatchObject({ listed: 6, detailed: 0, shown: 0 });
    expect((await catalogStatus()).waiting).toBe(2);
  });

  it("records a Printful failure instead of throwing, and keeps what it had", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    printfulHas(LINEUP);
    await syncCatalog({ reader: reader(), now: new Date("2026-12-01T06:00:00Z") });
    server.use(http.get(API, () => HttpResponse.json({ error: { message: "Bad key" } }, { status: 401 })));
    const report = await syncCatalog({ reader: reader(), now: new Date("2026-12-02T06:00:00Z") });
    expect(report.error).toBe("Bad key");
    expect(report.shown).toBe(2);
    expect((await listPieces()).length).toBe(2);
  });

  it("waits when Printful asks it to slow down", async () => {
    printfulHas([catalogProduct(71)]);
    let first = true;
    server.use(
      http.get(`${API}/71/prices`, () => {
        if (!first) return HttpResponse.json(catalogPrices(71));
        first = false;
        return new HttpResponse(null, { status: 429, headers: { "retry-after": "0.01" } });
      }),
    );
    expect(await syncCatalog({ reader: reader() })).toMatchObject({ shown: 1 });
  });
});

describe("reading prices", () => {
  it("keeps what it had and tries again when one region's prices can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // A refusal, and a reply with no prices in it, count the same.
    for (const status of [500, 200]) {
      await truncateAll();
      printfulHas([catalogProduct(71)]);
      server.use(
        http.get(`${API}/71/prices`, ({ request }) =>
          new URL(request.url).searchParams.get("selling_region_name") !== "north_america"
            ? HttpResponse.json(catalogPrices(71))
            : status === 200
              ? HttpResponse.json({})
              : HttpResponse.json({ error: { message: "Printful is down" } }, { status }),
        ),
      );
      expect(await syncCatalog({ reader: reader() }), String(status)).toMatchObject({ detailed: 0, failed: 1, shown: 0 });
      expect(await catalogPiece("71")).toBeNull();
    }
  });

  it("reads every page of variant prices, so later colours keep their price", async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${API}/71/prices`, ({ request }) => {
        const query = new URL(request.url).searchParams;
        const offset = Number(query.get("offset") ?? 0);
        seen.push(`${query.get("selling_region_name") ?? "none"} ${offset}`);
        const ids = Array.from({ length: offset === 0 ? 100 : 20 }, (_, index) => offset + index + 1);
        return HttpResponse.json({
          data: {
            currency: "USD",
            product: { id: 71, placements: [] },
            variants: ids.map((id) => ({ id, techniques: [{ technique_key: "dtg", price: "10.00" }] })),
          },
          paging: { total: 120, offset, limit: 100 },
        });
      }),
    );
    const prices = (await reader().prices("71")) as { variants: unknown[]; currency: string };
    expect(seen).toEqual(["none 0", "none 100", "north_america 0", "north_america 100"]);
    expect(prices.variants).toHaveLength(120);
    expect(prices.currency).toBe("USD");
  });
});

describe("GET /api/cron/catalog", () => {
  type Handler = (ctx: { request: Request; params: Record<string, string> }) => Promise<Response>;
  async function call(authorization?: string): Promise<Response> {
    const { Route } = await import("@/routes/api/cron/catalog.ts");
    const get = (Route as unknown as { options: { server: { handlers: { GET: Handler } } } }).options.server.handlers.GET;
    return get({
      request: new Request("https://streetroyalty.test/api/cron/catalog", {
        headers: authorization ? { authorization } : {},
      }),
      params: {},
    });
  }

  it("refuses everything while CRON_SECRET is unset", async () => {
    delete process.env.CRON_SECRET;
    expect((await call("Bearer ")).status).toBe(401);
    expect((await call()).status).toBe(401);
  });

  it("answers only the scheduler's secret", async () => {
    process.env.CRON_SECRET = "a-long-cron-secret-123";
    delete process.env.PRINTFUL_API_KEY;
    expect((await call("Bearer wrong")).status).toBe(401);
    const response = await call("Bearer a-long-cron-secret-123");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ skipped: "no-key" });
  });

  it("refuses a bearer token of the right length but the wrong value", async () => {
    process.env.CRON_SECRET = "a-long-cron-secret-123";
    const expected = "Bearer a-long-cron-secret-123";
    const wrong = "Bearer a-long-cron-secret-124";
    expect(wrong).toHaveLength(expected.length);
    expect((await call(wrong)).status).toBe(401);
  });
});
