import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogProduct } from "../pod/types.ts";

// A Printful that stitches the hoodie's left chest in every size but M: as if M had no
// embroidery price today, so the live read took its stitched print areas away.
const UNSTITCHED = "hoodie-pullover-black-m";
vi.mock("../pod/index.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../pod/index.ts")>();
  return {
    ...real,
    getPodProvider: (...args: Parameters<typeof real.getPodProvider>) => {
      const provider = real.getPodProvider(...args);
      return {
        ...provider,
        async getProduct(id: string): Promise<CatalogProduct> {
          const product = await provider.getProduct(id);
          return {
            ...product,
            variants: product.variants.map((variant) =>
              variant.id === UNSTITCHED
                ? { ...variant, printAreas: variant.printAreas.filter((area) => !area.placement.startsWith("embroidery_")) }
                : variant,
            ),
          };
        },
      };
    },
  };
});

const { addToCart, priceCart } = await import("./cart.server.ts");
const { getShopDesign, publishDesign, saveDesign } = await import("./designs.server.ts");
const { getSql } = await import("../db.ts");
const { FALLBACK, withPublicErrors } = await import("../errors.ts");
const { startCheckout } = await import("./orders.server.ts");
const { STITCH_FEE_CENTS_PER_SPOT } = await import("../pod/embroidery.ts");
const { truncateAll } = await import("../../test/db.ts");
const { pngDataUrl } = await import("../../test/png.ts");
const { RECIPIENT, seedUser } = await import("../../test/seed.ts");

const word = [{ id: "SR", type: "text", text: "SR", x: 0.5, y: 0.5, scale: 1, rotation: 0 }];

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

describe("a size Printful doesn't stitch today", () => {
  it("isn't offered on a stitched piece's page, and the cart says to pick another size", async () => {
    const design = await saveDesign("ada", {
      title: "Chest hoodie",
      productId: "hoodie-pullover",
      variantId: "hoodie-pullover-black-l",
      placement: "embroidery_chest_left",
      layers: word,
      printFile: pngDataUrl(600, 600),
      mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    });
    const published = await publishDesign("ada", design.id, STITCH_FEE_CENTS_PER_SPOT);
    const page = await getShopDesign(published.slug);
    expect(page.sizes.map((size) => size.label)).toContain("L");
    expect(page.sizes.map((size) => size.label)).not.toContain("M");

    // Bagged in M anyway (an old link, say): refused before Printful is asked, with what to do.
    const sql = await getSql();
    await addToCart("bo", design.id, "hoodie-pullover-black-l");
    await sql`update cart_items set variant_id = ${UNSTITCHED} where user_id = 'bo'`;
    await expect(priceCart("bo")).rejects.toThrow("Chest hoodie can't be stitched in that size right now. Pick another size.");
    // Word for word through the checkout server function's wrapper, which hides anything not written for people.
    await expect(
      withPublicErrors("checkout", FALLBACK.checkout, () => startCheckout("bo", { recipient: RECIPIENT, shippingMethod: "STANDARD" })),
    ).rejects.toMatchObject({ name: "PublicError", message: "Chest hoodie can't be stitched in that size right now. Pick another size." });
  });
});
