import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { addToCart, listCart } from "../studio/cart.server.ts";
import { listDesigns, listShop } from "../studio/designs.server.ts";
import { listShelf } from "./activity.server.ts";
import { fileReport, listReports } from "./reports.server.ts";
import { truncateAll } from "../../test/db.ts";
import { TEE, seedDesign, seedUser } from "../../test/seed.ts";

/**
 * Every list carries a link to each picture, never the picture (7.12c). A kept Printful photo
 * is a data URL of up to ~1.87M characters; three in one answer would pass Vercel's 4.5MB.
 */

const BOSS_EMAIL = "boss@example.com";
/** A 1,350,000-byte JPEG copied on save, as the studio keeps a Printful photo. */
const BIG = `data:image/jpeg;base64,${Buffer.alloc(1_350_000, 7).toString("base64")}`;

async function setMockup(id: string, mockup: string | null) {
  const sql = await getSql();
  await sql`update designs set mockup_url = ${mockup} where id = ${id}`;
}

async function address(id: string): Promise<string> {
  const sql = await getSql();
  const rows = await sql<{ updated_at: string }>`select updated_at from designs where id = ${id}`;
  return `/api/pieces/${id}/picture?v=${new Date(rows[0]!.updated_at).getTime()}`;
}

async function takeDown(id: string) {
  const sql = await getSql();
  await sql`update designs set status = 'draft', updated_at = now() where id = ${id}`;
}

/** Every query the database runs while `run` does, by its text, and what `run` returned. */
async function watched<T>(run: () => Promise<T>): Promise<{ result: T; queries: string[] }> {
  await getSql();
  const pg = await (globalThis as { __pgliteInstance__?: Promise<{ query: (...args: unknown[]) => unknown }> })
    .__pgliteInstance__;
  if (!pg) throw new Error("These checks read PGlite's queries.");
  const spy = vi.spyOn(pg, "query");
  try {
    const result = await run();
    return { result, queries: spy.mock.calls.map((call) => String(call[0])) };
  } finally {
    spy.mockRestore();
  }
}

/** The one way a list may name mockup_url: the marker in place of a data URL. */
const MARKER = /case when left\((?:d\.)?mockup_url, 5\) = \$\d+ then \$\d+ else (?:d\.)?mockup_url end\s+as mockup_url/g;

/** No query selects a whole picture: every mockup_url is inside the marker, and nothing selects `*`. */
/**
 * No whole picture, and no `select *`. Lists other than the cart (which prices from the
 * layers and spots) also leave out the big JSON columns, where layers can hold artwork.
 */
function expectNoPictureSelected(queries: string[], { pricing = false } = {}) {
  const designReads = queries.filter((text) => /from designs|join designs/i.test(text));
  expect(designReads.length).toBeGreaterThan(0);
  for (const text of designReads) {
    expect(text.replace(MARKER, "")).not.toMatch(/mockup_url/);
    expect(text).not.toMatch(/select\s+\*|\bd\.\*/i);
    if (!pricing) expect(text).not.toMatch(/layers_json|spots_json|garment_json/);
  }
}

beforeEach(async () => {
  await truncateAll();
  for (const user of ["ada", "bo", "cy"]) await seedUser(user);
  await seedUser("boss", BOSS_EMAIL);
  process.env.STUDIO_ADMIN_EMAILS = BOSS_EMAIL;
});

it("starts from a picture bigger than 1.8M characters", () => {
  expect(BIG.length).toBeGreaterThan(1_800_000);
});

describe("the crowned shelf (listShelf)", () => {
  it("links a kept photo by its address and selects only the marker", async () => {
    const piece = await seedDesign("bo", { title: "Loud", published: true });
    await setMockup(piece.id, BIG);
    const sql = await getSql();
    await sql`insert into crowns (user_id, design_id) values ('ada', ${piece.id})`;
    const { result, queries } = await watched(() => listShelf("ada"));
    expect(result.map((item) => item.mockupUrl)).toEqual([await address(piece.id)]);
    expect(JSON.stringify(result)).not.toContain("data:");
    expectNoPictureSelected(queries);
  });
});

describe("a designer's own pieces (listDesigns, /gallery)", () => {
  it("links a draft and a published piece, and passes an https link and no picture through", async () => {
    const draft = await seedDesign("ada", { title: "Draft" });
    const published = await seedDesign("ada", { title: "Out", published: true });
    const old = await seedDesign("ada", { title: "Old link" });
    const bare = await seedDesign("ada", { title: "Bare" });
    await setMockup(draft.id, BIG);
    await setMockup(published.id, BIG);
    await setMockup(old.id, "https://files.cdn.printful.com/m.png");
    await setMockup(bare.id, null);
    const { result, queries } = await watched(() => listDesigns("ada"));
    const byTitle = Object.fromEntries(result.map((item) => [item.title, item.mockupUrl]));
    expect(byTitle).toEqual({
      Draft: await address(draft.id),
      Out: await address(published.id),
      "Old link": "https://files.cdn.printful.com/m.png",
      Bare: null,
    });
    expect(JSON.stringify(result)).not.toContain("data:");
    expectNoPictureSelected(queries);
    // The summary is otherwise whole.
    expect(result.find((item) => item.title === "Out")).toMatchObject({
      status: "published",
      productId: TEE.productId,
      variantId: TEE.variantId,
      placement: "front",
      retailCents: expect.any(Number),
      tags: [],
    });
  });
});

describe("the shop list (listShop)", () => {
  it("links each published piece's kept photo and leaves drafts out", async () => {
    const piece = await seedDesign("ada", { title: "Out", published: true });
    const draft = await seedDesign("bo", { title: "Draft" });
    await setMockup(piece.id, BIG);
    await setMockup(draft.id, BIG);
    const { result, queries } = await watched(() => listShop());
    expect(result.map((item) => [item.title, item.mockupUrl])).toEqual([["Out", await address(piece.id)]]);
    expect(JSON.stringify(result)).not.toContain("data:");
    expectNoPictureSelected(queries);
  });
});

describe("the cart (listCart)", () => {
  it("carries three kept photos in well under 50KB: the shopper's own draft and two published pieces", async () => {
    const own = await seedDesign("ada", { title: "Mine" });
    const first = await seedDesign("bo", { title: "Bo's", published: true });
    const second = await seedDesign("cy", { title: "Cy's", published: true });
    for (const piece of [own, first, second]) {
      await setMockup(piece.id, BIG);
      await addToCart("ada", piece.id, TEE.variantId);
    }
    const { result, queries } = await watched(() => listCart("ada"));
    expect(result.map((line) => [line.title, line.mockupUrl, line.forSale])).toEqual([
      ["Mine", await address(own.id), true],
      ["Bo's", await address(first.id), true],
      ["Cy's", await address(second.id), true],
    ]);
    const answer = JSON.stringify(result);
    expect(answer).not.toContain("data:");
    expect(answer.length).toBeLessThan(50_000);
    expectNoPictureSelected(queries, { pricing: true });
  });

  it("shows no picture for a piece taken down since it was bagged", async () => {
    const piece = await seedDesign("bo", { title: "Gone", published: true });
    await setMockup(piece.id, BIG);
    await addToCart("ada", piece.id, TEE.variantId);
    await takeDown(piece.id);
    const [line] = await listCart("ada");
    expect(line).toMatchObject({ title: "Gone", forSale: false, mockupUrl: null });
    // Its maker still sees it in their own bag.
    await addToCart("bo", piece.id, TEE.variantId);
    expect((await listCart("bo"))[0]).toMatchObject({ forSale: true, mockupUrl: await address(piece.id) });
  });
});

describe("the report queue (listReports)", () => {
  it("links the reported piece's kept photo, even once it is off the rack", async () => {
    const piece = await seedDesign("ada", { title: "Loud", published: true });
    await setMockup(piece.id, BIG);
    await fileReport("bo", { kind: "piece", slug: piece.slug, reason: "stolen" });
    await takeDown(piece.id);
    const { result, queries } = await watched(() => listReports("boss"));
    expect(result.groups[0]?.piece).toMatchObject({ onRack: false, mockupUrl: await address(piece.id) });
    expect(JSON.stringify(result)).not.toContain("data:");
    expectNoPictureSelected(queries);
  });
});
