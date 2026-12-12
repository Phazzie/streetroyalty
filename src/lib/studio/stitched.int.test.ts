import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToCart, priceCart } from "./cart.server.ts";
import { getDesign, publishDesign, saveDesign, storePrintFile } from "./designs.server.ts";
import { getSql } from "../db.ts";
import { STITCH_FEE_CENTS_PER_SPOT, stitchFeeRefusal } from "../pod/embroidery.ts";
import { applyMarkup } from "../pod/money.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedUser } from "../../test/seed.ts";

const MOCK = "data:image/svg+xml;utf8,%3Csvg%2F%3E";
const word = (text: string) => [{ id: text, type: "text", text, x: 0.5, y: 0.5, scale: 1, rotation: 0 }];

/** A hoodie whose first spot is `placement`, with any extra spots. */
function hoodie(placement: string, spots?: unknown) {
  return {
    title: "Quiet hoodie",
    productId: "hoodie-pullover",
    variantId: "hoodie-pullover-black-m",
    placement,
    layers: word("SR"),
    printFile: pngDataUrl(600, 600),
    mockupUrl: MOCK,
    spots,
  };
}

const saved = { ...process.env };

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

afterEach(() => {
  for (const key of ["POD_MODE", "PRINTFUL_API_KEY", "PRINTFUL_STORE_ID", "APP_PUBLIC_URL"]) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("a stitched piece", () => {
  it("can't be printed and stitched at once: the front and the left chest clash", async () => {
    await expect(
      saveDesign("ada", hoodie("front", [{ placement: "embroidery_chest_left", layers: word("SR") }])),
    ).rejects.toThrow("Printful prints the Front or the Left chest (stitched), not both. Clear one.");
  });

  it("saves the left chest and a wrist as embroidery, priced with both stitched surcharges, and can't be published without the fee agreed", async () => {
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const design = await saveDesign(
      "ada",
      hoodie("embroidery_chest_left", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }]),
    );
    const again = await getDesign("ada", design.id);
    expect(again.technique).toBe("embroidery");
    expect(again.spots.map((spot) => [spot.placement, spot.technique])).toEqual([
      ["embroidery_chest_left", "embroidery"],
      ["embroidery_wrist_left", "embroidery"],
    ]);
    // M black is $30.50 wholesale; each stitched spot adds $3.57, marked up.
    expect(again.retailCents).toBe(applyMarkup(3050, 2.2) + 2 * applyMarkup(357, 2.2));

    await expect(publishDesign("ada", design.id)).rejects.toThrow(stitchFeeRefusal(2 * STITCH_FEE_CENTS_PER_SPOT));

    // Its maker can still buy it in practice mode, one file a stitched spot.
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    const priced = await priceCart("ada");
    expect(priced.lines[0]).toMatchObject({ technique: "embroidery", unitCents: again.retailCents });
    expect(priced.lines[0]?.files?.map((file) => [file.placement, file.area?.widthIn, file.area?.heightIn])).toEqual([
      ["embroidery_chest_left", 4, 4],
      ["embroidery_wrist_left", 2, 3],
    ]);

    // Live, it waits for its maker to agree the stitch file fee before Printful is asked anything.
    Object.assign(process.env, {
      POD_MODE: "live",
      PRINTFUL_API_KEY: "pf_test_key",
      PRINTFUL_STORE_ID: "1",
      APP_PUBLIC_URL: "https://streetroyalty.com",
    });
    await expect(priceCart("ada")).rejects.toThrow("Publish Quiet hoodie first. That is where you agree to the stitch file fee.");
  });

  it("refuses at the cart a stitched spot the piece can't make today, the main spot included", async () => {
    const tote = await saveDesign("ada", {
      ...hoodie("front"),
      title: "Tote",
      productId: "tote-corner",
      variantId: "tote-corner-black-one-size",
    });
    // As if saved when the tote offered a stitched chest: it doesn't, so nothing is ordered.
    const sql = await getSql();
    await sql`update designs set placement = 'embroidery_chest_left', technique = 'embroidery' where id = ${tote.id}`;
    await addToCart("ada", tote.id, "tote-corner-black-one-size");
    await expect(priceCart("ada")).rejects.toThrow("Tote has a stitched spot Printful can't make right now. Ask the maker to update the piece.");
  });

  it("refuses at the cart a stitched spot saved beside a printed one", async () => {
    const chest = await storePrintFile("ada", pngDataUrl(600, 600));
    const design = await saveDesign("ada", hoodie("front"));
    const sql = await getSql();
    const spots = JSON.stringify([
      { placement: "front", technique: "dtg", layers: word("SR"), printFileId: chest },
      { placement: "embroidery_chest_left", technique: "embroidery", layers: word("SR"), printFileId: chest },
    ]);
    await sql`update designs set spots_json = ${spots} where id = ${design.id}`;
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    await expect(priceCart("ada")).rejects.toThrow(/stitched spot Printful can't make/);
  });

  it("won't let a piece already on the rack turn stitched by a later save", async () => {
    const design = await saveDesign("ada", hoodie("front"));
    await publishDesign("ada", design.id);
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    await expect(
      saveDesign("ada", {
        ...hoodie("embroidery_chest_left", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }]),
        id: design.id,
      }),
    ).rejects.toThrow("This piece is on the rack. New stitched art needs a new stitch file, so remix it and stitch the copy.");
    expect((await getDesign("ada", design.id)).technique).toBe("dtg");
  });

  it("refuses at the cart a row whose technique doesn't match its spots", async () => {
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const design = await saveDesign(
      "ada",
      hoodie("embroidery_chest_left", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }]),
    );
    const sql = await getSql();
    await sql`update designs set technique = 'dtg' where id = ${design.id}`;
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    await expect(priceCart("ada")).rejects.toThrow(/stitched spot Printful can't make/);
  });

  it("saves a dad hat on its stitched front", async () => {
    const design = await saveDesign("ada", {
      ...hoodie("embroidery_front"),
      title: "Cap",
      productId: "cap-dad",
      variantId: "cap-dad-black-one-size",
    });
    const again = await getDesign("ada", design.id);
    expect([again.placement, again.technique]).toEqual(["embroidery_front", "embroidery"]);
    expect(again.retailCents).toBe(applyMarkup(1795, 2.2));
  });
});
