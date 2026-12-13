import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { CHEY_MAKER, LABEL_MAKER } from "../label/launch.ts";
import { resetLabelStockForTests } from "../label/stock.server.ts";
import { ensureProfile, makerPage } from "../social/makers.server.ts";
import { cleanLook, DEFAULT_LOOK, readLook } from "../stores/look.ts";
import { myStore, saveLook } from "../stores/my-store.server.ts";
import { ensureStore, storeIdFor, storeKindFor } from "../stores/stores.server.ts";
import { truncateAll } from "../../test/db.ts";
import { seedDesign, seedUser } from "../../test/seed.ts";
import { brandForMaker } from "./brand.server.ts";
import { kitFromLook, readKit } from "./kit.ts";
import { CHEY_KIT } from "./kits/chey.ts";
import { readStoreKit, readStoreLook } from "./store-kit.server.ts";

/** The shop at a handle that has not moved. */
async function shopAt(viewerId: string | null, handle: string) {
  const page = await makerPage(viewerId, handle);
  if ("moved" in page) throw new Error(`${handle} moved to ${page.moved}`);
  return page;
}

// Runs after saveLook has read the store row and before it writes, like a newer server
// saving the same store in between.
const between = vi.hoisted(() => ({ write: null as null | (() => Promise<void>) }));
vi.mock("../stores/stores.server.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../stores/stores.server.ts")>();
  return {
    ...real,
    ensureStore: async (ownerId: string) => {
      const row = await real.ensureStore(ownerId);
      const write = between.write;
      between.write = null;
      if (write) await write();
      return row;
    },
  };
});

const LOGO_A =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const LOGO_B = "data:image/png;base64,iVBORw0KGgo=";

const A = { ground: "wine", accent: "#ff5a6a", font: "serif", banner: "Look A.", logo: LOGO_A };
const B = { ground: "bone", accent: "#b0101f", font: "mono", banner: "Look B.", logo: LOGO_B };
const C = {
  ground: "steel",
  accent: "#ffb020",
  font: "narrow",
  awning: "plain",
  banner: "Look C.",
};

type Columns = { look_json: string; kit_json: string | null };

async function columns(ownerId: string): Promise<Columns> {
  const sql = await getSql();
  const rows =
    await sql<Columns>`select look_json, kit_json from stores where id = ${storeIdFor(ownerId)}`;
  if (!rows[0]) throw new Error(`no store for ${ownerId}`);
  return rows[0];
}

/** The statements in a migration file, comments taken out, run one at a time. */
async function runMigration(name: string) {
  const text = readFileSync(new URL(`../../../migrations/${name}`, import.meta.url), "utf8");
  const statements = text
    .replace(/--.*$/gm, "")
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  expect(statements.length).toBeGreaterThan(0);
  const sql = await getSql();
  for (const statement of statements) await sql.query(statement);
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

afterEach(() => {
  vi.unstubAllEnvs();
  between.write = null;
});

describe("0031: a kit column on stores", () => {
  it("copies the look into an empty kit_json, and running it again changes nothing", async () => {
    await ensureStore("ada");
    await ensureStore("bo");
    const sql = await getSql();
    await sql`update stores set look_json = ${JSON.stringify(A)}, kit_json = null where id = ${storeIdFor("ada")}`;
    await sql`update stores set look_json = '{}', kit_json = '{"version":1}' where id = ${storeIdFor("bo")}`;

    await runMigration("0031_store_kit.sql");
    expect(await columns("ada")).toEqual({
      look_json: JSON.stringify(A),
      kit_json: JSON.stringify(A),
    });
    expect((await columns("bo")).kit_json).toBe('{"version":1}');

    await runMigration("0031_store_kit.sql");
    expect(await columns("ada")).toEqual({
      look_json: JSON.stringify(A),
      kit_json: JSON.stringify(A),
    });
    expect((await columns("bo")).kit_json).toBe('{"version":1}');
  });

  it("is never written by opening a store: Chey, the label and a designer start with no kit", async () => {
    for (const id of [CHEY_MAKER.id, LABEL_MAKER.id]) await seedUser(id);
    for (const id of [CHEY_MAKER.id, LABEL_MAKER.id, "ada"]) {
      await ensureStore(id);
      expect((await columns(id)).kit_json).toBeNull();
    }
  });
});

describe("saving a look writes the kit beside it", () => {
  it("writes both columns, and reads back the same look as before", async () => {
    await myStore("bo");
    const before = await columns("bo");
    const saved = await saveLook("ada", A);
    const after = await columns("ada");
    expect(after.look_json).toBe(JSON.stringify(saved));
    const kit = readKit(after.kit_json, { name: "", handle: "" });
    expect(kit.ok && kit.kit.version).toBe(1);
    expect((await myStore("ada")).look).toStrictEqual(saved);
    expect(readLook(after.look_json)).toStrictEqual(cleanLook(A));
    expect(await columns("bo")).toEqual(before);
  });

  it("keeps the lead to the owner's own published pieces in the kit too", async () => {
    const mine = await seedDesign("ada", { published: true });
    const theirs = await seedDesign("bo", { published: true });
    await saveLook("ada", { ...A, lead: [mine.id, theirs.id] });
    const stored = JSON.parse((await columns("ada")).kit_json ?? "{}");
    expect(stored.store.lead).toEqual([mine.id]);
  });

  it("names the kit after the owner's profile", async () => {
    const profile = await ensureProfile("ada");
    await saveLook("ada", A);
    const stored = JSON.parse((await columns("ada")).kit_json ?? "{}");
    expect(stored).toMatchObject({ name: profile.display_name, handle: profile.handle });
  });

  it("writes a kit that reads back exactly as written", async () => {
    const profile = await ensureProfile("ada");
    await saveLook("ada", { ...A, awning: "accent" });
    const stored = JSON.parse((await columns("ada")).kit_json ?? "{}");
    const identity = { name: profile.display_name, handle: profile.handle };
    expect(readKit(stored, identity)).toStrictEqual({ ok: true, kit: stored });
    expect((await readStoreKit("ada"))?.kit).toStrictEqual(stored);
  });

  it("keeps a kit that newer code wrote after the save read the row", async () => {
    await saveLook("ada", A);
    const newer = JSON.stringify({ version: 2, sparkle: true });
    between.write = async () => {
      const sql = await getSql();
      await sql`update stores set kit_json = ${newer} where id = ${storeIdFor("ada")}`;
    };
    const saved = await saveLook("ada", C);
    expect(between.write).toBeNull();
    expect(await columns("ada")).toEqual({ look_json: JSON.stringify(saved), kit_json: newer });
  });

  it("keeps a kit written in between even when the row had none", async () => {
    await ensureStore("ada");
    const newer = JSON.stringify({ version: 2 });
    between.write = async () => {
      const sql = await getSql();
      await sql`update stores set kit_json = ${newer} where id = ${storeIdFor("ada")}`;
    };
    const saved = await saveLook("ada", B);
    expect(await columns("ada")).toEqual({ look_json: JSON.stringify(saved), kit_json: newer });
  });
});

describe("old code saving during a deploy", () => {
  it("shows what old code wrote to look_json, and the next save puts both columns back in step", async () => {
    await seedDesign("ada", { published: true });
    const ada = await ensureProfile("ada");
    await saveLook("ada", A);
    // Old code writes look_json only.
    const sql = await getSql();
    await sql`update stores set look_json = ${JSON.stringify(cleanLook(B))} where id = ${storeIdFor("ada")}`;

    expect((await myStore("ada")).look).toStrictEqual(cleanLook(B));
    expect((await shopAt(null, ada.handle)).look).toStrictEqual(cleanLook(B));
    expect(await readStoreLook("ada")).toStrictEqual(cleanLook(B));
    expect(await brandForMaker("ada")).toMatchObject({ mark: LOGO_B, accent: "#b0101f" });

    await saveLook("ada", C);
    const after = await columns("ada");
    expect(readLook(after.look_json)).toStrictEqual(cleanLook(C));
    expect((await readStoreKit("ada"))?.look).toStrictEqual(cleanLook(C));
    const kit = readKit(after.kit_json, { name: "", handle: "" });
    expect(kit.ok && kit.kit).toMatchObject({
      marks: { primary: null },
      palette: { accent: "#ffb020" },
      type: { display: "narrow", body: "narrow" },
      store: { ground: "steel", awning: "plain", banner: "Look C." },
    });
  });
});

describe("a kit from newer code", () => {
  it("is shown through look_json and never written over", async () => {
    await seedDesign("ada", { published: true });
    const ada = await ensureProfile("ada");
    await ensureStore("ada");
    const newer = JSON.stringify({ version: 2, palette: { accent: "#00ff00" }, sparkle: true });
    const sql = await getSql();
    await sql`
      update stores set look_json = ${JSON.stringify(cleanLook(B))}, kit_json = ${newer}
      where id = ${storeIdFor("ada")}
    `;
    expect((await myStore("ada")).look).toStrictEqual(cleanLook(B));
    expect((await shopAt(null, ada.handle)).look).toStrictEqual(cleanLook(B));
    expect(await brandForMaker("ada")).toMatchObject({ mark: LOGO_B, accent: "#b0101f" });

    const saved = await saveLook("ada", C);
    const after = await columns("ada");
    expect(after.look_json).toBe(JSON.stringify(saved));
    expect(after.kit_json).toBe(newer);
  });
});

describe("house shops", () => {
  it("read Chey's kit from her file whatever her row holds, and save her look only", async () => {
    await seedUser(CHEY_MAKER.id);
    await ensureStore(CHEY_MAKER.id);
    const sql = await getSql();
    const junk = JSON.stringify({
      ...kitFromLook(cleanLook(B), { name: "x", handle: "x" }),
      name: "Not Chey",
    });
    await sql`update stores set kit_json = ${junk} where id = ${storeIdFor(CHEY_MAKER.id)}`;
    expect((await readStoreKit(CHEY_MAKER.id))?.kit).toStrictEqual(CHEY_KIT);

    await saveLook(CHEY_MAKER.id, A);
    expect(await columns(CHEY_MAKER.id)).toEqual({
      look_json: JSON.stringify(cleanLook(A)),
      kit_json: junk,
    });
    expect((await readStoreKit(CHEY_MAKER.id))?.kit).toStrictEqual(CHEY_KIT);
  });

  it("are the label's and Chey's stores, and nobody else's", () => {
    expect(storeKindFor(LABEL_MAKER.id)).toBe("house");
    expect(storeKindFor(CHEY_MAKER.id)).toBe("house");
    expect(storeKindFor("ada")).toBe("designer");
  });

  it("never make a designer house by a kit that claims to be", async () => {
    await ensureStore("ada");
    const claim = JSON.stringify({
      ...kitFromLook(DEFAULT_LOOK, { name: "", handle: "" }),
      house: { makerId: CHEY_MAKER.id, markGround: "#4a0d1a" },
    });
    const sql = await getSql();
    await sql`update stores set kit_json = ${claim} where id = ${storeIdFor("ada")}`;
    const read = await readStoreKit("ada");
    expect(read?.house).toBe(false);
    expect(read?.kit).not.toHaveProperty("house");
    expect((await ensureStore("ada")).kind).toBe("designer");
    expect(await brandForMaker("ada")).not.toMatchObject({ name: "Chey Society" });
  });

  it("brand pieces as before: the label as the site, Chey by her file", async () => {
    await seedUser(LABEL_MAKER.id);
    await seedUser(CHEY_MAKER.id);
    await ensureStore(LABEL_MAKER.id);
    await ensureStore(CHEY_MAKER.id);
    expect(await brandForMaker(LABEL_MAKER.id)).toBeNull();
    expect(await brandForMaker(CHEY_MAKER.id)).toEqual({
      name: "Chey Society",
      mark: "/chey/chy-eye.svg",
      accent: "#e0182d",
    });
  });

  it("keep the plain front on both label shop pages: Chey's stocked on first visit, the label's an empty window", async () => {
    // Street Royalty's pieces are off the rack, so a fresh database never makes its shop.
    // Production already has it, as an empty shop window.
    const sql = await getSql();
    await seedUser(LABEL_MAKER.id);
    await sql`insert into profiles (user_id, handle, display_name) values (${LABEL_MAKER.id}, ${LABEL_MAKER.handle}, ${LABEL_MAKER.name})`;
    resetLabelStockForTests();
    vi.stubEnv("SR_LABEL_STOCK", "1");
    expect((await shopAt(null, "cheysociety")).look).toStrictEqual(DEFAULT_LOOK);
    expect((await shopAt(null, "streetroyalty")).look).toStrictEqual(DEFAULT_LOOK);
  }, 60_000);
});
