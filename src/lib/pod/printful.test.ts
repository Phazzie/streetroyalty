import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { DETAIL_VERSION } from "./catalog-rules.ts";
import { HOUSE_BLANKS, houseVariantIds } from "./house-blanks.ts";
import { applyMarkup } from "./money.ts";
import { CLAIM_HOLD_MS } from "./order-flow.ts";
import { PRINTFUL_LIMITS, confirmWorstMs, createPrintfulProvider, studioCatalog } from "./printful.ts";
import { PodError } from "./types.ts";
import { buildMockupSvg, createSandboxProvider } from "./sandbox.ts";
import { signPrintfulBody, verifyPrintfulSignature } from "./signature.ts";

type Call = { url: string; method: string; body?: unknown };

function mockFetch(routes: (call: Call) => { status?: number; json: unknown; headers?: Record<string, string> }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const call = { url: String(input), method: init?.method ?? "GET", body };
    calls.push(call);
    const result = routes(call);
    return new Response(JSON.stringify(result.json), {
      status: result.status ?? 200,
      headers: { "content-type": "application/json", ...result.headers },
    });
  };
  return { fetchImpl, calls };
}

const variant = {
  id: 4011,
  name: "Tee Black M",
  size: "M",
  color: "Black",
  color_code: "#141414",
  placement_dimensions: [{ placement: "front", width: 12, height: 16 }],
};

describe("printful client", () => {
  it("lists only the studio's own pieces, one v2 product each, in order", async () => {
    const { fetchImpl, calls } = mockFetch((call) => {
      const id = Number(call.url.match(/catalog-products\/(\d+)/)?.[1]);
      return {
        json: {
          data: { id, name: `Product ${id}`, type: "T-Shirt", image: " https://cdn.example/tee.jpg ", is_discontinued: false, sizes: ["M"], colors: [{ name: "Black", value: "#111" }], techniques: [{ key: "dtg", display_name: "DTG", is_default: true }], placements: [{ placement: "front", technique: "dtg" }] },
        },
      };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 });
    const page = await provider.listProducts({ limit: 24, offset: 0 });
    assert.deepEqual(
      calls.map((call) => call.url.replace(/^.*catalog-products\//, "")),
      [...studioCatalog()],
    );
    assert.deepEqual(page.products.map((item) => item.id), [...studioCatalog()]);
    assert.equal(page.products[0]?.imageUrl, "https://cdn.example/tee.jpg");
    assert.equal(page.total, studioCatalog().length);
    const second = await provider.listProducts({ limit: 2, offset: 1 });
    assert.deepEqual(second.products.map((item) => item.id), studioCatalog().slice(1, 3));
  });

  it("offers a house piece only its DTG spots, with Printful's surcharge marked up", async () => {
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) {
        return { json: { data: [{ ...variant, id: 15115 }, { ...variant, id: 999999 }] } };
      }
      if (call.url.includes("/prices")) return { json: { data: null } };
      return {
        json: {
          data: {
            id: 586,
            name: "Garment-Dyed Heavyweight T-Shirt",
            type: "T-Shirt",
            techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
            placements: [
              { placement: "front", technique: "dtg" },
              { placement: "embroidery_chest_left", technique: "embroidery" },
              { placement: "front_dtf", technique: "dtfilm" },
            ],
          },
        },
      };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 });
    const tee = await provider.getProduct("586");
    assert.deepEqual(
      tee.placements.map((item) => item.placement),
      ["front", "back", "sleeve_left", "sleeve_right"],
    );
    assert.equal(tee.placements[0]?.extraRetailCents, undefined);
    assert.equal(tee.placements[1]?.extraRetailCents, applyMarkup(675, 2));
    // Only the colours the studio shows: a variant outside them is dropped.
    assert.deepEqual(tee.variants.map((item) => item.id), ["15115"]);
  });

  it("prices a house piece at Printful's list price, the higher of no region and North America, and a printed spot never under Printful's", async () => {
    const { fetchImpl, calls } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) return { json: { data: [{ ...variant, id: 15115 }, { ...variant, id: 15116 }] } };
      if (call.url.includes("/availability")) return { json: { data: [] } };
      if (call.url.includes("/prices")) {
        const america = new URL(call.url).searchParams.get("selling_region_name") === "north_america";
        return {
          json: {
            data: {
              currency: "USD",
              product: {
                placements: [
                  { id: "front", technique_key: "dtg", price: america ? "5.75" : "6.75", discounted_price: "5.50" },
                  { id: "back", technique_key: "dtg", price: america ? "5.75" : "7.10", discounted_price: "5.50" },
                ],
              },
              variants: [
                { id: 15115, techniques: [{ technique_key: "dtg", price: america ? "19.75" : "17.25", discounted_price: "14.75" }] },
                { id: 15116, techniques: [{ technique_key: "dtg", price: "17.25", discounted_price: "14.75" }] },
              ],
            },
          },
        };
      }
      return { json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }], placements: [{ placement: "front", technique: "dtg" }] } } };
    });
    const tee = await createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 }).getProduct("586");
    assert.deepEqual(tee.variants.map((item) => [item.id, item.wholesaleCents]), [["15115", 1975], ["15116", 1725]]);
    const extra = (key: string) => tee.placements.find((item) => item.placement === key)?.extraWholesaleCents;
    // The front comes with the variant price; Printful's live back is over ours; the sleeve keeps ours.
    assert.deepEqual([extra("front"), extra("back"), extra("sleeve_left")], [undefined, 710, 275]);
    assert.equal(tee.placements.find((item) => item.placement === "back")?.extraRetailCents, applyMarkup(710, 2));
    assert.deepEqual(
      calls.filter((call) => call.url.includes("/prices")).map((call) => new URL(call.url).search),
      ["?currency=USD&limit=100&offset=0", "?currency=USD&selling_region_name=north_america&limit=100&offset=0"],
    );
  });

  describe("a house top whose prices come back broken in one region", () => {
    // The hoodie's black M, with a stitched left chest Printful lists live.
    function hoodie(northAmerica: () => { status?: number; json: unknown; headers?: Record<string, string> }) {
      const { fetchImpl, calls } = mockFetch((call) => {
        if (call.url.includes("/catalog-variants")) {
          return {
            json: {
              data: [{ ...variant, id: 10780, placement_dimensions: [{ placement: "front", width: 12, height: 12 }, { placement: "embroidery_chest_left", width: 4, height: 4 }] }],
            },
          };
        }
        if (call.url.includes("/availability")) return { json: { data: [] } };
        if (call.url.includes("/prices")) {
          if (new URL(call.url).searchParams.get("selling_region_name") === "north_america") return northAmerica();
          return {
            json: {
              data: {
                product: { placements: [{ id: "embroidery_chest_left", technique_key: "embroidery", price: "3.50" }] },
                variants: [{ id: 10780, techniques: [{ technique_key: "dtg", price: "29.25" }, { technique_key: "embroidery", price: "30.00" }] }],
              },
            },
          };
        }
        return {
          json: {
            data: {
              id: 380,
              name: "Hoodie",
              techniques: [{ key: "dtg", is_default: true }, { key: "embroidery" }],
              placements: [
                { placement: "front", technique: "dtg" },
                { placement: "embroidery_chest_left", technique: "embroidery", layers: [{ type: "file" }] },
              ],
            },
          },
        };
      });
      return { provider: createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2, mockupPoll: { attempts: 1, delayMs: 0 } }), calls };
    }

    it("leaves the piece unpriced, with no stitched spot, when North America fails or answers with nothing", async () => {
      for (const reply of [
        () => ({ status: 500, json: { error: { message: "down" } } }),
        () => ({ json: {} }),
        () => ({ json: { data: { variants: [] } } }),
      ]) {
        const product = await hoodie(reply).provider.getProduct("380");
        assert.deepEqual(product.variants.map((item) => [item.id, item.wholesaleCents]), [["10780", null]]);
        assert.equal(product.placements.some((item) => item.technique === "embroidery"), false);
      }
    });

    it("prices it once both regions answer, after waiting out a 429 or two, and gives up after that", async () => {
      let refused = 0;
      const busy = (times: number) => () => {
        if (refused < times) {
          refused += 1;
          return { status: 429, json: { error: { message: "slow down" } }, headers: { "retry-after": "0.01" } };
        }
        return {
          json: {
            data: {
              product: { placements: [{ id: "embroidery_chest_left", technique_key: "embroidery", price: "2.95" }] },
              variants: [{ id: 10780, techniques: [{ technique_key: "dtg", price: "30.50" }, { technique_key: "embroidery", price: "30.25" }] }],
            },
          },
        };
      };
      const { provider, calls } = hoodie(busy(2));
      const product = await provider.getProduct("380");
      assert.deepEqual(product.variants.map((item) => item.wholesaleCents), [3050]);
      assert.equal(calls.filter((call) => call.url.includes("north_america")).length, 3);
      refused = 0;
      const gaveUp = await hoodie(busy(3)).provider.getProduct("380");
      assert.deepEqual(gaveUp.variants.map((item) => item.wholesaleCents), [null]);
    });
  });

  it("reads every page of a house piece's variants and prices, so no colour drops out", async () => {
    // Printful pages its lists 100 at a time; the tee has 350 variants and 413 price rows.
    const tee = HOUSE_BLANKS.find((blank) => blank.printfulId === 586)!;
    const ids = houseVariantIds(tee).map(Number);
    const all = Array.from({ length: 250 }, (_, i) => (i < ids.length ? ids[i]! : 900000 + i));
    const { fetchImpl, calls } = mockFetch((call) => {
      const offset = Number(new URL(call.url).searchParams.get("offset") ?? 0);
      if (call.url.includes("/catalog-variants")) {
        // The shop's own variants sit on the last page, past where one page stops.
        const reversed = [...all].reverse();
        return {
          json: {
            data: reversed.slice(offset, offset + 100).map((id) => ({ ...variant, id })),
            paging: { total: all.length, offset, limit: 100 },
          },
        };
      }
      if (call.url.includes("/prices")) {
        const reversed = [...all].reverse();
        return {
          json: {
            data: {
              currency: "USD",
              variants: reversed
                .slice(offset, offset + 100)
                .map((id) => ({ id, techniques: [{ technique_key: "dtg", price: "10.00" }] })),
            },
            paging: { total: all.length, offset, limit: 100 },
          },
        };
      }
      return { json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } } };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 });
    const product = await provider.getProduct("586");
    assert.equal(product.variants.length, ids.length);
    assert.ok(product.variants.every((item) => item.wholesaleCents === 1000));
    assert.equal(calls.filter((call) => call.url.includes("/catalog-variants")).length, 3);
    // Three pages with no region, three for North America.
    assert.equal(calls.filter((call) => call.url.includes("/prices")).length, 6);
  });

  it("serves a house piece from the synced catalog, and shows a size the sync left out as sold out", async () => {
    const tee = HOUSE_BLANKS.find((blank) => blank.printfulId === 586)!;
    const [first, second, ...rest] = houseVariantIds(tee);
    const { fetchImpl, calls } = mockFetch(() => ({
      json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } },
    }));
    const synced = [first!, ...rest].map((id) => ({
      id,
      size: "M",
      color: "Black",
      hex: "#111111",
      cents: 1234,
      areas: [{ placement: "front", widthIn: 12, heightIn: 16 }],
    }));
    const provider = createPrintfulProvider({
      apiKey: "pk_test",
      fetchImpl,
      markup: 2,
      pieces: {
        async piece(id) {
          assert.equal(id, "586");
          return {
            v: DETAIL_VERSION,
            summary: {
              id: "586",
              name: "Tee",
              type: "T-SHIRT",
              group: "tees",
              description: "",
              colors: [],
              sizes: [],
              // Printful's synced back is over ours; its sleeve under.
              spots: [
                { placement: "back", title: "Back", extraCents: 800 },
                { placement: "sleeve_left", title: "Left sleeve", extraCents: 100 },
              ],
              fromCents: 1234,
            },
            variants: synced,
          };
        },
        async productForVariant() {
          return null;
        },
      },
    });
    const product = await provider.getProduct("586");
    assert.equal(product.variants.length, houseVariantIds(tee).length);
    const missing = product.variants.find((item) => item.id === second);
    assert.equal(missing?.inStock, false);
    const found = product.variants.find((item) => item.id === first);
    assert.equal(found?.inStock, true);
    assert.equal(found?.wholesaleCents, 1234);
    const extra = (key: string) => product.placements.find((item) => item.placement === key)?.extraWholesaleCents;
    assert.deepEqual([extra("front"), extra("back"), extra("sleeve_left")], [undefined, 800, 275]);
    // Only the product itself is read from Printful: sizes, prices and stock come from the copy.
    assert.equal(calls.length, 1);
  });

  it("reads a house piece live when its synced copy was read under older rules", async () => {
    const { fetchImpl, calls } = mockFetch((call) =>
      call.url.includes("/catalog-variants") || call.url.includes("/availability")
        ? { json: { data: [] } }
        : call.url.includes("/prices")
          ? { json: { data: { variants: [] } } }
          : { json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } } },
    );
    const row = { id: "15115", size: "M", color: "Black", hex: "#111111", cents: 1234, areas: [{ placement: "front", widthIn: 12, heightIn: 16 }] };
    const summary = { id: "586", name: "Tee", type: "T-SHIRT", group: "tees" as const, description: "", colors: [], sizes: [], spots: [] };
    for (const v of [undefined, DETAIL_VERSION - 1]) {
      calls.length = 0;
      const provider = createPrintfulProvider({
        apiKey: "pk_test",
        fetchImpl,
        pieces: { piece: async () => ({ summary, variants: [row], ...(v == null ? {} : { v }) }), productForVariant: async () => null },
      });
      const product = await provider.getProduct("586");
      assert.ok(calls.some((call) => call.url.includes("/catalog-variants")), String(v));
      assert.equal(product.variants.some((item) => item.wholesaleCents === 1234), false);
    }
  });

  describe("a house piece's colours in live mode", () => {
    const tee = HOUSE_BLANKS.find((blank) => blank.printfulId === 586)!;
    const areas = [{ placement: "front", widthIn: 12, heightIn: 16 }];
    type Row = { id: string; size: string; color: string; hex: string; cents: number; areas: typeof areas };

    /** Synced rows for the hand-listed colours, as Printful names them. */
    function handRows(skip: readonly string[] = []): Row[] {
      return tee.colors.flatMap((color) =>
        Object.entries(color.variants)
          .filter(([, known]) => !skip.includes(String(known.id)))
          .map(([size, known]) => ({ id: String(known.id), size, color: color.name, hex: color.hex, cents: known.cents + 7, areas })),
      );
    }

    /** Printful lists sizes high to low here on purpose: the studio must still read them low to high. */
    function newColour(index: number, sizes = ["4XL", "3XL", "2XL", "XL", "L", "M", "S"]): Row[] {
      return sizes.map((size, i) => ({
        id: String(900_000 + index * 10 + i),
        size,
        color: `Colour ${index}`,
        hex: `#${(0x100000 + index * 4099).toString(16).slice(-6)}`,
        cents: 1500 + index,
        areas,
      }));
    }

    function providerWith(rows: Row[]) {
      const { fetchImpl } = mockFetch(() => ({
        json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } },
      }));
      return createPrintfulProvider({
        apiKey: "pk_test",
        fetchImpl,
        markup: 2,
        pieces: {
          async piece() {
            return {
              v: DETAIL_VERSION,
              summary: { id: "586", name: "Tee", type: "T-SHIRT", group: "tees", description: "", colors: [], sizes: [], spots: [] },
              variants: rows,
            };
          },
          async productForVariant() {
            return null;
          },
        },
      });
    }

    it("offers every colour the synced rows hold, with the rows' ids and prices", async () => {
      const extra = Array.from({ length: 43 }, (_, index) => newColour(index + 1)).flat();
      const rows = [...handRows(), ...extra];
      const product = await providerWith(rows).getProduct("586");
      assert.equal(new Set(product.variants.map((item) => item.colorCode)).size, 50);
      assert.equal(product.variants.length, rows.length);
      for (const row of rows) {
        const offered = product.variants.find((item) => item.id === row.id);
        assert.ok(offered, `row ${row.id} is not offered`);
        assert.equal(offered.wholesaleCents, row.cents);
        assert.equal(offered.retailCents, applyMarkup(row.cents, 2));
        assert.equal(offered.colorHex, row.hex);
        assert.equal(offered.inStock, true);
      }
      // The hand-listed colours come first, and each colour's sizes read low to high.
      assert.equal(product.variants[0]?.color, tee.colors[0]!.name);
      const colour1 = product.variants.filter((item) => item.color === "Colour 1").map((item) => item.size);
      assert.deepEqual(colour1, ["S", "M", "L", "XL", "2XL", "3XL", "4XL"]);
    });

    it("adds a size the hand list lacks to its colour, but never a second copy of a listed size", async () => {
      const black = tee.colors[0]!;
      const product = await providerWith([
        ...handRows(),
        { id: "800001", size: "XS", color: black.name, hex: black.hex, cents: 1500, areas },
        { id: "800002", size: "M", color: black.name, hex: black.hex, cents: 1500, areas },
      ]).getProduct("586");
      const sizes = product.variants.filter((item) => item.color === black.name).map((item) => item.size);
      assert.deepEqual(sizes, ["XS", ...tee.sizes]);
      assert.equal(product.variants.some((item) => item.id === "800002"), false);
    });

    it("never lists one size twice under two names", async () => {
      const black = tee.colors[0]!;
      const product = await providerWith([
        ...handRows(),
        { id: "800003", size: "XXL", color: black.name, hex: black.hex, cents: 1500, areas },
      ]).getProduct("586");
      const sizes = product.variants.filter((item) => item.color === black.name).map((item) => item.size);
      assert.deepEqual(sizes, tee.sizes);
    });

    it("still offers every colour when the synced copy can't be read, from Printful's own pages", async () => {
      const hand = houseVariantIds(tee);
      const extra = [
        { id: 900_001, size: "XL", color: "Bay", color_code: "#b6c3a4" },
        { id: 900_002, size: "S", color: "Bay", color_code: "#b6c3a4" },
        // Unpriced, out of stock, nameless and hexless: none can be sold, so none is offered.
        { id: 900_003, size: "M", color: "Bay", color_code: "#b6c3a4" },
        { id: 900_004, size: "L", color: "Bay", color_code: "#b6c3a4", in_stock: false },
        { id: 900_005, size: "M", color: "Moss" },
        { id: 900_006, size: "M", color_code: "#123456" },
      ];
      const rows = [
        ...hand.map((id) => ({ ...variant, id: Number(id), color: "Black", color_code: "#1b1b1c" })),
        ...extra.map((row) => ({ name: "Tee", placement_dimensions: variant.placement_dimensions, ...row })),
      ];
      const priced = [...hand, "900001", "900002", "900004", "900005", "900006", "900007"];
      // 900007 is priced and named but Printful can't print it in the USA, so it isn't offered.
      rows.push({ name: "Tee", placement_dimensions: variant.placement_dimensions, id: 900_007, size: "M", color: "Bay", color_code: "#b6c3a4" });
      const printable = ["900001", "900002", "900003", "900004", "900005", "900006"];
      const availability = [
        ...printable.map((id) => ({
          catalog_variant_id: Number(id),
          techniques: [{ technique: "dtg", selling_regions: [{ name: "usa", availability: "in stock" }] }],
        })),
        { catalog_variant_id: 900_007, techniques: [{ technique: "dtg", selling_regions: [{ name: "usa", availability: "out of stock" }] }] },
      ];
      const { fetchImpl } = mockFetch((call) => {
        if (call.url.includes("/catalog-variants")) return { json: { data: rows, paging: { total: rows.length } } };
        if (call.url.includes("/availability")) return { json: { data: availability, paging: { total: availability.length } } };
        if (call.url.includes("/prices")) {
          return {
            json: {
              data: {
                currency: "USD",
                variants: priced.map((id) => ({ id: Number(id), techniques: [{ technique_key: "dtg", price: "15.60" }] })),
              },
            },
          };
        }
        return { json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } } };
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const provider = createPrintfulProvider({
          apiKey: "pk_test",
          fetchImpl,
          pieces: {
            piece: async () => {
              throw new Error("db down");
            },
            productForVariant: async () => null,
          },
        });
        const product = await provider.getProduct("586");
        const ids = product.variants.map((item) => item.id);
        for (const id of hand) assert.ok(ids.includes(id), `hand-listed ${id} went missing`);
        assert.deepEqual(
          product.variants.filter((item) => item.color === "Bay").map((item) => [item.id, item.size, item.wholesaleCents]),
          [
            ["900002", "S", 1560],
            ["900001", "XL", 1560],
          ],
        );
        for (const id of ["900003", "900004", "900005", "900006", "900007"]) assert.equal(ids.includes(id), false, `${id} offered`);
      } finally {
        warn.mockRestore();
      }
    });

    it("offers only the hand-listed colours live when Printful's availability can't be read", async () => {
      const hand = houseVariantIds(tee);
      const rows = [
        ...hand.map((id) => ({ ...variant, id: Number(id), color: "Black", color_code: "#1b1b1c" })),
        { name: "Tee", placement_dimensions: variant.placement_dimensions, id: 900_001, size: "XL", color: "Bay", color_code: "#b6c3a4" },
      ];
      const { fetchImpl } = mockFetch((call) => {
        if (call.url.includes("/catalog-variants")) return { json: { data: rows, paging: { total: rows.length } } };
        if (call.url.includes("/availability")) return { status: 503, json: { error: { message: "down" } } };
        if (call.url.includes("/prices")) {
          return {
            json: {
              data: {
                currency: "USD",
                variants: [...hand, "900001"].map((id) => ({ id: Number(id), techniques: [{ technique_key: "dtg", price: "15.60" }] })),
              },
            },
          };
        }
        return { json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } } };
      });
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const provider = createPrintfulProvider({
          apiKey: "pk_test",
          fetchImpl,
          pieces: {
            piece: async () => {
              throw new Error("db down");
            },
            productForVariant: async () => null,
          },
        });
        const product = await provider.getProduct("586");
        const ids = product.variants.map((item) => item.id);
        for (const id of hand) assert.ok(ids.includes(id), `hand-listed ${id} went missing`);
        assert.equal(ids.includes("900001"), false);
      } finally {
        warn.mockRestore();
      }
    });

    it("offers only the sizes a new colour has in the rows", async () => {
      const product = await providerWith([...handRows(), ...newColour(1, ["L", "S"])]).getProduct("586");
      const sizes = product.variants.filter((item) => item.color === "Colour 1").map((item) => item.size);
      assert.deepEqual(sizes, ["S", "L"]);
    });

    it("gives the same answer as before when the rows hold only today's colours", async () => {
      const rows = handRows();
      const product = await providerWith(rows).getProduct("586");
      const byId = new Map(rows.map((row) => [row.id, row]));
      assert.deepEqual(
        product.variants.map((item) => item.id),
        houseVariantIds(tee),
      );
      for (const item of product.variants) {
        const row = byId.get(item.id)!;
        assert.deepEqual(
          [item.size, item.color, item.colorHex, item.wholesaleCents, item.inStock],
          [row.size, row.color, row.hex, row.cents, true],
        );
      }
    });

    it("shows a hand-listed size the rows leave out as sold out, next to the new colours", async () => {
      const gone = String(tee.colors[1]!.variants["2XL"]!.id);
      const product = await providerWith([...handRows([gone]), ...newColour(1)]).getProduct("586");
      const missing = product.variants.find((item) => item.id === gone);
      assert.equal(missing?.inStock, false);
      assert.equal(missing?.size, "2XL");
      assert.equal(missing?.color, tee.colors[1]!.name);
    });

    it("leaves out a new colour the rows give no name or hex for", async () => {
      // What readVariants stores when Printful leaves out the colour name or code.
      const nameless = newColour(1).map((row) => ({ ...row, color: "Default" }));
      const hexless = newColour(2).map((row) => ({ ...row, hex: "" }));
      const product = await providerWith([...handRows(), ...nameless, ...hexless]).getProduct("586");
      assert.equal(product.variants.length, houseVariantIds(tee).length);
    });
  });

  it("reads only the first page for a product the shop does not sell, since anyone can ask for one", async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({ ...variant, id: 9000 + i }));
    const { fetchImpl, calls } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) return { json: { data: page, paging: { total: 400 } } };
      if (call.url.includes("/prices")) return { json: { data: { currency: "USD", variants: [] } } };
      return { json: { data: { id: 999, name: "Other", techniques: [{ key: "dtg", is_default: true }] } } };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    const product = await provider.getProduct("999");
    assert.equal(product.variants.length, 100);
    assert.equal(calls.filter((call) => call.url.includes("/catalog-variants")).length, 1);
  });

  it("reads a house piece live when the synced catalog fails or stalls, and says so", async () => {
    const tee = HOUSE_BLANKS.find((blank) => blank.printfulId === 586)!;
    const ids = houseVariantIds(tee);
    const fetchFor = () =>
      mockFetch((call) => {
        if (call.url.includes("/catalog-variants")) {
          return { json: { data: ids.map((id) => ({ ...variant, id: Number(id) })) } };
        }
        if (call.url.includes("/prices")) return { json: { data: { currency: "USD", variants: [] } } };
        return { json: { data: { id: 586, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } } };
      }).fetchImpl;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const broken = createPrintfulProvider({
        apiKey: "pk_test",
        fetchImpl: fetchFor(),
        pieces: {
          piece: async () => {
            throw new Error("db down");
          },
          productForVariant: async () => null,
        },
      });
      assert.equal((await broken.getProduct("586")).variants.length, ids.length);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("failed"), expect.any(Error));

      vi.useFakeTimers();
      const stuck = createPrintfulProvider({
        apiKey: "pk_test",
        fetchImpl: fetchFor(),
        pieces: { piece: () => new Promise(() => {}), productForVariant: async () => null },
      });
      const pending = stuck.getProduct("586");
      await vi.advanceTimersByTimeAsync(4100);
      assert.equal((await pending).variants.length, ids.length);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("over 4s"));
    } finally {
      vi.useRealTimers();
      warn.mockRestore();
    }
  });

  it("loads variants and wholesale prices", async () => {
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) return { json: { data: [variant] } };
      if (call.url.includes("/prices")) {
        return {
          json: {
            data: {
              currency: "USD",
              variants: [{ id: 4011, techniques: [{ technique_key: "dtg", discounted_price: "13.95" }] }],
            },
          },
        };
      }
      return {
        json: {
          data: {
            id: 71,
            name: "Softstyle Tee",
            type: "T-Shirt",
            techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
            placements: [{ placement: "front", technique: "dtg", title: "Front" }],
          },
        },
      };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 });
    const product = await provider.getProduct("71");
    assert.equal(product.variants[0]?.wholesaleCents, 1395);
    assert.equal(product.variants[0]?.retailCents, 2800);
    assert.equal(product.variants[0]?.printAreas[0]?.widthIn, 12);
  });

  it("creates a draft order and does not confirm it", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 55, external_id: "ord-1", status: "draft" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    const order = await provider.createDraftOrder({
      externalId: "ord-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [
        {
          externalId: "item-1",
          variantId: "4011",
          quantity: 1,
          retailCents: 3200,
          name: "Night Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "https://shop.example/api/print-files/abc",
          printArea: { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 },
        },
      ],
    });
    assert.equal(order.id, "55");
    assert.equal(order.confirmed, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url.endsWith("/v2/orders"), true);
    assert.equal(JSON.stringify(calls).includes("confirmation"), false);
    const body = calls[0]?.body as { order_items: { retail_price: string }[] };
    assert.equal(body.order_items[0]?.retail_price, "32.00");
  });

  it("sends an all-over line as one file per placement, each filling its placement", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 56, status: "draft" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    await provider.createDraftOrder({
      externalId: "ord-2",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [
        {
          externalId: "item-2",
          variantId: "10871",
          quantity: 1,
          retailCents: 9000,
          name: "Lilac hoodie",
          placement: "front",
          technique: "cut-sew",
          fileUrl: "https://shop.example/api/print-files/r.front",
          files: [
            { placement: "front", url: "https://shop.example/api/print-files/r.front" },
            { placement: "hood", url: "https://shop.example/api/print-files/r.hood" },
          ],
        },
      ],
    });
    const body = calls[0]?.body as {
      order_items: {
        catalog_variant_id: number;
        placements: { placement: string; technique: string; layers: { url: string; position?: unknown }[] }[];
      }[];
    };
    const item = body.order_items[0]!;
    assert.equal(item.catalog_variant_id, 10871);
    assert.deepEqual(
      item.placements.map((entry) => [entry.placement, entry.technique, entry.layers[0]?.url]),
      [
        ["front", "cut-sew", "https://shop.example/api/print-files/r.front"],
        ["hood", "cut-sew", "https://shop.example/api/print-files/r.hood"],
      ],
    );
    assert.equal(item.placements[0]?.layers[0]?.position, undefined);
  });

  it("confirms on its own endpoint", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 55, status: "pending" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    const order = await provider.confirmOrder("55");
    assert.equal(order.confirmed, true);
    assert.equal(calls[0]?.url.endsWith("/v2/orders/55/confirmation"), true);
    assert.equal(calls[0]?.method, "POST");
  });

  it("maps shipping rates", async () => {
    const { fetchImpl } = mockFetch(() => ({
      json: { data: [{ shipping: "STANDARD", shipping_method_name: "Flat Rate", rate: "8.95", currency: "USD", min_delivery_days: 3, max_delivery_days: 5 }] },
    }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    const rates = await provider.shippingRates({
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [{ variantId: "4011", quantity: 1, retailCents: 3200 }],
    });
    assert.equal(rates[0]?.rateCents, 895);
    assert.equal(rates[0]?.id, "STANDARD");
  });

  it("uploads a print file and syncs a v1 store product", async () => {
    const { fetchImpl, calls } = mockFetch((call) => {
      if (call.url.endsWith("/v2/files")) return { json: { data: { id: 9, url: "https://files.example/a.png", status: "ok" } } };
      return { json: { result: { id: 77, sync_product: { id: 77 } } } };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", storeId: "42", fetchImpl });
    const file = await provider.uploadFile({ url: "https://shop.example/print.png", filename: "print.png" });
    assert.equal(file.id, "9");
    const synced = await provider.syncProduct({
      externalId: "design-1",
      name: "Night Tee",
      variants: [{ catalogVariantId: "4011", retailPrice: "32.00", files: [{ placement: "front", url: file.url }] }],
    });
    assert.equal(synced.id, "77");
    assert.equal(calls[1]?.url.endsWith("/store/products"), true);
    assert.equal(calls[1]?.method, "POST");
  });

  it("surfaces API errors", async () => {
    const { fetchImpl } = mockFetch(() => ({ status: 401, json: { error: { message: "bad token" } } }));
    const provider = createPrintfulProvider({ apiKey: "nope", fetchImpl });
    await assert.rejects(() => provider.listProducts(), (error: unknown) => error instanceof PodError && error.status === 401);
  });

  it("polls a pending mockup task", async () => {
    let polls = 0;
    const { fetchImpl } = mockFetch((call) => {
      if (call.method === "POST") return { json: { data: [{ id: 8, status: "pending", catalog_variant_mockups: [] }] } };
      polls += 1;
      return {
        json: {
          data: [{ id: 8, status: "completed", catalog_variant_mockups: [{ mockups: [{ mockup_url: "https://cdn.example/mock.jpg" }] }] }],
        },
      };
    });
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl, mockupPoll: { attempts: 2, delayMs: 0 } });
    const mockup = await provider.createMockup({
      productId: "71",
      variantId: "4011",
      placement: "front",
      technique: "dtg",
      fileUrl: "https://shop.example/print.png",
      colorHex: "#111111",
      productType: "T-Shirt",
      layers: [],
    });
    assert.equal(polls, 1);
    assert.equal(mockup.mockupUrl, "https://cdn.example/mock.jpg");
  });
});

describe("printful webhook signature", () => {
  it("accepts a hex secret the way Printful documents it", () => {
    const secretHex = Buffer.from("street-royalty-key", "utf8").toString("hex");
    const body = JSON.stringify({ type: "order_updated" });
    const signature = signPrintfulBody(body, secretHex);
    assert.equal(verifyPrintfulSignature(body, signature, secretHex), true);
    assert.equal(verifyPrintfulSignature(body, signature, "wrong-secret"), false);
    assert.equal(verifyPrintfulSignature(`${body} `, signature, secretHex), false);
    assert.equal(verifyPrintfulSignature(body, null, secretHex), false);
    const undecoded = createHmac("sha256", Buffer.from(secretHex, "utf8")).update(body, "utf8").digest("hex");
    assert.equal(verifyPrintfulSignature(body, undecoded, secretHex), false);
  });

  it("accepts a raw utf-8 test secret", () => {
    const body = "{\"type\":\"shipment_sent\"}";
    const signature = signPrintfulBody(body, "sandbox-secret");
    assert.equal(verifyPrintfulSignature(body, signature.toUpperCase(), "sandbox-secret"), true);
  });
});

describe("sandbox provider", () => {
  it("quotes, drafts, and confirms without shipping twice", async () => {
    const orders = new Map();
    const provider = createSandboxProvider(orders, 2);
    const product = await provider.getProduct("tee-heavy");
    const variant = product.variants[0];
    assert.ok(variant);
    assert.equal(variant.retailCents, Math.ceil(((variant.wholesaleCents ?? 0) * 2) / 100) * 100);
    const mockup = await provider.createMockup({
      productId: product.id,
      variantId: variant.id,
      placement: "front",
      technique: "dtg",
      colorHex: variant.colorHex,
      productType: product.type,
      layers: [{ id: "t", type: "text", text: "ROYALTY <3", font: "Archivo Black", color: "#d6ff3c", x: 0.5, y: 0.4, scale: 1, rotation: -6 }],
    });
    assert.equal(mockup.status, "completed");
    assert.match(mockup.mockupUrl ?? "", /^data:image\/svg\+xml/);
    const rates = await provider.shippingRates({
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [{ variantId: variant.id, quantity: 2, retailCents: variant.retailCents ?? 0 }],
    });
    assert.equal(rates[0]?.id, "STANDARD");
    const draft = await provider.createDraftOrder({
      externalId: "local-1",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [
        {
          externalId: "line-1",
          variantId: variant.id,
          quantity: 1,
          retailCents: variant.retailCents ?? 0,
          name: "Night Tee",
          placement: "front",
          technique: "dtg",
          fileUrl: "http://127.0.0.1/api/print-files/x",
        },
      ],
    });
    assert.equal(draft.confirmed, false);
    const confirmed = await provider.confirmOrder(draft.id);
    assert.equal(confirmed.confirmed, true);
    await assert.rejects(() => provider.confirmOrder(draft.id), /already confirmed/);
  });

  it("escapes text in the mockup svg", () => {
    const url = buildMockupSvg({
      shape: "tee",
      colorHex: "#141414",
      placement: "front",
      layers: [{ id: "t", type: "text", text: `<script>alert("x")</script>`, font: "Outfit", color: "#fff", x: 0.5, y: 0.5, scale: 1, rotation: 0 }],
    });
    const svg = decodeURIComponent(url.split(",")[1] ?? "");
    assert.equal(svg.includes("<script>"), false);
    assert.equal(svg.includes("&lt;script&gt;"), true);
  });
});

describe("printful photo sets", () => {
  it("sends every spot in one task and reads back each photo, asking again while pending", async () => {
    let polls = 0;
    const { fetchImpl, calls } = mockFetch((call) => {
      if (call.method === "POST") return { json: { data: [{ id: 55, status: "pending" }] } };
      polls += 1;
      return {
        json: {
          data: [
            {
              id: 55,
              status: "completed",
              catalog_variant_mockups: [
                {
                  mockups: [
                    { placement: "front", mockup_url: "https://cdn/front.jpg" },
                    { placement: "back", mockup_url: "https://cdn/back.jpg" },
                    { placement: "back" },
                  ],
                },
              ],
            },
          ],
        },
      };
    });
    const provider = createPrintfulProvider({ apiKey: "k", fetchImpl, mockupPoll: { attempts: 3, delayMs: 0 } });
    const set = await provider.createPhotoSet({
      productId: "586",
      variantId: "4011",
      technique: "dtg",
      spots: [
        { placement: "front", url: "https://shop/f.png", area: { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 } },
        { placement: "back", url: "https://shop/b.png" },
      ],
    });
    assert.equal(polls, 1);
    assert.equal(set.status, "completed");
    assert.deepEqual(set.photos.map((photo) => photo.placement), ["front", "back"]);
    const body = calls[0]?.body as { products: { catalog_variant_ids: number[]; placements: { layers: { position?: unknown }[] }[] }[] };
    assert.deepEqual(body.products[0]?.catalog_variant_ids, [4011]);
    assert.equal(body.products[0]?.placements.length, 2);
    assert.ok(body.products[0]?.placements[0]?.layers[0]?.position);
    assert.equal(body.products[0]?.placements[1]?.layers[0]?.position, undefined);
  });

  it("sends each spot's own technique when it has one, else the set's", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: [{ id: 56, status: "completed" }] } }));
    const provider = createPrintfulProvider({ apiKey: "k", fetchImpl, mockupPoll: { attempts: 0, delayMs: 0 } });
    await provider.createPhotoSet({
      productId: "380",
      variantId: "10779",
      technique: "dtg",
      spots: [
        { placement: "front", url: "https://shop/f.png" },
        { placement: "embroidery_wrist_left", url: "https://shop/w.png", technique: "embroidery" },
      ],
    });
    const body = calls[0]?.body as { products: { placements: { placement: string; technique: string }[] }[] };
    assert.deepEqual(body.products[0]?.placements.map((item) => [item.placement, item.technique]), [
      ["front", "dtg"],
      ["embroidery_wrist_left", "embroidery"],
    ]);
  });

  it("reports a failed task with Printful's reason and refuses an empty piece", async () => {
    const { fetchImpl } = mockFetch(() => ({
      json: { data: { id: 9, status: "failed", failure_reasons: [{ detail: "Bad file" }] } },
    }));
    const provider = createPrintfulProvider({ apiKey: "k", fetchImpl, mockupPoll: { attempts: 0, delayMs: 0 } });
    const set = await provider.getPhotoSet("9");
    assert.equal(set.status, "failed");
    assert.equal(set.error, "Bad file");
    await assert.rejects(
      provider.createPhotoSet({ productId: "586", variantId: "1", technique: "dtg", spots: [] }),
      /Put art/,
    );
  });
});

describe("the neck labels in live mode", () => {
  const hoodie = HOUSE_BLANKS.find((blank) => blank.printfulId === 380)!;
  const handIds = houseVariantIds(hoodie).map(Number);
  const file = [{ type: "file" }];
  const nativeOption = [{ name: "inside_label_type", techniques: [], type: "string", values: ["native", "custom"] }];

  /** Printful's 380 as its catalog listed it on 2026-12-12, cut to what matters here. */
  function placements(change: (list: Record<string, unknown>[]) => Record<string, unknown>[] = (list) => list) {
    return change([
      { placement: "front", technique: "dtg", layers: file, conflicting_placements: ["front_dtf"] },
      { placement: "back", technique: "dtg", layers: file, conflicting_placements: ["label_outside", "label_outside_dtf", "back_dtf"] },
      // Printful's own list for the outside label leaves `back` out here on purpose: the
      // studio makes the pairs symmetric.
      { placement: "label_outside", technique: "dtg", layers: file, conflicting_placements: ["back_dtf", "label_inside", "label_inside_dtf"] },
      { placement: "label_inside", technique: "dtg", layers: file, placement_options: nativeOption, conflicting_placements: ["label_outside", "label_inside_dtf"] },
      { placement: "sleeve_left", technique: "dtg", layers: file, conflicting_placements: ["embroidery_wrist_left"] },
      { placement: "sleeve_right", technique: "dtg", layers: file, conflicting_placements: ["embroidery_wrist_right"] },
      { placement: "label_inside_dtf", technique: "dtfilm", layers: file, placement_options: nativeOption },
      { placement: "embroidery_chest_left", technique: "embroidery", layers: file },
    ]);
  }

  const DIMS = [
    { placement: "back", width: 12, height: 16 },
    { placement: "front", width: 12, height: 12 },
    { placement: "sleeve_left", width: 3, height: 12 },
    { placement: "sleeve_right", width: 3, height: 12 },
    { placement: "label_inside", width: 2.5, height: 0.94 },
    { placement: "label_inside", width: 2.5, height: 2.5 },
    { placement: "label_outside", width: 3, height: 3 },
    { placement: "label_inside", width: 2.5, height: 2.5 },
  ];

  function live(options: {
    placements?: Record<string, unknown>[];
    dims?: (id: number) => typeof DIMS;
    inStock?: (id: number) => boolean;
  } = {}) {
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) {
        return {
          json: {
            data: handIds.map((id) => ({
              id,
              size: "M",
              color: "Black",
              color_code: "#080808",
              placement_dimensions: options.dims?.(id) ?? DIMS,
              in_stock: options.inStock?.(id) ?? true,
            })),
            paging: { total: handIds.length },
          },
        };
      }
      if (call.url.includes("/prices")) return { json: { data: { currency: "USD", variants: [] } } };
      if (call.url.includes("/availability")) return { json: { data: [], paging: { total: 0 } } };
      return {
        json: {
          data: {
            id: 380,
            name: "Hoodie",
            type: "Hoodie",
            techniques: [{ key: "dtg", is_default: true }],
            placements: options.placements ?? placements(),
          },
        },
      };
    });
    return createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 });
  }

  const conflictsOf = (product: { placements: { placement: string; conflicts?: string[] }[] }) =>
    Object.fromEntries(product.placements.map((item) => [item.placement, item.conflicts ?? []]));

  it("offers both labels on the hoodie when Printful lists them, with Printful's conflicts made symmetric", async () => {
    const product = await live().getProduct("380");
    assert.deepEqual(
      product.placements.map((item) => [item.placement, item.title, item.technique, item.extraWholesaleCents ?? 0]),
      [
        ["front", "Front", "dtg", 0],
        ["back", "Back", "dtg", 675],
        ["sleeve_left", "Left sleeve", "dtg", 675],
        ["sleeve_right", "Right sleeve", "dtg", 675],
        ["label_inside", "Inside label", "dtg", 150],
        ["label_outside", "Outside label", "dtg", 275],
      ],
    );
    assert.deepEqual(conflictsOf(product), {
      front: [],
      back: ["label_outside"],
      sleeve_left: [],
      sleeve_right: [],
      label_inside: ["label_outside"],
      label_outside: ["back", "label_inside"],
    });
    // A spot with nothing to clash with carries no list at all.
    assert.equal("conflicts" in product.placements[0]!, false);
  });

  it("keeps the hand list's conflicts when Printful's live listing gives none", async () => {
    const product = await live({
      placements: placements((list) => list.map(({ conflicting_placements: _gone, ...item }) => item)),
    }).getProduct("380");
    assert.deepEqual(conflictsOf(product), {
      front: [],
      back: ["label_outside"],
      sleeve_left: [],
      sleeve_right: [],
      label_inside: ["label_outside"],
      label_outside: ["back", "label_inside"],
    });
  });

  it("leaves out a label Printful's live list doesn't carry, and every conflict with it", async () => {
    const product = await live({
      placements: placements((list) => list.filter((item) => item.placement !== "label_inside")),
    }).getProduct("380");
    assert.equal(product.placements.some((item) => item.placement === "label_inside"), false);
    assert.deepEqual(conflictsOf(product).label_outside, ["back"]);
  });

  it("leaves out a label Printful lists for another technique or without a file layer", async () => {
    const product = await live({
      placements: placements((list) =>
        list.map((item) =>
          item.placement === "label_outside"
            ? { ...item, technique: "dtfilm" }
            : item.placement === "label_inside"
              ? { ...item, layers: [{ type: "text" }] }
              : item,
        ),
      ),
    }).getProduct("380");
    assert.equal(product.placements.some((item) => /label/.test(item.placement)), false);
    assert.equal(product.placements.some((item) => item.conflicts), false);
  });

  it("offers the inside label only when Printful's native label is the default it can fall back on", async () => {
    for (const options of [[], [{ name: "inside_label_type", values: ["custom"] }], [{ name: "other", values: ["native"] }]]) {
      const product = await live({
        placements: placements((list) =>
          list.map((item) => (item.placement === "label_inside" ? { ...item, placement_options: options } : item)),
        ),
      }).getProduct("380");
      assert.equal(product.placements.some((item) => item.placement === "label_inside"), false, JSON.stringify(options));
      assert.equal(product.placements.some((item) => item.placement === "label_outside"), true);
    }
  });

  it("keeps one print area per placement: the smallest of a repeated one, in the place of its first entry", async () => {
    for (const dims of [DIMS, [...DIMS.slice(0, 4), DIMS[5]!, DIMS[4]!, ...DIMS.slice(6)]]) {
      const product = await live({ dims: () => dims }).getProduct("380");
      for (const variant of product.variants) {
        assert.deepEqual(
          variant.printAreas.map((area) => [area.placement, area.widthIn, area.heightIn]),
          [
            ["back", 12, 16],
            ["front", 12, 12],
            ["sleeve_left", 3, 12],
            ["sleeve_right", 3, 12],
            ["label_inside", 2.5, 0.94],
            ["label_outside", 3, 3],
          ],
        );
      }
    }
  });

  it("offers a label only when every in-stock variant has a print area for it", async () => {
    const someLack = new Set(handIds.slice(0, 3));
    const product = await live({
      dims: (id) => (someLack.has(id) ? DIMS.filter((area) => area.placement !== "label_outside") : DIMS),
    }).getProduct("380");
    assert.equal(product.placements.some((item) => item.placement === "label_outside"), false);
    assert.deepEqual(conflictsOf(product).back, []);
    assert.deepEqual(conflictsOf(product).label_inside, []);
    assert.equal(product.placements.some((item) => item.placement === "label_inside"), true);

    // A variant that can't be bought anyway doesn't hold the label back.
    const soldOut = await live({
      dims: (id) => (someLack.has(id) ? DIMS.filter((area) => area.placement !== "label_outside") : DIMS),
      inStock: (id) => !someLack.has(id),
    }).getProduct("380");
    assert.equal(soldOut.placements.some((item) => item.placement === "label_outside"), true);
  });

  it("offers no label on a house piece served from synced rows that carry no label area", async () => {
    const { fetchImpl } = mockFetch(() => ({
      json: { data: { id: 380, name: "Hoodie", techniques: [{ key: "dtg", is_default: true }], placements: placements() } },
    }));
    const rows = handIds.map((id) => ({
      id: String(id),
      size: "M",
      color: "Black",
      hex: "#080808",
      cents: 2784,
      areas: [
        { placement: "front", widthIn: 12, heightIn: 12 },
        { placement: "back", widthIn: 12, heightIn: 16 },
      ],
    }));
    const provider = createPrintfulProvider({
      apiKey: "pk_test",
      fetchImpl,
      pieces: {
        piece: async () => ({
          v: DETAIL_VERSION,
          summary: { id: "380", name: "Hoodie", type: "HOODIE", group: "hoodies", description: "", colors: [], sizes: [], spots: [] },
          variants: rows,
        }),
        productForVariant: async () => null,
      },
    });
    const product = await provider.getProduct("380");
    assert.deepEqual(
      product.placements.map((item) => item.placement),
      ["front", "back", "sleeve_left", "sleeve_right"],
    );
    assert.equal(product.placements.some((item) => item.conflicts), false);
  });

  it("orders a label like any spot: DTG, one file layer sized to its own area, and no label options", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 57, status: "draft" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    await provider.createDraftOrder({
      externalId: "ord-3",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [
        {
          externalId: "item-3",
          variantId: "10781",
          quantity: 1,
          retailCents: 9000,
          name: "Hoodie",
          placement: "back",
          technique: "dtg",
          fileUrl: "https://shop.example/api/print-files/back",
          files: [
            { placement: "back", url: "https://shop.example/api/print-files/back", area: { placement: "back", widthIn: 12, heightIn: 16, dpi: 150 } },
            { placement: "label_inside", url: "https://shop.example/api/print-files/label", area: { placement: "label_inside", widthIn: 2.5, heightIn: 0.94, dpi: 150 } },
          ],
        },
      ],
    });
    const item = (calls[0]?.body as { order_items: Record<string, unknown>[] }).order_items[0]!;
    assert.deepEqual(item.placements, [
      {
        placement: "back",
        technique: "dtg",
        layers: [{ type: "file", url: "https://shop.example/api/print-files/back", position: { width: 12, height: 16, top: 0, left: 0 } }],
      },
      {
        placement: "label_inside",
        technique: "dtg",
        layers: [{ type: "file", url: "https://shop.example/api/print-files/label", position: { width: 2.5, height: 0.94, top: 0, left: 0 } }],
      },
    ]);
    assert.equal(JSON.stringify(calls[0]?.body).includes("placement_options"), false);
    assert.equal(JSON.stringify(calls[0]?.body).includes("inside_label_type"), false);
  });

  it("fits a file saved at an older print size inside today's area, centred, never stretched", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 58, status: "draft" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    const area = (placement: string, widthIn: number, heightIn: number) => ({ placement, widthIn, heightIn, dpi: 150 });
    await provider.createDraftOrder({
      externalId: "ord-4",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [
        {
          externalId: "item-4",
          variantId: "11256",
          quantity: 1,
          retailCents: 9000,
          name: "Crew",
          placement: "front",
          technique: "dtg",
          fileUrl: "https://shop.example/f",
          files: [
            // 12 x 14 inches, saved before the front became 12 x 16.
            { placement: "front", url: "https://shop.example/f", area: area("front", 12, 16), pixels: { width: 1800, height: 2100 } },
            // 3.5 x 12 inches, saved before the sleeve became 3 x 12.
            { placement: "sleeve_left", url: "https://shop.example/s", area: area("sleeve_left", 3, 12), pixels: { width: 525, height: 1800 } },
            // Already 12 x 16: fills the area as before.
            { placement: "back", url: "https://shop.example/b", area: area("back", 12, 16), pixels: { width: 1800, height: 2400 } },
          ],
        },
      ],
    });
    const item = (calls[0]?.body as { order_items: { placements: { layers: { position: unknown }[] }[] }[] }).order_items[0]!;
    assert.deepEqual(
      item.placements.map((entry) => entry.layers[0]?.position),
      [
        { width: 12, height: 14, top: 1, left: 0 },
        { width: 3, height: 10.29, top: 0.86, left: 0 },
        { width: 12, height: 16, top: 0, left: 0 },
      ],
    );
  });

  it("keeps a placement listed once exactly where Printful put it", async () => {
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) return { json: { data: [{ ...variant, placement_dimensions: [{ placement: "back", width: 12, height: 16 }, { placement: "front", width: 10, height: 14 }] }] } };
      if (call.url.includes("/prices")) return { json: { data: { currency: "USD", variants: [] } } };
      return { json: { data: { id: 71, name: "Tee", techniques: [{ key: "dtg", is_default: true }] } } };
    });
    const product = await createPrintfulProvider({ apiKey: "pk_test", fetchImpl }).getProduct("71");
    assert.deepEqual(
      product.variants[0]?.printAreas.map((area) => [area.placement, area.widthIn, area.heightIn]),
      [
        ["back", 12, 16],
        ["front", 10, 14],
      ],
    );
  });
});

describe("stitched spots in live mode", () => {
  const hoodie = HOUSE_BLANKS.find((blank) => blank.printfulId === 380)!;
  const handIds = houseVariantIds(hoodie).map(Number);
  const file = [{ type: "file" }];
  const STITCHED = ["embroidery_chest_left", "embroidery_wrist_left", "embroidery_wrist_right"];

  /** Printful's 380 as its catalog listed it on 2026-12-12, cut to what matters here. */
  function listing(change: (list: Record<string, unknown>[]) => Record<string, unknown>[] = (list) => list) {
    return change([
      { placement: "front", technique: "dtg", layers: file },
      { placement: "back", technique: "dtg", layers: file },
      { placement: "sleeve_left", technique: "dtg", layers: file, conflicting_placements: ["embroidery_wrist_left", "embroidery_wrist_right"] },
      { placement: "sleeve_right", technique: "dtg", layers: file, conflicting_placements: ["embroidery_wrist_left", "embroidery_wrist_right"] },
      { placement: "embroidery_chest_left", technique: "embroidery", layers: file, conflicting_placements: ["embroidery_chest_center"] },
      { placement: "embroidery_wrist_left", technique: "embroidery", layers: file, conflicting_placements: ["sleeve_left", "sleeve_right"] },
      { placement: "embroidery_wrist_right", technique: "embroidery", layers: file, conflicting_placements: ["sleeve_left", "sleeve_right"] },
    ]);
  }

  const DIMS = [
    { placement: "front", width: 12, height: 12 },
    { placement: "back", width: 12, height: 16 },
    { placement: "sleeve_left", width: 3, height: 12 },
    { placement: "sleeve_right", width: 3, height: 12 },
    { placement: "embroidery_chest_left", width: 4, height: 4 },
    { placement: "embroidery_wrist_left", width: 2, height: 3 },
    { placement: "embroidery_wrist_right", width: 2, height: 3 },
  ];

  /** Printful live for 380. Prices in dollars: DTG base, embroidery base (absent = none), spot surcharge. */
  function live(options: {
    placements?: Record<string, unknown>[];
    dims?: (id: number) => typeof DIMS;
    embroidery?: (id: number) => string | undefined;
    dtg?: (id: number) => string | undefined;
    spotPrice?: string;
    mixed?: boolean;
  } = {}) {
    const { fetchImpl, calls } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) {
        return {
          json: {
            data: handIds.map((id) => ({ id, size: "M", color: "Black", color_code: "#080808", placement_dimensions: options.dims?.(id) ?? DIMS })),
            paging: { total: handIds.length },
          },
        };
      }
      if (call.url.includes("/prices")) {
        return {
          json: {
            data: {
              currency: "USD",
              product: {
                placements: [
                  { id: "embroidery_chest_left", technique_key: "embroidery", price: options.spotPrice ?? "3.50", discounted_price: "3.25" },
                  { id: "embroidery_wrist_left", technique_key: "embroidery", price: "3.50", discounted_price: "3.25" },
                ],
              },
              variants: handIds.map((id) => {
                const stitched = options.embroidery ? options.embroidery(id) : "27.75";
                return {
                  id,
                  techniques: [
                    ...(options.dtg && !options.dtg(id) ? [] : [{ technique_key: "dtg", discounted_price: options.dtg?.(id) ?? "26.50" }]),
                    ...(stitched ? [{ technique_key: "embroidery", discounted_price: stitched }] : []),
                  ],
                };
              }),
            },
            paging: { total: handIds.length },
          },
        };
      }
      if (call.url.includes("/availability")) return { json: { data: [], paging: { total: 0 } } };
      return {
        json: {
          data: {
            id: 380,
            name: "Hoodie",
            type: "T-SHIRT",
            techniques: [{ key: "dtg", display_name: "DTG printing", is_default: true }, { key: "embroidery", display_name: "Embroidery" }],
            placements: options.placements ?? listing(),
          },
        },
      };
    });
    return {
      provider: createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2, ...(options.mixed === undefined ? {} : { mixed: options.mixed }) }),
      calls,
    };
  }

  const spotOf = (product: { placements: { placement: string }[] }, key: string) =>
    product.placements.find((item) => item.placement === key) as
      | { placement: string; technique: string; extraWholesaleCents?: number; extraRetailCents?: number; conflicts?: string[] }
      | undefined;

  it("offers the left chest and wrists Printful lists, stitched, clashing with every printed spot both ways", async () => {
    const product = await live().provider.getProduct("380");
    assert.deepEqual(product.placements.map((item) => [item.placement, item.technique]), [
      ["front", "dtg"],
      ["back", "dtg"],
      ["sleeve_left", "dtg"],
      ["sleeve_right", "dtg"],
      ["embroidery_chest_left", "embroidery"],
      ["embroidery_wrist_left", "embroidery"],
      ["embroidery_wrist_right", "embroidery"],
    ]);
    for (const key of STITCHED) assert.deepEqual(spotOf(product, key)?.conflicts, ["front", "back", "sleeve_left", "sleeve_right"], key);
    for (const key of ["front", "back", "sleeve_left", "sleeve_right"]) assert.deepEqual(spotOf(product, key)?.conflicts, STITCHED, key);
    // The studio draws a hoodie, not Printful's T-SHIRT, and lists both techniques, DTG first.
    assert.equal(product.type, "Hoodie");
    assert.deepEqual(product.techniques.map((item) => [item.key, item.isDefault]), [["dtg", true], ["embroidery", false]]);
  });

  it("keeps live mode printed or stitched while MIXED_LIVE is off: the front and a wrist clash, and no mix charge", async () => {
    const shipped = await live().provider.getProduct("380");
    // The conflicts as they were before mixing existed, for this listing.
    const before: Record<string, string[]> = {
      front: STITCHED,
      back: STITCHED,
      sleeve_left: STITCHED,
      sleeve_right: STITCHED,
      embroidery_chest_left: ["front", "back", "sleeve_left", "sleeve_right"],
      embroidery_wrist_left: ["front", "back", "sleeve_left", "sleeve_right"],
      embroidery_wrist_right: ["front", "back", "sleeve_left", "sleeve_right"],
    };
    assert.deepEqual(Object.fromEntries(shipped.placements.map((item) => [item.placement, item.conflicts])), before);
    assert.equal("mixedExtraWholesaleCents" in shipped, false);
    assert.equal("mixedExtraRetailCents" in shipped, false);
    // The shipped default is the switch, off: the same product as asking for it off.
    assert.deepEqual(JSON.stringify(shipped), JSON.stringify(await live({ mixed: false }).provider.getProduct("380")));
    const listed = await live().provider.listProducts({ offset: 1, limit: 1 });
    assert.equal(listed.products[0]?.id, "380");
    assert.equal("mixedExtraWholesaleCents" in listed.products[0]!, false);
  });

  it("with the switch on, lists only Printful's pairs and our front or left chest, and carries the mix charge", async () => {
    // The switch is passed in, as only tests do: the shipped MIXED_LIVE stays off.
    const product = await live({ mixed: true }).provider.getProduct("380");
    assert.deepEqual(Object.fromEntries(product.placements.map((item) => [item.placement, item.conflicts])), {
      front: ["embroidery_chest_left"],
      back: undefined,
      sleeve_left: ["embroidery_wrist_left", "embroidery_wrist_right"],
      sleeve_right: ["embroidery_wrist_left", "embroidery_wrist_right"],
      embroidery_chest_left: ["front"],
      embroidery_wrist_left: ["sleeve_left", "sleeve_right"],
      embroidery_wrist_right: ["sleeve_left", "sleeve_right"],
    });
    assert.equal(product.mixedExtraWholesaleCents, 675);
    assert.equal(product.mixedExtraRetailCents, applyMarkup(675, 2));
    // Without variants, a top lists no stitched spot, so nothing to mix and no charge.
    const listed = await live({ mixed: true }).provider.listProducts({ offset: 1, limit: 1 });
    assert.equal("mixedExtraWholesaleCents" in listed.products[0]!, false);
    // Nor once every stitched spot has dropped out: not listed, or no embroidery price to sell it at.
    const unlisted = await live({ mixed: true, placements: listing((list) => list.filter((item) => item.technique !== "embroidery")) }).provider.getProduct("380");
    assert.equal("mixedExtraWholesaleCents" in unlisted, false);
    const unpriced = await live({ mixed: true, embroidery: () => undefined }).provider.getProduct("380");
    assert.equal(unpriced.placements.some((item) => item.technique === "embroidery"), false);
    assert.equal("mixedExtraWholesaleCents" in unpriced, false);
  });

  it("leaves out a wrist Printful doesn't list, or lists for another technique, and every conflict with it", async () => {
    for (const change of [
      (list: Record<string, unknown>[]) => list.filter((item) => item.placement !== "embroidery_wrist_left"),
      (list: Record<string, unknown>[]) => list.map((item) => (item.placement === "embroidery_wrist_left" ? { ...item, technique: "dtg" } : item)),
      (list: Record<string, unknown>[]) => list.map((item) => (item.placement === "embroidery_wrist_left" ? { ...item, layers: [{ type: "text" }] } : item)),
    ]) {
      const product = await live({ placements: listing(change) }).provider.getProduct("380");
      assert.equal(spotOf(product, "embroidery_wrist_left"), undefined);
      assert.equal(product.placements.some((item) => item.conflicts?.includes("embroidery_wrist_left")), false);
      assert.ok(spotOf(product, "embroidery_wrist_right"));
    }
  });

  it("leaves out a stitched spot one in-stock variant has no print area for", async () => {
    const product = await live({
      dims: (id) => (id === handIds[2] ? DIMS.filter((area) => area.placement !== "embroidery_chest_left") : DIMS),
    }).provider.getProduct("380");
    assert.equal(spotOf(product, "embroidery_chest_left"), undefined);
    assert.equal(product.placements.some((item) => item.conflicts?.includes("embroidery_chest_left")), false);
  });

  it("prices a stitched spot at the most of our surcharge, Printful's, and what embroidery costs over DTG", async () => {
    const chest = async (options: Parameters<typeof live>[0]) => spotOf(await live(options).provider.getProduct("380"), "embroidery_chest_left");
    // Ours wins: $3.57 against Printful's $3.50 and a $1.25 gap.
    assert.deepEqual([(await chest({}))?.extraWholesaleCents, (await chest({}))?.extraRetailCents], [357, applyMarkup(357, 2)]);
    // Printful's live surcharge wins.
    assert.equal((await chest({ spotPrice: "4.10" }))?.extraWholesaleCents, 410);
    // The gap wins, on the one variant where embroidery costs most: $31.00 - $26.50.
    const gap = await chest({ embroidery: (id) => (id === handIds[4] ? "31.00" : "27.75") });
    assert.equal(gap?.extraWholesaleCents, 450);
    // The wrists that Printful gives no surcharge for still carry the gap.
    const product = await live({ embroidery: (id) => (id === handIds[4] ? "31.00" : "27.75") }).provider.getProduct("380");
    assert.equal(spotOf(product, "embroidery_wrist_right")?.extraWholesaleCents, 450);
    // With no embroidery price to compare, no stitched spot at all, and nothing clashes with one.
    const none = await live({ embroidery: () => undefined }).provider.getProduct("380");
    assert.equal(none.placements.some((item) => item.technique === "embroidery"), false);
    assert.equal(none.placements.some((item) => item.conflicts), false);
    assert.deepEqual(none.techniques.map((item) => item.key), ["dtg"]);
    // One in-stock variant with no embroidery price: the stitched spots stay, priced from the
    // others, and that size loses its stitched print areas, so the studio and the cart refuse it there.
    const partial = await live({ embroidery: (id) => (id === handIds[2] ? undefined : "27.75") }).provider.getProduct("380");
    assert.deepEqual(partial.placements.filter((item) => item.technique === "embroidery").map((item) => item.placement), STITCHED);
    assert.equal(spotOf(partial, "embroidery_chest_left")?.extraWholesaleCents, 357);
    const unpriced = partial.variants.find((variant) => variant.id === String(handIds[2]));
    assert.deepEqual(unpriced?.printAreas.map((area) => area.placement), ["front", "back", "sleeve_left", "sleeve_right"]);
    const priced = partial.variants.find((variant) => variant.id === String(handIds[3]));
    assert.ok(priced?.printAreas.some((area) => area.placement === "embroidery_chest_left"));
    // A size with an embroidery price but no price of its own loses them too.
    const unpricedTop = await live({ dtg: (id) => (id === handIds[3] ? undefined : "26.50") }).provider.getProduct("380");
    const bare = unpricedTop.variants.find((variant) => variant.id === String(handIds[3]));
    assert.equal(bare?.wholesaleCents, null);
    assert.equal(bare?.printAreas.some((area) => area.placement.startsWith("embroidery_")), false);
  });

  it("lists no stitched spot on a top when no variants are read, but keeps a hat's", async () => {
    const { fetchImpl } = mockFetch((call) => {
      const id = Number(call.url.match(/catalog-products\/(\d+)/)?.[1]);
      return id === 206
        ? { json: { data: { id, type: "EMBROIDERY", techniques: [{ key: "embroidery", is_default: true }], placements: [{ placement: "embroidery_front", technique: "embroidery", layers: file }] } } }
        : { json: { data: { id, type: "T-SHIRT", techniques: [{ key: "dtg", is_default: true }], placements: listing() } } };
    });
    const page = await createPrintfulProvider({ apiKey: "pk_test", fetchImpl }).listProducts({ limit: 24 });
    const byId = Object.fromEntries(page.products.map((item) => [item.id, item]));
    assert.equal(byId["380"]?.placements.some((item) => item.technique === "embroidery"), false);
    assert.equal(byId["380"]?.placements.some((item) => item.conflicts), false);
    assert.deepEqual(byId["206"]?.placements.map((item) => item.placement), ["embroidery_front"]);
  });

  it("sells the dad hat in live mode: stitched, in stock by Printful's embroidery list, drawn as a hat", async () => {
    const cap = HOUSE_BLANKS.find((blank) => blank.printfulId === 206)!;
    const ids = [...houseVariantIds(cap).map(Number), 99901];
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) {
        return {
          json: {
            data: ids.map((id) => ({
              id,
              size: "One size",
              color: id === 99901 ? "Purple" : "Black",
              color_code: id === 99901 ? "#5b2a86" : "#181717",
              placement_dimensions: [
                { placement: "embroidery_front", width: 4, height: 1.75 },
                { placement: "embroidery_back", width: 2, height: 1 },
              ],
            })),
          },
        };
      }
      if (call.url.includes("/prices")) {
        return { json: { data: { currency: "USD", variants: ids.map((id) => ({ id, techniques: [{ technique_key: "embroidery", discounted_price: "16.50" }] })) } } };
      }
      if (call.url.includes("/availability")) {
        // Embroidery only, no DTG entry at all.
        return {
          json: { data: ids.map((id) => ({ catalog_variant_id: id, techniques: [{ technique: "embroidery", selling_regions: [{ name: "usa", availability: "in stock" }] }] })) },
        };
      }
      return {
        json: {
          data: {
            id: 206,
            name: "Classic Dad Hat",
            type: "EMBROIDERY",
            techniques: [{ key: "embroidery", display_name: "Embroidery", is_default: true }, { key: "dtfilm" }],
            placements: [
              { placement: "embroidery_front", technique: "embroidery", layers: file, conflicting_placements: ["embroidery_front_large"] },
              { placement: "embroidery_back", technique: "embroidery", layers: file },
              { placement: "mockup", technique: "embroidery", layers: file },
            ],
          },
        },
      };
    });
    const product = await createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 }).getProduct("206");
    assert.equal(product.type, "Hat");
    assert.deepEqual(product.techniques.map((item) => item.key), ["embroidery"]);
    assert.deepEqual(
      product.placements.map((item) => [item.placement, item.technique, item.extraWholesaleCents ?? 0]),
      [
        ["embroidery_front", "embroidery", 0],
        ["embroidery_back", "embroidery", 350],
      ],
    );
    // Every colour in stock, the one Printful added past the hand list too.
    assert.ok(product.variants.some((item) => item.id === "99901" && item.inStock));
    assert.ok(product.variants.every((item) => item.inStock && item.wholesaleCents === 1650));
  });

  it("never sells a hat at another technique's price: no embroidery price, no price at all", async () => {
    const { fetchImpl } = mockFetch((call) => {
      if (call.url.includes("/catalog-variants")) {
        return { json: { data: [{ id: 7854, size: "One size", color: "Black", color_code: "#181717", placement_dimensions: [{ placement: "embroidery_front", width: 4, height: 1.75 }] }] } };
      }
      if (call.url.includes("/prices")) {
        return { json: { data: { currency: "USD", variants: [{ id: 7854, techniques: [{ technique_key: "dtfilm", discounted_price: "9.00" }] }] } } };
      }
      if (call.url.includes("/availability")) return { json: { data: [] } };
      return { json: { data: { id: 206, type: "EMBROIDERY", techniques: [{ key: "embroidery", is_default: true }], placements: [{ placement: "embroidery_front", technique: "embroidery", layers: file }] } } };
    });
    const product = await createPrintfulProvider({ apiKey: "pk_test", fetchImpl }).getProduct("206");
    assert.deepEqual(product.variants.map((item) => [item.id, item.wholesaleCents, item.retailCents]), [["7854", null, null]]);
  });

  it("offers no stitched spot on a house top served from synced rows without stitched areas, and prices one from rows with them", async () => {
    const { fetchImpl } = mockFetch(() => ({
      json: { data: { id: 380, name: "Hoodie", techniques: [{ key: "dtg", is_default: true }], placements: listing() } },
    }));
    const rows = (stitched: boolean) =>
      handIds.map((id, index) => ({
        id: String(id),
        size: "M",
        color: "Black",
        hex: "#080808",
        cents: 2650,
        areas: [
          { placement: "front", widthIn: 12, heightIn: 12 },
          { placement: "back", widthIn: 12, heightIn: 16 },
          ...(stitched ? DIMS.slice(4).map((area) => ({ placement: area.placement, widthIn: area.width, heightIn: area.height })) : []),
        ],
        ...(stitched ? { stitchCents: index === 1 ? 3100 : 2775 } : {}),
      }));
    const provider = (stitched: boolean) =>
      createPrintfulProvider({
        apiKey: "pk_test",
        fetchImpl,
        pieces: {
          piece: async () => ({
            v: DETAIL_VERSION,
            summary: { id: "380", name: "Hoodie", type: "HOODIE", group: "hoodies", description: "", colors: [], sizes: [], spots: [] },
            variants: rows(stitched),
            ...(stitched ? { stitchSpotCents: { embroidery_chest_left: 325 } } : {}),
          }),
          productForVariant: async () => null,
        },
      });
    const old = await provider(false).getProduct("380");
    assert.equal(old.placements.some((item) => item.technique === "embroidery"), false);
    const fresh = await provider(true).getProduct("380");
    assert.deepEqual(STITCHED.map((key) => spotOf(fresh, key)?.extraWholesaleCents), [450, 450, 450]);
  });

  it("orders a stitched piece with one file layer a spot, each at its own area, and no thread or puff options", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 59, status: "draft" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    await provider.createDraftOrder({
      externalId: "ord-5",
      shippingMethod: "STANDARD",
      currency: "USD",
      recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
      items: [
        {
          externalId: "item-5",
          variantId: "10779",
          quantity: 1,
          retailCents: 9000,
          name: "Hoodie",
          placement: "embroidery_chest_left",
          technique: "embroidery",
          fileUrl: "https://shop.example/c",
          files: [
            { placement: "embroidery_chest_left", url: "https://shop.example/c", area: { placement: "embroidery_chest_left", widthIn: 4, heightIn: 4, dpi: 150 } },
            { placement: "embroidery_wrist_left", url: "https://shop.example/w", area: { placement: "embroidery_wrist_left", widthIn: 2, heightIn: 3, dpi: 150 } },
          ],
        },
      ],
    });
    const item = (calls[0]?.body as { order_items: Record<string, unknown>[] }).order_items[0]!;
    assert.deepEqual(item.placements, [
      {
        placement: "embroidery_chest_left",
        technique: "embroidery",
        layers: [{ type: "file", url: "https://shop.example/c", position: { width: 4, height: 4, top: 0, left: 0 } }],
      },
      {
        placement: "embroidery_wrist_left",
        technique: "embroidery",
        layers: [{ type: "file", url: "https://shop.example/w", position: { width: 2, height: 3, top: 0, left: 0 } }],
      },
    ]);
    const body = JSON.stringify(calls[0]?.body);
    for (const word of ["layer_options", "placement_options", "thread_colors", "3d_puff", "unlimited_color"]) assert.equal(body.includes(word), false, word);
  });

  it("orders a printed and stitched piece with each file's own technique, and a file with none takes the item's", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { id: 60, status: "draft" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl });
    const area = (placement: string, widthIn: number, heightIn: number) => ({ placement, widthIn, heightIn, dpi: 150 });
    const order = (files: { placement: string; url: string; area: ReturnType<typeof area>; technique?: string }[]) =>
      provider.createDraftOrder({
        externalId: "ord-6",
        shippingMethod: "STANDARD",
        currency: "USD",
        recipient: { name: "Ada", address1: "1 Main", city: "Austin", stateCode: "TX", countryCode: "US", zip: "78701" },
        items: [{ externalId: "item-6", variantId: "10779", quantity: 1, retailCents: 9000, name: "Hoodie", placement: "front", technique: "dtg", fileUrl: "https://shop.example/f", files }],
      });
    await order([
      { placement: "front", url: "https://shop.example/f", area: area("front", 12, 12), technique: "dtg" },
      { placement: "embroidery_wrist_left", url: "https://shop.example/w", area: area("embroidery_wrist_left", 2, 3), technique: "embroidery" },
    ]);
    const item = (index: number) => (calls[index]?.body as { order_items: Record<string, unknown>[] }).order_items[0]!;
    assert.deepEqual(item(0).placements, [
      { placement: "front", technique: "dtg", layers: [{ type: "file", url: "https://shop.example/f", position: { width: 12, height: 12, top: 0, left: 0 } }] },
      {
        placement: "embroidery_wrist_left",
        technique: "embroidery",
        layers: [{ type: "file", url: "https://shop.example/w", position: { width: 2, height: 3, top: 0, left: 0 } }],
      },
    ]);
    const body = JSON.stringify(calls[0]?.body);
    for (const word of ["layer_options", "placement_options"]) assert.equal(body.includes(word), false, word);
    // Files with no technique of their own, as every piece of one technique sends them.
    await order([
      { placement: "front", url: "https://shop.example/f", area: area("front", 12, 12) },
      { placement: "back", url: "https://shop.example/b", area: area("back", 12, 16) },
    ]);
    assert.deepEqual((item(1).placements as { technique: string }[]).map((placement) => placement.technique), ["dtg", "dtg"]);
  });
});

describe("signing up for Printful's webhooks", () => {
  it("asks for the hold events, order and parcel, and says which it asked for", async () => {
    const { fetchImpl, calls } = mockFetch(() => ({ json: { data: { secret_key: "abc123" } } }));
    const provider = createPrintfulProvider({ apiKey: "pk_test", fetchImpl, markup: 2 });
    const registration = await provider.registerWebhooks("https://shop.example/api/webhooks/printful");
    const asked = (calls[0]?.body as { events: { type: string }[] }).events.map((event) => event.type);
    for (const type of [
      "order_put_hold",
      "order_put_hold_approval",
      "order_remove_hold",
      "shipment_put_hold",
      "shipment_put_hold_approval",
      "shipment_remove_hold",
      "order_failed",
      "order_canceled",
    ]) {
      expect(asked).toContain(type);
    }
    // Printful sends shipment_delivered but refuses it in the list, so it is never asked for.
    expect(asked).not.toContain("shipment_delivered");
    expect(registration.events).toEqual(asked);
    expect(calls[0]).toMatchObject({ method: "POST", url: expect.stringContaining("/v2/webhooks") });
  });
});

describe("printful time limits and retries", () => {
  type Sent = { url: string; method: string; body?: unknown; signal?: AbortSignal | null };
  type Answer = { status?: number; json?: unknown; headers?: Record<string, string> } | Error | "hang";

  /** Printful answering by method and path, in turn; "hang" never answers until the call's signal aborts it. */
  function printful(routes: Record<string, Answer[]>) {
    const calls: Sent[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      calls.push({ url: url.pathname, method, body: init?.body ? JSON.parse(String(init.body)) : undefined, signal: init?.signal });
      const next = routes[`${method} ${url.pathname}`]?.shift();
      if (!next) throw new Error(`no answer left for ${method} ${url.pathname}`);
      if (next === "hang") {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next.json ?? {}), { status: next.status ?? 200, headers: next.headers });
    };
    const provider = createPrintfulProvider({ apiKey: "pk", fetchImpl, retryDelayMs: 0, timeoutMs: 30 });
    const sent = (method: string, path: string) => calls.filter((call) => call.method === method && call.url === path);
    return { provider, calls, sent };
  }

  const recipient = { name: "Ada", address1: "1 Main St", city: "Chicago", stateCode: "IL", countryCode: "US", zip: "60601", email: "a@example.com" };
  const draftInput = {
    externalId: "6f1c2a9e-0b7d-4d0e-9a51-1c2d3e4f5a6b",
    recipient,
    shippingMethod: "STANDARD",
    currency: "USD",
    items: [
      {
        externalId: "x:1",
        variantId: "4011",
        quantity: 1,
        retailCents: 3000,
        name: "Tee",
        placement: "front",
        technique: "dtg",
        fileUrl: "https://shop.example/f.png",
        printArea: { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 },
      },
    ],
  };
  const DRAFT = { data: { id: 77, external_id: draftInput.externalId, status: "draft" } };
  const BY_EXTERNAL = `/v2/orders/@${draftInput.externalId}`;
  const rates = { data: [{ shipping: "STANDARD", shipping_method_name: "Flat", rate: "4.75", currency: "USD" }] };

  it("gives up on a call that hangs with a 504 inside its limit, and sends a limit with every call", async () => {
    const { provider, calls } = printful({ "GET /v2/mockup-tasks": ["hang", "hang"] });
    const started = Date.now();
    await expect(provider.getMockup("t1")).rejects.toMatchObject({ name: "PodError", status: 504 });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.signal instanceof AbortSignal)).toBe(true);
  });

  it("waits out a short Retry-After once, and gives up at once on a long one", async () => {
    const short = printful({ "POST /v2/shipping-rates": [{ status: 429, headers: { "retry-after": "0.01" } }, { json: rates }] });
    const quote = await short.provider.shippingRates({ recipient, items: [], currency: "USD" });
    expect(quote.map((rate) => rate.rateCents)).toEqual([475]);
    expect(short.calls).toHaveLength(2);

    const long = printful({ "POST /v2/shipping-rates": [{ status: 429, headers: { "retry-after": "60" } }] });
    const started = Date.now();
    await expect(long.provider.shippingRates({ recipient, items: [], currency: "USD" })).rejects.toMatchObject({ status: 429 });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(long.calls).toHaveLength(1);
  });

  it("repeats a read and a quote once after a 503", async () => {
    const read = printful({ "GET /v2/mockup-tasks": [{ status: 503 }, { json: { data: [{ id: "t1", status: "pending" }] } }] });
    expect((await read.provider.getMockup("t1")).status).toBe("pending");
    expect(read.calls).toHaveLength(2);
    const quote = printful({ "POST /v2/shipping-rates": [{ status: 503 }, { json: rates }] });
    expect(await quote.provider.shippingRates({ recipient, items: [], currency: "USD" })).toHaveLength(1);
    expect(quote.calls).toHaveLength(2);
  });

  it("asks for a draft by our id after a lost answer, and never places it twice", async () => {
    const found = printful({ "POST /v2/orders": ["hang"], [`GET ${BY_EXTERNAL}`]: [{ json: DRAFT }] });
    const order = await found.provider.createDraftOrder(draftInput);
    expect(order).toMatchObject({ id: "77", status: "draft", confirmed: false });
    expect(found.sent("POST", "/v2/orders")).toHaveLength(1);

    const missing = printful({
      "POST /v2/orders": ["hang", { json: DRAFT }],
      [`GET ${BY_EXTERNAL}`]: [{ status: 404, json: { error: { message: "Not found" } } }],
    });
    expect((await missing.provider.createDraftOrder(draftInput)).id).toBe("77");
    const posts = missing.sent("POST", "/v2/orders");
    expect(posts).toHaveLength(2);
    expect(posts[1]?.body).toEqual(posts[0]?.body);
  });

  it("asks again when the second draft is refused, in case the first one landed late", async () => {
    const { provider, sent } = printful({
      "POST /v2/orders": [{ status: 502 }, { status: 400, json: { error: { message: "External ID already exists" } } }],
      [`GET ${BY_EXTERNAL}`]: [{ status: 404 }, { json: DRAFT }],
    });
    expect((await provider.createDraftOrder(draftInput)).id).toBe("77");
    expect(sent("POST", "/v2/orders")).toHaveLength(2);
  });

  it("throws the first failure when Printful can't say whether the draft was made", async () => {
    const { provider, sent } = printful({
      "POST /v2/orders": [{ status: 500, json: { error: { message: "first" } } }],
      [`GET ${BY_EXTERNAL}`]: [{ status: 401, json: { error: { message: "nope" } } }],
    });
    await expect(provider.createDraftOrder(draftInput)).rejects.toMatchObject({ message: "first", status: 500 });
    expect(sent("POST", "/v2/orders")).toHaveLength(1);
  });

  describe("a confirmation with no clear answer", () => {
    const CONFIRM = "/v2/orders/77/confirmation";
    const record = (status: string) => ({ json: { data: { id: 77, status } } });

    it.each(["pending", "inprocess", "onhold", "fulfilled"])("counts the order as confirmed when Printful shows it %s", async (status) => {
      const { provider, sent } = printful({ [`POST ${CONFIRM}`]: [{ status: 502 }], "GET /v2/orders/77": [record(status)] });
      expect(await provider.confirmOrder("77")).toMatchObject({ id: "77", status, confirmed: true });
      expect(sent("POST", CONFIRM)).toHaveLength(1);
    });

    it.each(["failed", "canceled", "", "something_new"])("never counts an order shown as %j as confirmed", async (status) => {
      const { provider, sent } = printful({
        [`POST ${CONFIRM}`]: [{ status: 502, json: { error: { message: "bad gateway" } } }],
        "GET /v2/orders/77": [record(status)],
      });
      await expect(provider.confirmOrder("77")).rejects.toMatchObject({ status: 502 });
      expect(sent("POST", CONFIRM)).toHaveLength(1);
    });

    it("sends it once more while the order is still a draft", async () => {
      const { provider, sent } = printful({
        [`POST ${CONFIRM}`]: [{ status: 502 }, record("pending")],
        "GET /v2/orders/77": [record("draft")],
      });
      expect(await provider.confirmOrder("77")).toMatchObject({ confirmed: true, status: "pending" });
      expect(sent("POST", CONFIRM)).toHaveLength(2);
    });

    it("reads the order again when the second send says it conflicts", async () => {
      const { provider, sent } = printful({
        [`POST ${CONFIRM}`]: ["hang", { status: 409, json: { error: { message: "Order already confirmed" } } }],
        "GET /v2/orders/77": [record("draft"), record("pending")],
      });
      expect(await provider.confirmOrder("77")).toMatchObject({ confirmed: true });
      expect(sent("POST", CONFIRM)).toHaveLength(2);
    });
  });

  it("counts a cancel whose repeat finds nothing as done", async () => {
    const { provider, calls } = printful({ "DELETE /v2/orders/77": [{ status: 503 }, { status: 404, json: { error: { message: "Not found" } } }] });
    await expect(provider.cancelOrder("77")).resolves.toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it("never repeats a mockup task, a webhook registration or a new sync product after a 503", async () => {
    const mockup = printful({ "POST /v2/mockup-tasks": [{ status: 503 }] });
    await expect(
      mockup.provider.createMockup({
        productId: "71",
        variantId: "4011",
        placement: "front",
        technique: "dtg",
        fileUrl: "https://shop.example/f.png",
        colorHex: "#111111",
        productType: "T-Shirt",
        layers: [],
        printArea: { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 },
      }),
    ).rejects.toMatchObject({ status: 503 });
    expect(mockup.calls).toHaveLength(1);

    const hooks = printful({ "POST /v2/webhooks": [{ status: 503 }] });
    await expect(hooks.provider.registerWebhooks("https://shop.example/hook")).rejects.toMatchObject({ status: 503 });
    expect(hooks.calls).toHaveLength(1);

    const sync = printful({ "POST /store/products": [{ status: 503 }] });
    await expect(
      sync.provider.syncProduct({ externalId: "d1", name: "Tee", thumbnailUrl: "https://shop.example/t.png", variants: [] }),
    ).rejects.toMatchObject({ status: 503 });
    expect(sync.calls).toHaveLength(1);
  });

  it("gives each call 15 seconds, and placing, confirming and mockup tasks 25", async () => {
    const limits = vi.spyOn(AbortSignal, "timeout");
    const fetchImpl: typeof fetch = async () => new Response(JSON.stringify(DRAFT), { status: 200 });
    const provider = createPrintfulProvider({ apiKey: "pk", fetchImpl });
    await provider.getOrder("77");
    await provider.createDraftOrder(draftInput);
    await provider.confirmOrder("77");
    expect(limits.mock.calls.map(([ms]) => ms)).toEqual([15_000, 25_000, 25_000]);
    limits.mockRestore();
  });

  it("holds a print claim longer than the slowest confirm the time limits allow", () => {
    expect(CLAIM_HOLD_MS).toBeGreaterThan(confirmWorstMs());
    // Longer limits would outgrow the hold, and this test would say so.
    expect(confirmWorstMs({ ...PRINTFUL_LIMITS, slowTimeoutMs: 60_000 })).toBeGreaterThan(CLAIM_HOLD_MS);
  });

  it("says 'Put art on a spot first.' to the designer in its own words", async () => {
    const { provider } = printful({});
    await expect(provider.createPhotoSet({ productId: "71", variantId: "4011", technique: "dtg", spots: [] })).rejects.toMatchObject({
      name: "PublicError",
      message: "Put art on a spot first.",
    });
  });
});
