import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "./cart.server.ts";
import { getShopDesign, publishDesign, saveDesign } from "./designs.server.ts";
import { loadProduct } from "./shared.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedUser } from "../../test/seed.ts";
import { server } from "../../test/msw/server.ts";
import { http, HttpResponse } from "msw";

const LAYERS = [{ id: "t", type: "text", text: "SR", x: 0.5, y: 0.4, scale: 1, rotation: 0 }];

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

describe("garment identity across printers", () => {
  it("finds the cart and the shop sizes after a color label changes", async () => {
    const saved = await saveDesign("ada", {
      title: "Ink tee",
      productId: "tee-heavy",
      variantId: "tee-heavy-black-m",
      placement: "front",
      layers: LAYERS,
      printFile: pngDataUrl(1800, 2400),
      mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    });
    await publishDesign("ada", saved.id);
    const sql = await getSql();
    await sql`update designs set color_name = 'Ink' where id = ${saved.id}`;
    const shop = await getShopDesign(saved.slug);
    expect(shop.colorName).toBe("Ink");
    expect(shop.sizes.map((size) => size.variantId)).toEqual([
      "tee-heavy-black-s",
      "tee-heavy-black-m",
      "tee-heavy-black-l",
      "tee-heavy-black-xl",
      "tee-heavy-black-2xl",
      "tee-heavy-black-3xl",
      "tee-heavy-black-4xl",
    ]);
    await addToCart("bo", saved.id, "tee-heavy-black-l");
    const cart = await listCart("bo");
    expect(cart.map((line) => line.variantId)).toEqual(["tee-heavy-black-l"]);
    expect(cart[0]?.unitCents).toBeGreaterThan(0);
  });

  it("orders a piece made in sandbox as the same real Printful piece once the shop is live", async () => {
    const saved = await saveDesign("ada", {
      title: "Live tee",
      productId: "tee-heavy",
      variantId: "tee-heavy-black-m",
      placement: "front",
      layers: LAYERS,
      printFile: pngDataUrl(1800, 2400),
      mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    });
    await publishDesign("ada", saved.id);
    await addToCart("bo", saved.id, "tee-heavy-black-m");

    process.env.POD_MODE = "live";
    process.env.PRINTFUL_API_KEY = "pf_test_key";
    process.env.PRINTFUL_STORE_ID = "1";
    process.env.APP_PUBLIC_URL = "https://streetroyalty.example";
    process.env.PRINT_FILE_SIGNING_SECRET = "a-long-print-secret";
    const asked: string[] = [];
    server.use(
      http.get("https://api.printful.com/v2/catalog-products/:id", ({ params }) => {
        asked.push(String(params.id));
        return HttpResponse.json({
          data: {
            id: 586,
            name: "Unisex Garment-Dyed Heavyweight T-Shirt",
            type: "T-Shirt",
            techniques: [{ key: "dtg", display_name: "DTG", is_default: true }],
            placements: [{ placement: "front", technique: "dtg" }],
          },
        });
      }),
      http.get("https://api.printful.com/v2/catalog-products/:id/catalog-variants", () =>
        HttpResponse.json({
          data: [15115, 15116].map((id) => ({
            id,
            name: `Black ${id === 15115 ? "M" : "L"}`,
            size: id === 15115 ? "M" : "L",
            color: "Black",
            color_code: "#1b1b1c",
            placement_dimensions: [{ placement: "front", width: 12, height: 16 }],
          })),
        }),
      ),
      http.get("https://api.printful.com/v2/catalog-products/:id/prices", () =>
        HttpResponse.json({
          data: {
            currency: "USD",
            variants: [15115, 15116].map((id) => ({
              id,
              techniques: [{ technique_key: "dtg", discounted_price: "15.60" }],
            })),
          },
        }),
      ),
    );

    // The sandbox cart line maps to Printful's black M of product 586.
    const cart = await listCart("bo");
    expect(cart).toHaveLength(1);
    expect(cart[0]?.unitCents).toBe(3500);
    expect(asked).toContain("586");
    await addToCart("bo", saved.id, "tee-heavy-black-l");
    expect(await listCart("bo")).toHaveLength(2);
    const product = await loadProduct("tee-heavy");
    expect(product.id).toBe("tee-heavy");
    expect(product.variants.map((variant) => variant.id)).toEqual(["15115", "15116"]);
    // The piece page offers every size Printful makes in that colour, at the bag's price,
    // and starts on the size it was made in.
    const shop = await getShopDesign(saved.slug);
    expect(shop.sizes.map((size) => [size.variantId, size.retailCents])).toEqual([
      ["15115", 3500],
      ["15116", 3500],
    ]);
    expect(shop.variantId).toBe("15115");

    const sql = await getSql();
    await sql`
      insert into designs (
        id, user_id, title, slug, status, product_id, product_name, product_type,
        variant_id, variant_label, color_name, color_hex, size_label, placement, technique,
        layers_json, retail_cents, currency, provider_catalog_id
      ) values (
        'odd-71', 'ada', 'Odd tee', 'odd-71', 'published', '71',
        'Softstyle Tee', 'T-Shirt', '4011', 'M', 'Black', '#141414', 'M', 'front', 'dtg',
        ${JSON.stringify(LAYERS)}, 3069, 'USD', '71'
      )
    `;
    const odd = await getShopDesign("odd-71");
    expect(odd.templateId).toBe("71");
    expect(odd.sizes.map((size) => size.variantId)).toEqual(["4011"]);
  });
});
