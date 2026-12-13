import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "../studio/cart.server.ts";
import { getDesign, saveDesign, storePrintFile } from "../studio/designs.server.ts";
import { startCheckout } from "../studio/orders.server.ts";
import { loadProduct } from "../studio/shared.server.ts";
import { DETAIL_VERSION } from "./catalog-rules.ts";
import { houseBlankByPrintfulId } from "./house-blanks.ts";
import { getPodProvider } from "./index.ts";
import { applyMarkup } from "./money.ts";
import { sandboxVariantId, sharedSandboxOrders } from "./sandbox.ts";
import { truncateAll } from "../../test/db.ts";
import { fakePrintful } from "../../test/msw/printful.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { pngDataUrl } from "../../test/png.ts";
import { RECIPIENT, seedUser } from "../../test/seed.ts";

/**
 * Pieces saved on the full-zip hoodie before it joined the house list were saved on the
 * synced Printful product, "943", with its variant ids. They keep opening, pricing and
 * checking out: in practice mode as the synced piece, and once live through the house path.
 */

const BLACK_S = "24251";
// M black, $27.49 at Printful's v2 list price; the back adds $5.95.
const UNIT = applyMarkup(2749, 2.2) + applyMarkup(595, 2.2);
const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };
const word = (text: string) => [
  { id: text, type: "text", text, x: 0.5, y: 0.4, scale: 1, rotation: 0 },
];

/** The synced row as the catalog sync wrote it: the DTG spots, list prices, US-stocked sizes. */
async function seedSyncedZipHoodie() {
  const sql = await getSql();
  const spots = [
    { placement: "front", title: "Front", extraCents: 0 },
    { placement: "back", title: "Back", extraCents: 595 },
    { placement: "sleeve_left", title: "Left sleeve", extraCents: 595 },
    { placement: "sleeve_right", title: "Right sleeve", extraCents: 595 },
  ];
  const summary = {
    id: "943",
    name: "Unisex Premium Full Zip Hoodie | Lane Seven LS14003",
    type: "HOODIE",
    group: "hoodies",
    description: "",
    colors: [{ name: "Black", hex: "#1a1a1a" }],
    sizes: ["S"],
    spots,
    fromCents: 2749,
  };
  const areas = [
    { placement: "front", widthIn: 13, heightIn: 13 },
    { placement: "back", widthIn: 12, heightIn: 16 },
    { placement: "sleeve_left", widthIn: 3, heightIn: 12 },
    { placement: "sleeve_right", widthIn: 3, heightIn: 12 },
  ];
  const detail = {
    v: DETAIL_VERSION,
    summary,
    variants: [{ id: BLACK_S, size: "S", color: "Black", hex: "#1a1a1a", cents: 2749, areas }],
  };
  await sql`
    insert into pod_catalog (product_id, name, type, piece_group, printable, reason, summary_json, detail_json, listed_at, detailed_at)
    values ('943', ${summary.name}, ${summary.type}, 'hoodies', true, '', ${JSON.stringify(summary)}, ${JSON.stringify(detail)}, now(), now())
  `;
}

/** A front and back piece on the synced zip hoodie, saved in practice mode. */
async function saveOn943(userId: string) {
  const back = await storePrintFile(userId, pngDataUrl(1800, 2400));
  return saveDesign(userId, {
    title: "Zip Crown",
    productId: "943",
    variantId: BLACK_S,
    placement: "front",
    layers: word("FRONT"),
    printFile: pngDataUrl(1950, 1950),
    mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    spots: [{ placement: "back", layers: word("BACK"), printFileId: back }],
  });
}

/** Live mode, with Printful's 943 and a Stripe session faked. */
function goLive() {
  process.env.POD_MODE = "live";
  process.env.PAYMENTS_MODE = "live";
  process.env.PRINTFUL_API_KEY = "pf_test_key";
  process.env.PRINTFUL_STORE_ID = "1";
  process.env.STRIPE_SECRET_KEY = "sk_live_key";
  process.env.PRINT_FILE_SIGNING_SECRET = "a-long-print-secret";
  process.env.APP_PUBLIC_URL = "https://streetroyalty.com";
  const printful = fakePrintful();
  // Printful's 943 as /v2/catalog-products/943 lists it (2026-12-12), cut to the spots offered.
  server.use(
    http.get("https://api.printful.com/v2/catalog-products/943", () =>
      HttpResponse.json({
        data: {
          id: 943,
          name: "Unisex Premium Full Zip Hoodie | Lane Seven LS14003",
          type: "HOODIE",
          techniques: [
            { key: "dtg", display_name: "DTG printing", is_default: true },
            { key: "embroidery", display_name: "Embroidery", is_default: false },
          ],
          placements: [
            { placement: "front", technique: "dtg", conflicting_placements: ["front_large"] },
            {
              placement: "back",
              technique: "dtg",
              conflicting_placements: ["label_outside", "back_large"],
            },
            {
              placement: "embroidery_chest_left",
              technique: "embroidery",
              conflicting_placements: ["embroidery_chest_center"],
            },
            { placement: "sleeve_left", technique: "dtg", conflicting_placements: [] },
            { placement: "sleeve_right", technique: "dtg", conflicting_placements: [] },
            {
              placement: "label_outside",
              technique: "dtg",
              conflicting_placements: ["back", "back_large"],
            },
          ],
        },
      }),
    ),
    http.post("https://api.stripe.com/v1/checkout/sessions", () =>
      HttpResponse.json({
        id: "cs_test_943",
        url: "https://checkout.stripe.com/c/pay/cs_test_943",
      }),
    ),
  );
  return printful;
}

beforeEach(async () => {
  await truncateAll();
  process.env.POD_MODE = "sandbox";
  process.env.PAYMENTS_MODE = "sandbox";
  await seedUser("ada");
  await seedSyncedZipHoodie();
});

describe("a piece saved on the synced full-zip hoodie", () => {
  it("is now a house piece too, under its own house id", () => {
    expect(houseBlankByPrintfulId("943")?.id).toBe("hoodie-zip");
  });

  it("opens, prices and checks out in practice mode, still as the synced piece", async () => {
    const saved = await saveOn943("ada");
    const product = await getPodProvider().getProduct("943");
    expect(product.id).toBe("943");
    expect(product.variants.map((item) => item.id)).toEqual([BLACK_S]);
    const again = await getDesign("ada", saved.id);
    expect(again.spots.map((spot) => spot.placement)).toEqual(["front", "back"]);
    expect(again.retailCents).toBe(UNIT);

    await addToCart("ada", saved.id, BLACK_S);
    expect((await listCart("ada"))[0]).toMatchObject({ variantId: BLACK_S, unitCents: UNIT });
    const started = await startCheckout("ada", STANDARD);
    expect(started).toMatchObject({ mode: "sandbox", totalCents: UNIT + 595 });
    const sql = await getSql();
    const [row] = await sql<{
      provider_order_id: string;
    }>`select provider_order_id from orders where id = ${started.orderId}`;
    expect(sharedSandboxOrders().get(String(row?.provider_order_id))).toMatchObject({
      status: "draft",
    });
  });

  it("loads in practice mode as the synced piece, on its own sizes", async () => {
    const product = await loadProduct("943");
    expect(product.id).toBe("943");
    expect(product.variants.map((item) => item.id)).toEqual([BLACK_S]);
  });

  it("loads live as the house piece", async () => {
    goLive();
    const product = await loadProduct("943");
    expect(product.id).toBe("hoodie-zip");
    expect(product.variants.some((item) => item.id === BLACK_S)).toBe(true);
  });

  it("opens, prices and checks out live through the house path, on the same variant and spots", async () => {
    const saved = await saveOn943("ada");
    const printful = goLive();

    const product = await getPodProvider().getProduct("943");
    expect(product).toMatchObject({
      id: "943",
      name: "Unisex Premium Full Zip Hoodie | Lane Seven LS14003",
      type: "Zip Hoodie",
    });
    expect(product.variants.find((item) => item.id === BLACK_S)).toMatchObject({
      inStock: true,
      wholesaleCents: 2749,
    });
    expect(product.placements.map((spot) => spot.placement)).toEqual(
      expect.arrayContaining(["front", "back"]),
    );

    await addToCart("ada", saved.id, BLACK_S);
    expect((await listCart("ada"))[0]).toMatchObject({ variantId: BLACK_S, unitCents: UNIT });
    const started = await startCheckout("ada", STANDARD);
    expect(started).toMatchObject({ mode: "stripe", totalCents: UNIT + 475 });
    expect(printful.orders.size).toBe(1);
    const draft = seenTo("api.printful.com").find(
      (entry) => entry.method === "POST" && entry.url.endsWith("/v2/orders"),
    );
    await vi.waitFor(() => expect(draft?.body).not.toBe(""));
    const item = (
      JSON.parse(draft!.body) as {
        order_items: { catalog_variant_id: number; placements: { placement: string }[] }[];
      }
    ).order_items[0]!;
    expect(item.catalog_variant_id).toBe(Number(BLACK_S));
    expect(item.placements.map((spot) => spot.placement)).toEqual(["front", "back"]);
  });
});

describe("an older house piece's Printful id in practice mode, with no synced row", () => {
  it("opens, saves and goes in the cart as the house piece", async () => {
    const product = await loadProduct("586");
    expect(product.id).toBe("tee-heavy");
    const variantId = sandboxVariantId("tee-heavy", "black", "m");
    const saved = await saveDesign("ada", {
      title: "Night Shift",
      productId: "586",
      variantId,
      placement: "front",
      layers: word("NIGHT"),
      printFile: pngDataUrl(1800, 2400),
      mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    });
    const sql = await getSql();
    const [row] = await sql<{
      template_id: string;
    }>`select template_id from designs where id = ${saved.id}`;
    expect(row?.template_id).toBe("tee-heavy");
    await addToCart("ada", saved.id, variantId);
    expect((await listCart("ada"))[0]).toMatchObject({ variantId });
  });
});
