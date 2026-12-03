import { beforeEach, describe, expect, it } from "vitest";
import { addToCart, listCart, PIECE_NOT_PRINTABLE } from "../studio/cart.server.ts";
import { getPodProvider } from "./index.ts";
import { createSandboxProvider } from "./sandbox.ts";
import { truncateAll } from "../../test/db.ts";
import { fakePrintful } from "../../test/msw/printful.ts";
import { seedCatalogPiece, seedDesign, seedUser } from "../../test/seed.ts";

/**
 * Pieces beyond the house blanks: the studio opens any piece the catalog sync found
 * printable, in sandbox and live, and orders nothing else.
 */

beforeEach(async () => {
  await truncateAll();
  process.env.POD_MODE = "sandbox";
});

describe("a synced piece in sandbox", () => {
  it("opens with its real Printful variants, spots and surcharges", async () => {
    await seedCatalogPiece("71");
    const product = await getPodProvider().getProduct("71");
    expect(product).toMatchObject({ id: "71", name: "Softstyle Tee", construction: "placement" });
    expect(product.placements.map((spot) => spot.placement)).toEqual(["front"]);
    expect(product.variants).toEqual([
      expect.objectContaining({
        id: "4011",
        size: "M",
        sizeCode: "m",
        color: "Black",
        colorCode: "black",
        wholesaleCents: 1395,
        retailCents: 3100,
      }),
    ]);
    expect(product.variants[0]?.printAreas).toEqual([{ placement: "front", widthIn: 12, heightIn: 16, dpi: 150 }]);
  });

  it("draws a mockup and takes a draft order for its variants only", async () => {
    await seedCatalogPiece("71");
    const provider = getPodProvider();
    const mockup = await provider.createMockup({
      productId: "71",
      variantId: "4011",
      placement: "front",
      technique: "dtg",
      productType: "T-Shirt",
      colorHex: "#141414",
      layers: [{ id: "t", type: "text", text: "HI", font: "Anton", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 }],
    });
    expect(mockup.mockupUrl).toMatch(/^data:image\/svg\+xml/);
    await expect(
      provider.createMockup({
        productId: "71",
        variantId: "4011",
        placement: "back",
        technique: "dtg",
        productType: "T-Shirt",
        colorHex: "#000000",
        layers: [],
      }),
    ).rejects.toThrow(/no back placement/);
    const draft = await provider.createDraftOrder({
      externalId: "x",
      recipient: { name: "A", address1: "1 St", city: "C", stateCode: "IL", countryCode: "US", zip: "60601" },
      shippingMethod: "STANDARD",
      items: [{ variantId: "4011", quantity: 1, retailCents: 3069, fileUrl: "https://x/p.png", placement: "front", name: "Tee" }],
    } as never);
    expect(draft.status).toBe("draft");
    await expect(
      provider.createDraftOrder({
        externalId: "y",
        items: [{ variantId: "9999", quantity: 1, retailCents: 1, fileUrl: "https://x/p.png" }],
      } as never),
    ).rejects.toThrow(/cannot print variant 9999/);
  });

  it("is a 404 when the sync never found it printable", async () => {
    await expect(getPodProvider().getProduct("72")).rejects.toMatchObject({ status: 404 });
  });

  it("goes into the cart once designed", async () => {
    await seedCatalogPiece("71");
    await seedUser("ada");
    const design = await seedDesign("ada", { productId: "71", variantId: "4011" });
    await addToCart("ada", design.id, "4011");
    const cart = await listCart("ada");
    expect(cart).toHaveLength(1);
    expect(cart[0]).toMatchObject({ variantId: "4011", unitCents: 3100 });
  });

  it("is never looked up without a pieces source, so the provider stays on its own blanks", async () => {
    await seedCatalogPiece("71");
    await expect(createSandboxProvider().getProduct("71")).rejects.toMatchObject({ status: 404 });
  });
});

describe("ordering live", () => {
  beforeEach(() => {
    process.env.POD_MODE = "live";
    process.env.PRINTFUL_API_KEY = "pf_test_key";
    process.env.PRINTFUL_STORE_ID = "1";
    process.env.APP_PUBLIC_URL = "https://streetroyalty.com";
    process.env.PRINT_FILE_SIGNING_SECRET = "a-long-print-secret";
    fakePrintful();
  });

  it("refuses a Printful product the sync has not found printable, even a DTG one", async () => {
    await seedUser("ada");
    const design = await seedDesign("ada", { productId: "71", variantId: "4011" });
    await expect(addToCart("ada", design.id, "4011")).rejects.toThrow(PIECE_NOT_PRINTABLE);
    await seedCatalogPiece("71");
    await addToCart("ada", design.id, "4011");
  });
});
