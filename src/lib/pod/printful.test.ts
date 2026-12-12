import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { HOUSE_BLANKS, houseVariantIds } from "./house-blanks.ts";
import { applyMarkup } from "./money.ts";
import { createPrintfulProvider, studioCatalog } from "./printful.ts";
import { PodError } from "./types.ts";
import { buildMockupSvg, createSandboxProvider } from "./sandbox.ts";
import { signPrintfulBody, verifyPrintfulSignature } from "./signature.ts";

type Call = { url: string; method: string; body?: unknown };

function mockFetch(routes: (call: Call) => { status?: number; json: unknown }) {
  const calls: Call[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const call = { url: String(input), method: init?.method ?? "GET", body };
    calls.push(call);
    const result = routes(call);
    return new Response(JSON.stringify(result.json), {
      status: result.status ?? 200,
      headers: { "content-type": "application/json" },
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
    assert.equal(tee.placements[1]?.extraRetailCents, 1200);
    // Only the colours the studio shows: a variant outside them is dropped.
    assert.deepEqual(tee.variants.map((item) => item.id), ["15115"]);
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
    assert.equal(calls.filter((call) => call.url.includes("/prices")).length, 3);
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
            summary: {
              id: "586",
              name: "Tee",
              type: "T-SHIRT",
              group: "tees",
              description: "",
              colors: [],
              sizes: [],
              spots: [],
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
    // Only the product itself is read from Printful: sizes, prices and stock come from the copy.
    assert.equal(calls.length, 1);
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
              variant: { id: 4011, techniques: [{ technique_key: "dtg", discounted_price: "13.95" }] },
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
