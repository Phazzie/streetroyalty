import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addToCart, priceCart } from "./cart.server.ts";
import { getDesign, publishDesign, saveDesign, storePrintFile } from "./designs.server.ts";
import { spotExtraCents, spotExtraWholesaleCents } from "./shared.server.ts";
import { createSandboxProvider } from "../pod/sandbox.ts";
import { getSql } from "../db.ts";
import { stitchFeeRefusal } from "../pod/embroidery.ts";
import { applyMarkup } from "../pod/money.ts";
import { truncateAll } from "../../test/db.ts";
import { seenTo, server } from "../../test/msw/server.ts";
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

/** Live mode, with Printful's 380 stood in: the front, the back and the left wrist, M Black priced both ways. */
function printful380() {
  Object.assign(process.env, {
    POD_MODE: "live",
    PRINTFUL_API_KEY: "pf_test_key",
    PRINTFUL_STORE_ID: "1",
    APP_PUBLIC_URL: "https://streetroyalty.com",
  });
  const API = "https://api.printful.com/v2/catalog-products/380";
  const file = [{ type: "file" }];
  server.use(
    http.get(API, () =>
      HttpResponse.json({
        data: {
          id: 380,
          name: "Hoodie",
          type: "T-SHIRT",
          techniques: [{ key: "dtg", display_name: "DTG printing", is_default: true }, { key: "embroidery", display_name: "Embroidery" }],
          placements: [
            { placement: "front", technique: "dtg", layers: file },
            { placement: "back", technique: "dtg", layers: file, conflicting_placements: ["label_outside"] },
            { placement: "embroidery_wrist_left", technique: "embroidery", layers: file, conflicting_placements: ["sleeve_left", "sleeve_right"] },
          ],
        },
      }),
    ),
    http.get(`${API}/catalog-variants`, () =>
      HttpResponse.json({
        data: [
          {
            id: 10780,
            size: "M",
            color: "Black",
            color_code: "#080808",
            placement_dimensions: [
              { placement: "front", width: 12, height: 12 },
              { placement: "back", width: 12, height: 16 },
              { placement: "embroidery_wrist_left", width: 2, height: 3 },
            ],
          },
        ],
        paging: { total: 1 },
      }),
    ),
    http.get(`${API}/prices`, () =>
      HttpResponse.json({
        data: {
          currency: "USD",
          product: { placements: [{ id: "embroidery_wrist_left", technique_key: "embroidery", price: "3.50", discounted_price: "3.25" }] },
          variants: [{ id: 10780, techniques: [{ technique_key: "dtg", price: "30.50" }, { technique_key: "embroidery", price: "33.00" }] }],
        },
        paging: { total: 1 },
      }),
    ),
    http.get(`${API}/availability`, () => HttpResponse.json({ data: [], paging: { total: 0 } })),
  );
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

    await expect(publishDesign("ada", design.id)).rejects.toThrow(stitchFeeRefusal(2));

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

  it("refuses at the cart a printed spot saved as stitched", async () => {
    const back = await storePrintFile("ada", pngDataUrl(600, 800));
    const design = await saveDesign("ada", hoodie("front", [{ placement: "back", layers: word("B"), printFileId: back }]));
    const sql = await getSql();
    const spots = JSON.stringify([
      { placement: "front", technique: "dtg", layers: word("SR"), printFileId: back },
      { placement: "back", technique: "embroidery", layers: word("B"), printFileId: back },
    ]);
    await sql`update designs set spots_json = ${spots} where id = ${design.id}`;
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    await expect(priceCart("ada")).rejects.toThrow("Quiet hoodie has a stitched spot Printful can't make right now. Ask the maker to update the piece.");
    // And a stitched spot saved as printed, beside a printed one.
    const wrist = JSON.stringify([
      { placement: "front", technique: "dtg", layers: word("SR"), printFileId: back },
      { placement: "embroidery_wrist_left", technique: "dtg", layers: word("W"), printFileId: back },
    ]);
    await sql`update designs set spots_json = ${wrist} where id = ${design.id}`;
    await expect(priceCart("ada")).rejects.toThrow("Quiet hoodie has a stitched spot Printful can't make right now. Ask the maker to update the piece.");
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

  it("saves a front and a stitched wrist as one piece, each spot its own technique, priced with the mix charge", async () => {
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const design = await saveDesign("ada", hoodie("front", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }]));
    const again = await getDesign("ada", design.id);
    expect(again.technique).toBe("dtg");
    expect(again.spots.map((spot) => [spot.placement, spot.technique])).toEqual([
      ["front", "dtg"],
      ["embroidery_wrist_left", "embroidery"],
    ]);
    // M black is $30.50 wholesale, the wrist adds $3.57 and printing and stitching one piece $6.75, each marked up.
    const price = applyMarkup(3050, 2.2) + applyMarkup(357, 2.2) + applyMarkup(675, 2.2);
    expect(again.retailCents).toBe(price);
    // Printful's side counts it too, for the price floor and the maker's cut.
    const product = await createSandboxProvider().getProduct("hoodie-pullover");
    expect(spotExtraWholesaleCents(product, ["front", "embroidery_wrist_left"])).toBe(357 + 675);
    expect(spotExtraCents(product, ["front", "embroidery_wrist_left"])).toBe(applyMarkup(357, 2.2) + applyMarkup(675, 2.2));

    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    const priced = await priceCart("ada");
    expect(priced.lines[0]).toMatchObject({ technique: "dtg", unitCents: price });
    expect(priced.lines[0]?.files?.map((file) => [file.placement, file.technique, file.area?.widthIn, file.area?.heightIn])).toEqual([
      ["front", "dtg", 12, 12],
      ["embroidery_wrist_left", "embroidery", 2, 3],
    ]);
  });

  it("refuses at the cart a front and a left chest saved together, and still prices a front and a wrist", async () => {
    const chest = await storePrintFile("ada", pngDataUrl(600, 600));
    const design = await saveDesign("ada", hoodie("front", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: chest }]));
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    expect((await priceCart("ada")).lines).toHaveLength(1);
    // As if edited by hand: the save never lets the front and the left chest through.
    const sql = await getSql();
    const spots = JSON.stringify([
      { placement: "front", technique: "dtg", layers: word("SR"), printFileId: chest },
      { placement: "embroidery_chest_left", technique: "embroidery", layers: word("C"), printFileId: chest },
    ]);
    await sql`update designs set spots_json = ${spots} where id = ${design.id}`;
    await expect(priceCart("ada")).rejects.toThrow(
      "Quiet hoodie: Printful prints the Front or the Left chest (stitched), not both. Ask the maker to update the piece.",
    );
  });

  it("refuses a row whose hidden main spot is stitched and whose shown spots are printed, in practice and live", async () => {
    const back = await storePrintFile("ada", pngDataUrl(600, 800));
    const design = await saveDesign(
      "ada",
      hoodie("embroidery_wrist_left", [{ placement: "back", layers: word("B"), printFileId: back }]),
    );
    expect((await getDesign("ada", design.id)).technique).toBe("embroidery");
    // The wrist's art hidden: only the back prints, but the row still says embroidery.
    const sql = await getSql();
    const hidden = JSON.stringify(word("W").map((layer) => ({ ...layer, hidden: true })));
    await sql`update designs set layers_json = ${hidden} where id = ${design.id}`;
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    const refusal = "Quiet hoodie has a stitched spot Printful can't make right now. Ask the maker to update the piece.";
    await expect(priceCart("ada")).rejects.toThrow(refusal);
    printful380();
    await expect(priceCart("ada")).rejects.toThrow(refusal);
    expect(seenTo("api.printful.com").filter((call) => call.method !== "GET")).toEqual([]);
  });

  it("charges an older piece's unlisted main spot beside a stitched wrist the mix charge", async () => {
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const design = await saveDesign("ada", hoodie("front", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }]));
    const again = await getDesign("ada", design.id);
    // As if saved on a spot the hoodie no longer lists.
    const sql = await getSql();
    const spots = JSON.stringify([
      { placement: "front_large", technique: "dtg", layers: word("SR"), printFileId: again.printFileId },
      { placement: "embroidery_wrist_left", technique: "embroidery", layers: word("W"), printFileId: wrist },
    ]);
    await sql`update designs set placement = 'front_large', spots_json = ${spots} where id = ${design.id}`;
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    const priced = await priceCart("ada");
    expect(priced.lines[0]?.unitCents).toBe(applyMarkup(3050, 2.2) + applyMarkup(357, 2.2) + applyMarkup(675, 2.2));
  });

  it("still refuses a sleeve beside a wrist", async () => {
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    await expect(
      saveDesign("ada", hoodie("sleeve_left", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }])),
    ).rejects.toThrow("Printful prints the Left sleeve or the Left wrist (stitched), not both. Clear one.");
  });

  it("sends a piece of one technique with no file technique, as before", async () => {
    const back = await storePrintFile("ada", pngDataUrl(600, 800));
    const design = await saveDesign("ada", hoodie("front", [{ placement: "back", layers: word("B"), printFileId: back }]));
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    const priced = await priceCart("ada");
    expect(priced.lines[0]?.files?.map((file) => [file.placement, "technique" in file])).toEqual([
      ["front", false],
      ["back", false],
    ]);
  });

  it("refuses a printed and stitched piece live while Printful's product carries no mix charge, before any order", async () => {
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const design = await saveDesign("ada", hoodie("front", [{ placement: "embroidery_wrist_left", layers: word("W"), printFileId: wrist }]));
    // Published with its stitch file fee agreed, so only the mix stands in the way.
    await publishDesign("ada", design.id, 650);
    await addToCart("ada", design.id, "hoodie-pullover-black-m");
    printful380();
    await expect(priceCart("ada")).rejects.toThrow(
      "Quiet hoodie is printed and stitched, and Printful doesn't make that here yet. Ask the maker to update the piece.",
    );
    expect(seenTo("api.printful.com").some((call) => call.url.includes("/catalog-products/380"))).toBe(true);
    expect(seenTo("api.printful.com").filter((call) => call.method !== "GET")).toEqual([]);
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
