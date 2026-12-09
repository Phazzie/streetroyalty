import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "./cart.server.ts";
import { getDesign } from "./designs.server.ts";
import { startCheckout } from "./orders.server.ts";
import { truncateAll } from "../../test/db.ts";
import { RECIPIENT, seedUser } from "../../test/seed.ts";

const LAYERS = JSON.stringify([
  { id: "t", type: "text", text: "SR", x: 0.5, y: 0.4, scale: 1, rotation: 0 },
]);

/** A row the way the all-over studio wrote it before that code was removed. */
async function seedAllOver(id: string, productId: string, status: "draft" | "published") {
  const sql = await getSql();
  await sql`
    insert into designs (
      id, user_id, title, slug, status, product_id, product_name, product_type,
      variant_id, variant_label, color_name, color_hex, size_label, placement, technique,
      layers_json, garment_json, retail_cents, currency
    ) values (
      ${id}, 'ada', 'Old hoodie', ${id}, ${status}, ${productId},
      'All-Over Print Recycled Unisex Hoodie', 'Hoodie', ${`${productId}-printed-m`}, 'M', 'Printed',
      '#c4a6e0', 'M', 'front', 'sublimation', ${LAYERS}, '{"templateId":"aop-hoodie"}', 4075, 'USD'
    )
  `;
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

describe("all-over pieces saved before the all-over studio was removed", () => {
  it("still open as a saved design, without panels", async () => {
    await seedAllOver("old-draft", "aop-hoodie", "draft");
    const loaded = await getDesign("ada", "old-draft");
    expect(loaded.productId).toBe("aop-hoodie");
    expect(loaded).not.toHaveProperty("garment");
  });

  it("cannot go in a bag", async () => {
    await seedAllOver("old-hoodie", "aop-hoodie", "published");
    await expect(addToCart("bo", "old-hoodie", "aop-hoodie-printed-m")).rejects.toThrow(
      /can't be printed/,
    );
  });

  it("stays visible in a bag it was already in, and stops checkout", async () => {
    await seedAllOver("old-live-hoodie", "388", "published");
    const sql = await getSql();
    await sql`
      insert into cart_items (id, user_id, design_id, variant_id, variant_label, quantity, colorway_id)
      values ('old-line', 'bo', 'old-live-hoodie', '9001', 'M', 1, '')
    `;
    const cart = await listCart("bo");
    expect(cart.map((line) => line.designId)).toEqual(["old-live-hoodie"]);
    await expect(
      startCheckout("bo", { recipient: RECIPIENT, shippingMethod: "STANDARD" }),
    ).rejects.toThrow(/can't be printed|missing a print file/);
  });
});
