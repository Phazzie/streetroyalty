import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const claude = vi.hoisted(() => ({
  ready: true,
  answer: null as string | null,
  asked: [] as unknown[],
}));
const guard = vi.hoisted(() => ({ verdict: "ok" as "ok" | "limit" | "unavailable" }));

vi.mock("../ai/claude.server.ts", () => ({
  claudeReady: () => claude.ready,
  askClaude: async (ask: unknown) => {
    claude.asked.push(ask);
    return claude.answer == null ? null : { text: claude.answer, microUsd: 10 };
  },
}));
vi.mock("../ai/guard.server.ts", () => ({
  admit: async () => guard.verdict,
  remaining: async () => 7,
}));

const { getSql } = await import("../db.ts");
const { ensureProfile, makerPage } = await import("../social/makers.server.ts");
const { truncateAll } = await import("../../test/db.ts");
const { seedDesign, seedUser } = await import("../../test/seed.ts");
const { describeStore, myStore, saveLook } = await import("./my-store.server.ts");
const { DEFAULT_LOOK } = await import("./look.ts");

/** The shop at a handle that has not moved. */
async function shopAt(viewerId: string | null, handle: string) {
  const page = await makerPage(viewerId, handle);
  if ("moved" in page) throw new Error(`${handle} moved to ${page.moved}`);
  return page;
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
  claude.ready = true;
  claude.answer = null;
  claude.asked = [];
  guard.verdict = "ok";
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the Your store page", () => {
  it("opens with the plain look, the owner's pieces and their prices", async () => {
    const piece = await seedDesign("ada", { published: true });
    await seedDesign("ada"); // a draft stays off the list
    const store = await myStore("ada");
    expect(store).toMatchObject({
      kind: "designer",
      look: DEFAULT_LOOK,
      rules: { houseBps: 0, minKeepCents: 0 },
    });
    expect(store.pieces).toHaveLength(1);
    expect(store.pieces[0]).toMatchObject({
      id: piece.id,
      priceCents: 4400,
      siteCents: 4400,
      floorCents: 2200,
      makingCents: 1975,
    });
    expect(store.earnings).toMatchObject({ owedCents: 0, piecesSold: 0 });
  });

  it("hands the price box the card fee in use and the floor it makes", async () => {
    expect((await myStore("ada")).rules.fees).toEqual({
      cardFeeBps: 290,
      cardFeeFixedCents: 30,
      shippingAllowanceCents: 2500,
    });
    await seedDesign("ada", { published: true });
    vi.stubEnv("MONEY_CARD_FEE_PERCENT", "10");
    vi.stubEnv("MONEY_SHIPPING_ALLOWANCE_CENTS", "5000");
    const store = await myStore("ada");
    expect(store.rules.fees).toEqual({
      cardFeeBps: 1000,
      cardFeeFixedCents: 30,
      shippingAllowanceCents: 5000,
    });
    expect(store.pieces[0]?.floorCents).toBeGreaterThan(1800);
  });

  it("saves a look, keeping only the owner's own pieces in the window", async () => {
    const mine = await seedDesign("ada", { published: true });
    const theirs = await seedDesign("bo", { published: true });
    const saved = await saveLook("ada", {
      ground: "wine",
      accent: "#ff5a6a",
      font: "serif",
      awning: "accent",
      banner: "Church at ten. Traffic at two.",
      lead: [mine.id, theirs.id],
    });
    expect(saved).toMatchObject({ ground: "wine", font: "serif", lead: [mine.id] });
    expect((await myStore("ada")).look).toEqual(saved);
    expect((await myStore("bo")).look).toEqual(DEFAULT_LOOK);
  });

  it("dresses only that maker's public page", async () => {
    await seedDesign("ada", { published: true });
    await seedDesign("bo", { published: true });
    await saveLook("ada", { ground: "bone", banner: "A glimpse." });
    const ada = await ensureProfile("ada");
    const bo = await ensureProfile("bo");
    expect((await shopAt(null, ada.handle)).look).toMatchObject({
      ground: "bone",
      banner: "A glimpse.",
    });
    expect((await shopAt(null, bo.handle)).look).toEqual(DEFAULT_LOOK);
  });

  it("drops a window piece that later leaves the rack", async () => {
    const piece = await seedDesign("ada", { published: true });
    await saveLook("ada", { lead: [piece.id] });
    const sql = await getSql();
    await sql`update designs set status = 'draft' where id = ${piece.id}`;
    const ada = await ensureProfile("ada");
    expect((await shopAt(null, ada.handle)).look.lead).toEqual([]);
  });
});

describe("describe your store", () => {
  it("turns Claude's answer into a look from the menu, and saves nothing", async () => {
    claude.answer =
      '{"ground":"night","accent":"#e0182d","font":"narrow","awning":"plain","banner":"Same woman at 2 a.m."}';
    const result = await describeStore("ada", {
      description: "hood and classy, red only where it counts",
      current: { logo: null, lead: [] },
    });
    expect(result).toMatchObject({
      ok: true,
      textLeft: 7,
      look: { ground: "night", font: "narrow", awning: "plain", banner: "Same woman at 2 a.m." },
    });
    expect((await myStore("ada")).look).toEqual(DEFAULT_LOOK);
    expect(JSON.stringify(claude.asked[0])).toContain("hood and classy");
  });

  it("says so when Claude is off, the day's asks are spent, or the answer isn't a look", async () => {
    claude.ready = false;
    expect(await describeStore("ada", { description: "dark and quiet" })).toEqual({
      ok: false,
      kind: "unavailable",
    });
    claude.ready = true;
    guard.verdict = "limit";
    expect(await describeStore("ada", { description: "dark and quiet" })).toEqual({
      ok: false,
      kind: "limit",
    });
    guard.verdict = "ok";
    claude.answer = "I'd rather not.";
    expect(await describeStore("ada", { description: "dark and quiet" })).toEqual({
      ok: false,
      kind: "missed",
    });
  });

  it("needs a few words first", async () => {
    await expect(describeStore("ada", { description: " " })).rejects.toThrow(/few words/);
    expect(claude.asked).toHaveLength(0);
  });
});
