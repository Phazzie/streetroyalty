import { beforeEach, describe, expect, it } from "vitest";
import { storePrintFile } from "./designs.server.ts";
import { checkPhotoMockup, makePhotoMockup, photoMockupsReady } from "./photo.server.ts";
import { readStudioConfig } from "./shared.server.ts";
import type { PhotoSet, PrintfulProvider } from "../pod/printful.ts";
import type { CatalogProduct } from "../pod/types.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedCatalogPiece, seedUser } from "../../test/seed.ts";

type Sent = Parameters<PrintfulProvider["createPhotoSet"]>[0];

function fakePrintful(options: {
  set?: Partial<PhotoSet>;
  later?: Partial<PhotoSet>;
  product?: CatalogProduct | Error;
} = {}) {
  const sent: Sent[] = [];
  const asked: string[] = [];
  const provider = {
    async getProduct() {
      if (options.product instanceof Error) throw options.product;
      return options.product ?? ({ variants: [] } as unknown as CatalogProduct);
    },
    async createPhotoSet(input: Sent) {
      sent.push(input);
      return {
        taskId: "77",
        status: "completed",
        photos: [{ placement: "front", url: "https://files.cdn.printful.com/m/front.jpg" }],
        ...options.set,
      } as PhotoSet;
    },
    async getPhotoSet(taskId: string) {
      asked.push(taskId);
      return { taskId, status: "completed", photos: [], ...options.later } as PhotoSet;
    },
  } as unknown as PrintfulProvider;
  return { provider, sent, asked };
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
  process.env.APP_PUBLIC_URL = "https://streetroyalty.com";
  delete process.env.PRINTFUL_API_KEY;
});

describe("real photo mockups", () => {
  it("are ready only with a Printful key and a public address", () => {
    expect(photoMockupsReady({})).toBe(false);
    expect(photoMockupsReady({ PRINTFUL_API_KEY: "k" })).toBe(false);
    expect(photoMockupsReady({ PRINTFUL_API_KEY: "k", APP_PUBLIC_URL: "http://localhost:8080" })).toBe(false);
    expect(photoMockupsReady({ PRINTFUL_API_KEY: "k", APP_PUBLIC_URL: "https://streetroyalty.com" })).toBe(true);
    expect(readStudioConfig().photoMockups).toBe(false);
    process.env.PRINTFUL_API_KEY = "key";
    expect(readStudioConfig().photoMockups).toBe(true);
  });

  it("say so plainly when the shop has no key", async () => {
    await expect(
      makePhotoMockup("ada", { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [] }),
    ).rejects.toThrow(/Printful key/);
    await expect(checkPhotoMockup("12")).rejects.toThrow(/Printful key/);
  });

  it("send every spot of a house piece as the real Printful product and variant", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const back = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const { provider, sent } = fakePrintful({
      product: {
        variants: [
          { id: "9999", printAreas: [] },
          {
            id: "",
            printAreas: [{ placement: "front", widthIn: 12, heightIn: 16, dpi: 150 }],
          },
        ],
      } as unknown as CatalogProduct,
    });
    const result = await makePhotoMockup(
      "ada",
      {
        productId: "tee-heavy",
        variantId: "tee-heavy-black-m",
        spots: [
          { placement: "front", printFileId: front },
          { placement: "back", printFileId: back },
          // The same spot twice is sent once.
          { placement: "front", printFileId: front },
        ],
      },
      { provider },
    );
    expect(result.status).toBe("completed");
    expect(result.photos[0]?.url).toContain("printful");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.productId).toBe("586");
    expect(sent[0]?.variantId).toMatch(/^\d+$/);
    expect(sent[0]?.technique).toBe("dtg");
    expect(sent[0]?.spots.map((spot) => spot.placement)).toEqual(["front", "back"]);
    expect(sent[0]?.spots[0]?.url).toMatch(/^https:\/\/streetroyalty\.com\//);
  });

  it("take a Printful variant id as it is, and Printful's print areas when it has them", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const { provider, sent } = fakePrintful({
      product: {
        variants: [{ id: "4011", printAreas: [{ placement: "front", widthIn: 12, heightIn: 16, dpi: 150 }] }],
      } as unknown as CatalogProduct,
      set: { status: "pending", photos: [] },
    });
    const result = await makePhotoMockup(
      "ada",
      { productId: "586", variantId: "4011", spots: [{ placement: "front", printFileId: front }] },
      { provider },
    );
    expect(result).toMatchObject({ taskId: "77", status: "pending" });
    expect(sent[0]?.spots[0]?.area).toMatchObject({ widthIn: 12, heightIn: 16 });
  });

  it("shoot a piece the catalog sync found printable, on its own spots only", async () => {
    await seedCatalogPiece("71");
    const front = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const { provider, sent } = fakePrintful();
    await makePhotoMockup(
      "ada",
      { productId: "71", variantId: "4011", spots: [{ placement: "front", printFileId: front }] },
      { provider },
    );
    expect(sent[0]).toMatchObject({ productId: "71", variantId: "4011", technique: "dtg" });
    await expect(
      makePhotoMockup("ada", { productId: "71", variantId: "4011", spots: [{ placement: "back", printFileId: front }] }, { provider }),
    ).rejects.toThrow(/not on this piece/);
    await expect(
      makePhotoMockup("ada", { productId: "72", variantId: "4011", spots: [{ placement: "front", printFileId: front }] }, { provider }),
    ).rejects.toThrow(/pieces the shop can print/);
  });

  it("ask for a neck label only once Printful's product offers it", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 1800));
    const label = await storePrintFile("ada", pngDataUrl(375, 141));
    const spots = [
      { placement: "front", printFileId: front },
      { placement: "label_inside", printFileId: label },
    ];
    const unchecked = fakePrintful({
      product: { placements: [{ placement: "front" }, { placement: "back" }], variants: [] } as unknown as CatalogProduct,
    });
    await expect(
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: unchecked.provider }),
    ).rejects.toThrow(/not on this piece/);
    expect(unchecked.sent).toHaveLength(0);
    // Nor when Printful's product can't be read at all.
    const down = fakePrintful({ product: new Error("down") });
    await expect(
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: down.provider }),
    ).rejects.toThrow(/not on this piece/);

    const checked = fakePrintful({
      product: { placements: [{ placement: "front" }, { placement: "label_inside" }], variants: [] } as unknown as CatalogProduct,
    });
    await makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: checked.provider });
    expect(checked.sent[0]?.spots.map((spot) => spot.placement)).toEqual(["front", "label_inside"]);
  });

  it("ask for a stitched piece's photos as embroidery, only on stitched spots Printful offered, never mixed with print", async () => {
    const chest = await storePrintFile("ada", pngDataUrl(600, 600));
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const front = await storePrintFile("ada", pngDataUrl(1800, 1800));
    const ask = (provider: PrintfulProvider, spots: { placement: string; printFileId: string }[]) =>
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider });
    const offered = (keys: string[]) =>
      ({ placements: keys.map((placement) => ({ placement })), variants: [] }) as unknown as CatalogProduct;
    const stitched = [
      { placement: "embroidery_chest_left", printFileId: chest },
      { placement: "embroidery_wrist_left", printFileId: wrist },
    ];

    const checked = fakePrintful({ product: offered(["front", "embroidery_chest_left", "embroidery_wrist_left"]) });
    await ask(checked.provider, stitched);
    expect(checked.sent[0]).toMatchObject({ technique: "embroidery", productId: "380" });
    expect(checked.sent[0]?.spots.map((spot) => spot.placement)).toEqual(["embroidery_chest_left", "embroidery_wrist_left"]);

    // A stitched spot Printful's product didn't offer is refused.
    const unchecked = fakePrintful({ product: offered(["front", "embroidery_chest_left"]) });
    await expect(ask(unchecked.provider, stitched)).rejects.toThrow(/not on this piece/);
    // So is a stitched spot beside a printed one.
    await expect(ask(checked.provider, [{ placement: "front", printFileId: front }, stitched[0]!])).rejects.toThrow(/stitched or printed/);
    expect(unchecked.sent).toHaveLength(0);
    expect(checked.sent).toHaveLength(1);

    // The dad hat is stitched on every spot.
    const cap = fakePrintful({ product: offered(["embroidery_front"]) });
    await makePhotoMockup(
      "ada",
      { productId: "cap-dad", variantId: "cap-dad-black-one-size", spots: [{ placement: "embroidery_front", printFileId: chest }] },
      { provider: cap.provider },
    );
    expect(cap.sent[0]).toMatchObject({ technique: "embroidery", productId: "206", variantId: "7854" });
  });

  it("still ask for photos when Printful's product details do not load", async () => {
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const { provider, sent } = fakePrintful({ product: new Error("down") });
    await makePhotoMockup(
      "ada",
      { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [{ placement: "front", printFileId: front }] },
      { provider },
    );
    expect(sent[0]?.spots[0]?.area).toBeUndefined();
  });

  it("refuse anything that is not a real piece, spot or file of yours", async () => {
    const mine = await storePrintFile("ada", pngDataUrl(600, 800));
    const theirs = await storePrintFile("bo", pngDataUrl(600, 800));
    const { provider } = fakePrintful();
    const ask = (input: { productId?: string; variantId?: string; spots: unknown }) =>
      makePhotoMockup(
        "ada",
        { productId: "tee-heavy", variantId: "tee-heavy-black-m", ...input },
        { provider },
      );
    await expect(ask({ productId: "made-up", spots: [] })).rejects.toThrow(/pieces the shop can print/);
    await expect(ask({ variantId: "nope", spots: [] })).rejects.toThrow(/colour and size/);
    await expect(ask({ spots: [] })).rejects.toThrow(/Put art/);
    await expect(ask({ spots: "front" })).rejects.toThrow(/Put art/);
    await expect(ask({ spots: [{ placement: "pocket", printFileId: mine }] })).rejects.toThrow(/not on this piece/);
    await expect(ask({ spots: [{ placement: "front" }] })).rejects.toThrow(/missing its print file/);
    await expect(ask({ spots: [null] })).rejects.toThrow(/not on this piece/);
    await expect(ask({ spots: [{ placement: "front", printFileId: theirs }] })).rejects.toThrow(/not yours/);
  });

  it("refuse when Printful could not fetch the print file", async () => {
    process.env.APP_PUBLIC_URL = "http://10.0.0.5:8080";
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const { provider } = fakePrintful();
    await expect(
      makePhotoMockup(
        "ada",
        { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [{ placement: "front", printFileId: front }] },
        { provider },
      ),
    ).rejects.toThrow(/APP_PUBLIC_URL/);
  });

  it("pass on Printful's reason when it fails", async () => {
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const failed = fakePrintful({ set: { status: "failed", error: "File too small" } });
    const spots = [{ placement: "front", printFileId: front }];
    await expect(
      makePhotoMockup("ada", { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots }, { provider: failed.provider }),
    ).rejects.toThrow("File too small");
    const silent = fakePrintful({ set: { status: "failed" } });
    await expect(
      makePhotoMockup("ada", { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots }, { provider: silent.provider }),
    ).rejects.toThrow(/could not make/);
  });

  it("check on a task that was still rendering", async () => {
    const done = fakePrintful({ later: { photos: [{ placement: "back", url: "https://x/back.jpg" }] } });
    const result = await checkPhotoMockup(" 77 ", { provider: done.provider });
    expect(done.asked).toEqual(["77"]);
    expect(result.photos[0]?.placement).toBe("back");
    await expect(checkPhotoMockup("../../etc", { provider: done.provider })).rejects.toThrow(/not one of ours/);
    const failed = fakePrintful({ later: { status: "failed", error: "Nope" } });
    await expect(checkPhotoMockup("78", { provider: failed.provider })).rejects.toThrow("Nope");
    const silent = fakePrintful({ later: { status: "failed" } });
    await expect(checkPhotoMockup("79", { provider: silent.provider })).rejects.toThrow(/could not make/);
  });

  it("build a real Printful client from the key", async () => {
    process.env.PRINTFUL_API_KEY = "key";
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return new Response(JSON.stringify({ error: { message: "Unauthorized" } }), { status: 401 });
    }) as typeof fetch;
    try {
      await expect(
        makePhotoMockup("ada", {
          productId: "tee-heavy",
          variantId: "tee-heavy-black-m",
          spots: [{ placement: "front", printFileId: front }],
        }),
      ).rejects.toThrow("Unauthorized");
      expect(calls.some((url) => url.includes("/v2/mockup-tasks"))).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
