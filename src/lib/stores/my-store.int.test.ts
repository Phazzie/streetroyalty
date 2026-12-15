import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const claude = vi.hoisted(() => ({
  ready: true,
  answer: null as string | null,
  billed: true,
  asked: [] as unknown[],
}));
const guard = vi.hoisted(() => ({
  verdict: "ok" as "ok" | "limit" | "unavailable",
  giveBack: vi.fn(),
  admitAt: undefined as Date | undefined,
}));

vi.mock("../ai/claude.server.ts", () => ({
  claudeReady: () => claude.ready,
  askClaude: async (ask: unknown) => {
    claude.asked.push(ask);
    return claude.answer == null ? null : { text: claude.answer, microUsd: 10 };
  },
  askClaudeTry: async (ask: unknown) => {
    claude.asked.push(ask);
    return {
      answer: claude.answer == null ? null : { text: claude.answer, microUsd: 10 },
      billed: claude.billed,
      stop: null,
    };
  },
}));
vi.mock("../ai/guard.server.ts", () => ({
  admit: async (_kind: string, _userId?: string, at?: Date) => {
    guard.admitAt = at;
    return guard.verdict;
  },
  remaining: async () => 7,
  giveBack: guard.giveBack,
}));

/** Counts catalog reads per product, and can make one product's read fail. */
const catalog = vi.hoisted(() => ({ reads: [] as string[], broken: null as string | null }));
vi.mock("../pod/index.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../pod/index.ts")>();
  return {
    ...actual,
    getPodProvider: (...args: Parameters<typeof actual.getPodProvider>) => {
      const provider = actual.getPodProvider(...args);
      return {
        ...provider,
        getProduct: async (id: string) => {
          catalog.reads.push(id);
          if (id === catalog.broken) throw new Error("catalog down");
          return provider.getProduct(id);
        },
      };
    },
  };
});

const { getSql } = await import("../db.ts");
const { ensureProfile, makerPage } = await import("../social/makers.server.ts");
const { truncateAll } = await import("../../test/db.ts");
const { seedDesign, seedUser } = await import("../../test/seed.ts");
const { describeStore, myRows, myStore, saveLook } = await import("./my-store.server.ts");
const { DEFAULT_LOOK } = await import("./look.ts");
const { brandChoices } = await import("../brand/brand-choices.server.ts");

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
  claude.billed = true;
  claude.asked = [];
  guard.verdict = "ok";
  guard.giveBack.mockReset();
  catalog.reads = [];
  catalog.broken = null;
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

describe("the store's pieces", () => {
  const HOODIE = { productId: "hoodie-pullover", variantId: "hoodie-pullover-black-m" };

  it("reads the catalog once per product, not once per piece", async () => {
    for (let index = 0; index < 6; index += 1)
      await seedDesign("ada", { published: true, title: `Tee ${index}` });
    for (let index = 0; index < 4; index += 1)
      await seedDesign("ada", { published: true, title: `Hood ${index}`, ...HOODIE });
    // The page also reads every house piece for the brand choices, once per ten minutes. Warm
    // that first, so the count is the pieces' own reads whichever test runs first.
    await brandChoices();
    catalog.reads = [];
    const { pieces } = await myStore("ada");
    expect(pieces).toHaveLength(10);
    expect(catalog.reads.sort()).toEqual(["hoodie-pullover", "tee-heavy"]);
    expect(pieces.every((piece) => piece.priceCents !== null)).toBe(true);
  });

  it("logs a product that can't be read once and leaves only its pieces unpriced", async () => {
    for (let index = 0; index < 3; index += 1)
      await seedDesign("ada", { published: true, title: `Tee ${index}` });
    for (let index = 0; index < 2; index += 1)
      await seedDesign("ada", { published: true, title: `Hood ${index}`, ...HOODIE });
    catalog.broken = "hoodie-pullover";
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { pieces } = await myStore("ada");
      const hoods = pieces.filter((piece) => piece.title.startsWith("Hood"));
      const tees = pieces.filter((piece) => piece.title.startsWith("Tee"));
      expect(hoods.map((piece) => piece.priceCents)).toEqual([null, null]);
      expect(hoods.every((piece) => piece.floorCents === null && piece.siteCents === null)).toBe(true);
      expect(tees.every((piece) => piece.priceCents === 4400)).toBe(true);
      const logged = errors.mock.calls.filter(([label]) => label === "store prices");
      expect(logged).toEqual([["store prices", { lookup: "hoodie-pullover", message: "catalog down" }]]);
    } finally {
      errors.mockRestore();
    }
  });

  it("links each picture by its own address instead of carrying it", async () => {
    const drawn = await seedDesign("ada", { published: true });
    const linked = await seedDesign("ada", { published: true, title: "Linked" });
    const sql = await getSql();
    await sql`update designs set mockup_url = 'https://files.cdn.printful.com/m.png' where id = ${linked.id}`;
    const { pieces } = await myStore("ada");
    const byId = new Map(pieces.map((piece) => [piece.id, piece.mockupUrl]));
    expect(byId.get(drawn.id)).toMatch(new RegExp(`^/api/pieces/${drawn.id}/picture\\?v=\\d+$`));
    expect(byId.get(linked.id)).toBe("https://files.cdn.printful.com/m.png");
  });

  it("leaves a piece it can't price blank and still opens the page", async () => {
    const good = await seedDesign("ada", { published: true, title: "Good" });
    const old = await seedDesign("ada", { published: true, title: "Old rules" });
    const sql = await getSql();
    await sql`update designs set layers_json = '[]', spots_json = null where id = ${old.id}`;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { pieces } = await myStore("ada");
      const byId = new Map(pieces.map((piece) => [piece.id, piece]));
      expect(byId.get(good.id)?.priceCents).toBe(4400);
      expect(byId.get(old.id)).toMatchObject({ priceCents: null, siteCents: null, floorCents: null });
      const logged = errors.mock.calls.filter(([label]) => label === "store prices");
      expect(logged).toHaveLength(1);
      expect(logged[0]?.[1]).toMatchObject({ id: old.id });
    } finally {
      errors.mockRestore();
    }
  });

  it("never reads a stored picture back out of the database", async () => {
    const piece = await seedDesign("ada", { published: true });
    const huge = `data:image/png;base64,${"A".repeat(400_000)}`;
    const sql = await getSql();
    await sql`update designs set mockup_url = ${huge} where id = ${piece.id}`;
    // The query itself carries only the marker, not the picture.
    const rows = await myRows(sql, "ada");
    expect(rows.map((row) => row.mockup_url)).toEqual(["data:"]);
    const store = await myStore("ada");
    const json = JSON.stringify(store);
    expect(json).not.toContain("AAAAAAAAAAAAAAAA");
    expect(json.length).toBeLessThan(100_000);
    expect(store.pieces[0]?.mockupUrl).toMatch(/^\/api\/pieces\//);
  });

  it("lists at most 200 pieces, newest first", async () => {
    const first = await seedDesign("ada", { published: true, title: "Oldest" });
    const sql = await getSql();
    await sql`
      insert into designs (id, user_id, title, slug, status, product_id, product_name, product_type,
        variant_id, variant_label, color_name, color_hex, size_label, placement, technique,
        layers_json, mockup_url, retail_cents, currency, updated_at)
      select 'copy-' || n, src.user_id, 'Copy', 'copy-' || n, src.status, src.product_id,
        src.product_name, src.product_type, src.variant_id, src.variant_label, src.color_name,
        src.color_hex, src.size_label, src.placement, src.technique, src.layers_json,
        src.mockup_url, src.retail_cents, src.currency, src.updated_at + n * interval '1 second'
      from designs src, generate_series(1, 200) as n
      where src.id = ${first.id}
    `;
    const { pieces } = await myStore("ada");
    expect(pieces).toHaveLength(200);
    expect(pieces.some((piece) => piece.id === first.id)).toBe(false);
    expect(pieces[0]?.id).toBe("copy-200");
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
    claude.billed = true;
    expect(await describeStore("ada", { description: "dark and quiet" })).toEqual({
      ok: false,
      kind: "missed",
    });
    expect(guard.giveBack).not.toHaveBeenCalled();
  });

  it("gives the use back when Claude did not answer and nothing was billed", async () => {
    guard.giveBack.mockReset();
    claude.answer = null;
    claude.billed = false;
    expect(await describeStore("ada", { description: "dark and quiet" })).toEqual({
      ok: false,
      kind: "missed",
    });
    expect(guard.giveBack).toHaveBeenCalledWith("text", "ada", expect.any(Date));
    expect(guard.giveBack.mock.calls[0]?.[2]).toBe(guard.admitAt);
    claude.billed = true;
  });

  it("keeps the use when a missing answer may already have been billed", async () => {
    guard.giveBack.mockReset();
    claude.answer = null;
    claude.billed = true;
    expect(await describeStore("ada", { description: "dark and quiet" })).toEqual({
      ok: false,
      kind: "missed",
    });
    expect(guard.giveBack).not.toHaveBeenCalled();
  });

  it("needs a few words first", async () => {
    await expect(describeStore("ada", { description: " " })).rejects.toThrow(/few words/);
    expect(claude.asked).toHaveLength(0);
  });
});
