import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { FALLBACK } from "../errors.ts";
import { printfulVariantFor } from "../pod/house-blanks.ts";
import { storePrintFile } from "./designs.server.ts";
import { checkPhotoMockup, makePhotoMockup, photoMockupsReady, photoTicket } from "./photo.server.ts";
import { count } from "../ai/guard.server.ts";
import { PHOTO_BURST_MESSAGE, PHOTO_DAY_CAP, PHOTO_DAY_MESSAGE } from "./photo-limit.ts";
import { readStudioConfig } from "./shared.server.ts";
import type { PhotoSet, PrintfulProvider } from "../pod/printful.ts";
import type { CatalogProduct } from "../pod/types.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedCatalogPiece, seedUser } from "../../test/seed.ts";

type Sent = Parameters<PrintfulProvider["createPhotoSet"]>[0];

const TEE_M = printfulVariantFor("tee-heavy-black-m") ?? "";
const HOODIE_M = printfulVariantFor("hoodie-pullover-black-m") ?? "";
const CAP = printfulVariantFor("cap-dad-black-one-size") ?? "";

/** Printful's product as the photo job reads it: the spots it offers, each with a print area on every listed variant. */
function offering(keys: string[], variantIds: string[] = [TEE_M, HOODIE_M, CAP, "4011"]): CatalogProduct {
  return {
    placements: keys.map((placement) => ({ placement })),
    variants: variantIds.map((id) => ({
      id,
      printAreas: keys.map((placement) => ({ placement, widthIn: 12, heightIn: 16, dpi: 150 })),
    })),
  } as unknown as CatalogProduct;
}

function fakePrintful(options: {
  set?: Partial<PhotoSet>;
  later?: Partial<PhotoSet>;
  product?: CatalogProduct | Error;
} = {}) {
  const sent: Sent[] = [];
  const asked: string[] = [];
  const looked: string[] = [];
  const provider = {
    async getProduct(id: string) {
      looked.push(id);
      if (options.product instanceof Error) throw options.product;
      return options.product ?? offering(["front", "back"]);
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
  /** Every request this fake answered: product reads, photo jobs and status checks. */
  const calls = () => looked.length + sent.length + asked.length;
  return { provider, sent, asked, looked, calls };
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
    await expect(checkPhotoMockup("ada", { taskId: "12", ticket: photoTicket("ada", "12") })).rejects.toThrow(/Printful key/);
  });

  it("send every spot of a house piece as the real Printful product and variant", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const back = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const { provider, sent } = fakePrintful({
      product: {
        placements: [],
        variants: [
          { id: "9999", printAreas: [] },
          ...offering(["front", "back"], [TEE_M]).variants,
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
    expect(sent[0]?.spots.some((spot) => "technique" in spot)).toBe(false);
    expect(sent[0]?.spots[0]?.url).toMatch(/^https:\/\/streetroyalty\.com\//);
    expect(sent[0]?.spots.map((spot) => spot.area?.placement)).toEqual(["front", "back"]);
    expect(result.ticket).toBe(photoTicket("ada", "77"));
  });

  it("take a Printful variant id as it is, and Printful's print areas when it has them", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 2400));
    const { provider, sent } = fakePrintful({ product: offering(["front"], ["4011"]), set: { status: "pending", photos: [] } });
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
    const unchecked = fakePrintful({ product: offering(["front", "back"]) });
    await expect(
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: unchecked.provider }),
    ).rejects.toThrow(/not on this piece/);
    expect(unchecked.sent).toHaveLength(0);
    // Nor when Printful's product can't be read at all.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const down = fakePrintful({ product: new Error("down") });
    await expect(
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: down.provider }),
    ).rejects.toThrow(FALLBACK.photos);
    expect(down.sent).toHaveLength(0);

    const checked = fakePrintful({ product: offering(["front", "label_inside"]) });
    await makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: checked.provider });
    expect(checked.sent[0]?.spots.map((spot) => spot.placement)).toEqual(["front", "label_inside"]);
  });

  it("ask for a stitched piece's photos as embroidery, only on stitched spots Printful offered", async () => {
    const chest = await storePrintFile("ada", pngDataUrl(600, 600));
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const front = await storePrintFile("ada", pngDataUrl(1800, 1800));
    const ask = (provider: PrintfulProvider, spots: { placement: string; printFileId: string }[]) =>
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider });
    const offered = (keys: string[]) => offering(keys);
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
    // A stitched spot beside a printed one, before mixing is on: not yet in practice mode, and
    // live as before, both before Printful is asked anything.
    const mixed = [{ placement: "front", printFileId: front }, stitched[1]!];
    const looked = checked.looked.length;
    await expect(ask(checked.provider, mixed)).rejects.toThrow("Real photos of a printed and stitched piece aren't ready yet.");
    process.env.POD_MODE = "live";
    try {
      await expect(ask(checked.provider, mixed)).rejects.toThrow("Printful makes a piece stitched or printed, not both. Clear one.");
    } finally {
      process.env.POD_MODE = "sandbox";
    }
    expect(checked.looked).toHaveLength(looked);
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

  it("ask for a printed and stitched piece's photos with each spot's own technique, once mixing is on, on a product with the mix charge", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 1800));
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const spots = [
      { placement: "front", printFileId: front },
      { placement: "embroidery_wrist_left", printFileId: wrist },
    ];
    const ask = (provider: PrintfulProvider) =>
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider, mixed: true });
    // Mixing on, but Printful's product carries no mix charge: still refused.
    const uncharged = fakePrintful({ product: offering(["front", "embroidery_wrist_left"]) });
    await expect(ask(uncharged.provider)).rejects.toThrow("Real photos of a printed and stitched piece aren't ready yet.");
    expect(uncharged.sent).toHaveLength(0);
    const { provider, sent } = fakePrintful({
      product: { ...offering(["front", "embroidery_wrist_left"]), mixedExtraWholesaleCents: 675 },
    });
    await ask(provider);
    expect(sent[0]?.technique).toBe("dtg");
    expect(sent[0]?.spots.map((spot) => [spot.placement, spot.technique])).toEqual([
      ["front", "dtg"],
      ["embroidery_wrist_left", "embroidery"],
    ]);
  });

  it("send nothing, and log why, when Printful's product details do not load", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const { provider, sent } = fakePrintful({ product: new Error("socket hang up") });
    const failure = await makePhotoMockup(
      "ada",
      { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [{ placement: "front", printFileId: front }] },
      { provider },
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: "PublicError", message: FALLBACK.photos, status: 503 });
    expect(sent).toHaveLength(0);
    expect(logged.mock.calls.filter(([what]) => what === "photo mockup: product")).toEqual([
      ["photo mockup: product", { printfulId: "586", message: "socket hang up" }],
    ]);
  });

  it("send nothing when a spot has no print area on that size and colour", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const back = await storePrintFile("ada", pngDataUrl(600, 800));
    const { provider, sent } = fakePrintful({ product: offering(["front"]) });
    await expect(
      makePhotoMockup(
        "ada",
        {
          productId: "tee-heavy",
          variantId: "tee-heavy-black-m",
          spots: [
            { placement: "front", printFileId: front },
            { placement: "back", printFileId: back },
          ],
        },
        { provider },
      ),
    ).rejects.toMatchObject({ message: FALLBACK.photos, status: 503 });
    expect(sent).toHaveLength(0);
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
    const poll = (provider: PrintfulProvider, taskId: string) =>
      checkPhotoMockup("ada", { taskId, ticket: photoTicket("ada", taskId.trim()) }, { provider });
    const done = fakePrintful({ later: { photos: [{ placement: "back", url: "https://x/back.jpg" }] } });
    const result = await poll(done.provider, " 77 ");
    expect(done.asked).toEqual(["77"]);
    expect(result.photos[0]?.placement).toBe("back");
    expect(result.ticket).toBe(photoTicket("ada", "77"));
    await expect(poll(done.provider, "../../etc")).rejects.toThrow(FALLBACK.photos);
    const failed = fakePrintful({ later: { status: "failed", error: "Nope" } });
    await expect(poll(failed.provider, "78")).rejects.toThrow("Nope");
    const silent = fakePrintful({ later: { status: "failed" } });
    await expect(poll(silent.provider, "79")).rejects.toThrow(/could not make/);
  });

  it("build a real Printful client from the key", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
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
      ).rejects.toThrow(FALLBACK.photos);
      // Printful turned the product read away, so no photo job went out.
      expect(calls.some((url) => url.includes("/v2/catalog-products/586"))).toBe(true);
      expect(calls.some((url) => url.includes("/v2/mockup-tasks"))).toBe(false);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("the photo caps", () => {
  const MORNING = Date.parse("2026-12-12T08:00:00Z");
  const at = (minute: number, second = 0) => new Date(MORNING + minute * 60_000 + second * 1000);

  async function usageRows(): Promise<number> {
    const sql = await getSql();
    const rows = await sql<{ n: number }>`select count(*)::int as n from ai_usage`;
    return rows[0]?.n ?? 0;
  }

  async function shooter(userId = "ada") {
    const front = await storePrintFile(userId, pngDataUrl(600, 800));
    const printer = fakePrintful();
    const shoot = (when: Date) =>
      makePhotoMockup(
        userId,
        { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [{ placement: "front", printFileId: front }] },
        { provider: printer.provider, at: when },
      );
    return { printer, shoot };
  }

  it("stops one account at 30 photo jobs a day, before anything reaches Printful", async () => {
    const { printer, shoot } = await shooter();
    for (let n = 0; n < 30; n += 1) await shoot(at(n));
    expect(printer.sent).toHaveLength(30);
    const calls = printer.calls();
    const refused = await shoot(at(30)).catch((error: unknown) => error);
    expect(refused).toMatchObject({ name: "PublicError", message: PHOTO_DAY_MESSAGE, status: 429 });
    expect(printer.calls()).toBe(calls);
    // Another account has its own 30.
    const other = await shooter("bo");
    await expect(other.shoot(at(31))).resolves.toMatchObject({ status: "completed" });
  });

  it("stops a fourth job inside one minute, and lets the next minute through", async () => {
    const { printer, shoot } = await shooter();
    await shoot(at(0, 1));
    await shoot(at(0, 20));
    await shoot(at(0, 40));
    await expect(shoot(at(0, 59))).rejects.toMatchObject({ message: PHOTO_BURST_MESSAGE, status: 429 });
    expect(printer.sent).toHaveLength(3);
    await expect(shoot(at(1, 2))).resolves.toMatchObject({ status: "completed" });
    expect(printer.sent).toHaveLength(4);
  });

  it("lets six jobs a minute through for the whole site", async () => {
    await seedUser("cy");
    const people = await Promise.all(["ada", "bo", "cy"].map((id) => shooter(id)));
    for (const person of people.slice(0, 2)) for (let n = 0; n < 3; n += 1) await person.shoot(at(5, n));
    await expect(people[2]!.shoot(at(5, 30))).rejects.toMatchObject({ message: FALLBACK.photos, status: 429 });
    expect(people[2]!.printer.calls()).toBe(0);
    await expect(people[2]!.shoot(at(6))).resolves.toMatchObject({ status: "completed" });
  });

  it("lets an account past its day use none of the site's minute", async () => {
    await seedUser("cy");
    // Ada and Bo have both had their 30 today.
    for (const id of ["ada", "bo"]) for (let n = 0; n < 30; n += 1) await count("photo", PHOTO_DAY_CAP, id, { at: at(0) });
    const people = await Promise.all(["ada", "bo", "cy"].map((id) => shooter(id)));
    for (const person of people.slice(0, 2)) {
      for (let n = 0; n < 3; n += 1) await expect(person.shoot(at(9, n))).rejects.toMatchObject({ message: PHOTO_DAY_MESSAGE });
    }
    await expect(people[2]!.shoot(at(9, 30))).resolves.toMatchObject({ status: "completed" });
  });

  it("does not count a request that fails its own checks", async () => {
    const { printer } = await shooter();
    const ask = (input: { variantId?: string; spots: unknown }) =>
      makePhotoMockup("ada", { productId: "tee-heavy", variantId: "tee-heavy-black-m", ...input }, { provider: printer.provider });
    await expect(ask({ spots: [] })).rejects.toThrow(/Put art/);
    await expect(ask({ variantId: "nope", spots: [{ placement: "front", printFileId: "x" }] })).rejects.toThrow(/colour and size/);
    await expect(ask({ spots: [{ placement: "pocket", printFileId: "x" }] })).rejects.toThrow(/not on this piece/);
    expect(await usageRows()).toBe(0);
    expect(printer.calls()).toBe(0);
  });

  it("does not count a printed and stitched request refused for want of the mix charge", async () => {
    const front = await storePrintFile("ada", pngDataUrl(1800, 1800));
    const wrist = await storePrintFile("ada", pngDataUrl(300, 450));
    const spots = [
      { placement: "front", printFileId: front },
      { placement: "embroidery_wrist_left", printFileId: wrist },
    ];
    const uncharged = fakePrintful({ product: offering(["front", "embroidery_wrist_left"]) });
    await expect(
      makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: uncharged.provider, mixed: true, at: at(5) }),
    ).rejects.toThrow("Real photos of a printed and stitched piece aren't ready yet.");
    expect(uncharged.sent).toHaveLength(0);
    expect(await usageRows()).toBe(0);
    // With the charge it is counted once, and Printful's product is read once.
    const charged = fakePrintful({ product: { ...offering(["front", "embroidery_wrist_left"]), mixedExtraWholesaleCents: 675 } });
    await makePhotoMockup("ada", { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m", spots }, { provider: charged.provider, mixed: true, at: at(6) });
    expect(charged.looked).toHaveLength(1);
    expect(charged.sent).toHaveLength(1);
    expect(await usageRows()).toBeGreaterThan(0);
  });

  it("refuses when the counts can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { printer, shoot } = await shooter();
    const sql = await getSql();
    await sql`alter table ai_usage rename to ai_usage_away`;
    try {
      await expect(shoot(at(0))).rejects.toMatchObject({ message: FALLBACK.photos });
    } finally {
      await sql`alter table ai_usage_away rename to ai_usage`;
    }
    expect(printer.calls()).toBe(0);
  });
});

describe("checking on a photo job", () => {
  async function pendingJob() {
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const printer = fakePrintful({ set: { status: "pending", photos: [] } });
    const job = await makePhotoMockup(
      "ada",
      { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [{ placement: "front", printFileId: front }] },
      { provider: printer.provider },
    );
    return { printer, job };
  }

  it("answers only the person who asked, for the job they asked about", async () => {
    const { printer, job } = await pendingJob();
    expect(job.ticket).toMatch(/^\d+\.[0-9a-f]{64}$/);
    const refused = (userId: string, data: { taskId: string; ticket?: string }) =>
      checkPhotoMockup(userId, data, { provider: printer.provider }).catch((error: unknown) => error);
    expect(await refused("bo", { taskId: job.taskId, ticket: job.ticket })).toMatchObject({
      name: "PublicError",
      message: FALLBACK.photos,
      status: 404,
    });
    expect(await refused("ada", { taskId: job.taskId })).toMatchObject({ status: 404 });
    expect(await refused("ada", { taskId: job.taskId, ticket: "" })).toMatchObject({ status: 404 });
    expect(await refused("ada", { taskId: "78", ticket: job.ticket })).toMatchObject({ status: 404 });
    expect(await refused("ada", { taskId: job.taskId, ticket: job.ticket.toUpperCase() })).toMatchObject({ status: 404 });
    expect(printer.asked).toEqual([]);

    const answer = await checkPhotoMockup("ada", { taskId: job.taskId, ticket: job.ticket }, { provider: printer.provider });
    expect(answer).toMatchObject({ taskId: "77", status: "completed", ticket: job.ticket });
    expect(printer.asked).toEqual(["77"]);
  });

  it("answers 30 checks a minute for one person", async () => {
    const { printer, job } = await pendingJob();
    const minute = new Date("2026-12-12T09:15:00Z");
    const ticket = photoTicket("ada", job.taskId, minute);
    const poll = (when: Date) => checkPhotoMockup("ada", { taskId: job.taskId, ticket }, { provider: printer.provider, at: when });
    for (let n = 0; n < 30; n += 1) await poll(minute);
    await expect(poll(minute)).rejects.toMatchObject({ message: PHOTO_BURST_MESSAGE, status: 429 });
    expect(printer.asked).toHaveLength(30);
    await expect(poll(new Date("2026-12-12T09:16:00Z"))).resolves.toMatchObject({ status: "completed" });
  });

  it("answers 40 checks a minute for the whole site", async () => {
    const printer = fakePrintful();
    const minute = new Date("2026-12-12T09:15:00Z");
    const poll = (userId: string) =>
      checkPhotoMockup(userId, { taskId: "77", ticket: photoTicket(userId, "77", minute) }, { provider: printer.provider, at: minute });
    for (let n = 0; n < 30; n += 1) await poll("ada");
    for (let n = 0; n < 10; n += 1) await poll("bo");
    await expect(poll("bo")).rejects.toMatchObject({ message: FALLBACK.photos, status: 429 });
    expect(printer.asked).toHaveLength(40);
  });

  it("refuses a ticket more than two hours old, or one from a later hour", async () => {
    const front = await storePrintFile("ada", pngDataUrl(600, 800));
    const printer = fakePrintful({ set: { status: "pending", photos: [] } });
    const issued = new Date("2026-12-12T08:10:00Z");
    const job = await makePhotoMockup(
      "ada",
      { productId: "tee-heavy", variantId: "tee-heavy-black-m", spots: [{ placement: "front", printFileId: front }] },
      { provider: printer.provider, at: issued },
    );
    const poll = (when: string, ticket = job.ticket) =>
      checkPhotoMockup("ada", { taskId: job.taskId, ticket }, { provider: printer.provider, at: new Date(when) });
    await expect(poll("2026-12-12T08:10:05Z")).resolves.toMatchObject({ status: "completed" });
    await expect(poll("2026-12-12T09:59:59Z")).resolves.toMatchObject({ status: "completed" });
    await expect(poll("2026-12-12T10:00:00Z")).rejects.toMatchObject({ message: FALLBACK.photos, status: 404 });
    // A ticket can't be stretched by naming a later hour: the hour is inside the hash.
    const [, hash] = job.ticket.split(".");
    const moved = `${Number(job.ticket.split(".")[0]) + 2}.${hash}`;
    await expect(poll("2026-12-12T10:00:00Z", moved)).rejects.toMatchObject({ status: 404 });
    // Nor issued for an hour that hasn't come yet.
    await expect(poll("2026-12-12T08:30:00Z", photoTicket("ada", job.taskId, new Date("2026-12-12T09:05:00Z")))).rejects.toMatchObject({ status: 404 });
    expect(printer.asked).toHaveLength(2);
  });
});
