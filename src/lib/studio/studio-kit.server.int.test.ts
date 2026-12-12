import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { CHEY_MAKER } from "../label/launch.ts";
import { ensureStore } from "../stores/stores.server.ts";
import { truncateAll } from "../../test/db.ts";
import { houseDesigners, studioKitFor } from "./studio-kit.server.ts";

const CHEY_ID = { id: "chey-society", name: "Chey Society" };
// Chey Society's palette, first in the studio's ink pickers (my-colours.ts).
const CHEY = {
  ...CHEY_ID,
  colours: {
    inks: [
      { name: "Brand ground", hex: "#0a0a0b" },
      { name: "Brand ink", hex: "#f2ece4" },
      { name: "Brand accent", hex: "#e0182d" },
      { name: "Fill red", hex: "#d01229" },
      { name: "Red on paper", hex: "#c40f27" },
      { name: "Wine", hex: "#4a0d1a" },
    ],
    garments: [],
  },
};

/** A day after the grandfather cutoff in admin.server.ts, unless a test says otherwise. */
const AFTER = "2026-12-14T00:00:00Z";
const BEFORE = "2026-12-12T00:00:00Z";

async function person(
  id: string,
  opts: { email: string; verified: boolean; providers?: string[]; createdAt?: string },
) {
  const sql = await getSql();
  const createdAt = opts.createdAt ?? AFTER;
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
    values (${id}, ${id}, ${opts.email}, ${opts.verified}, ${createdAt}, ${createdAt})
  `;
  for (const provider of opts.providers ?? []) {
    await sql`
      insert into account ("id", "accountId", "providerId", "userId", "createdAt", "updatedAt")
      values (${`${id}-${provider}`}, ${id}, ${provider}, ${id}, now(), now())
    `;
  }
}

async function named(id: string, displayName: string) {
  await ensureStore(id);
  const sql = await getSql();
  await sql`
    insert into profiles (user_id, handle, display_name) values (${id}, ${id}, ${displayName})
    on conflict (user_id) do update set display_name = excluded.display_name
  `;
}

async function storeKitJson(id: string, kit: unknown) {
  const sql = await getSql();
  await sql`update stores set kit_json = ${JSON.stringify(kit)} where owner_id = ${id}`;
}

async function counts() {
  const sql = await getSql();
  const [stores] = await sql<{ n: number }>`select count(*) as n from stores`;
  const [profiles] = await sql<{ n: number }>`select count(*) as n from profiles`;
  return { stores: Number(stores?.n), profiles: Number(profiles?.n) };
}

function mailOn() {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Shop <shop@example.com>");
  vi.stubEnv("EMAIL_VERIFICATION", "");
}

beforeEach(async () => {
  await truncateAll();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the studio kit for a signed-in designer", () => {
  it("is Chey Society's for its house maker", async () => {
    expect(await studioKitFor(CHEY_MAKER.id)).toEqual(CHEY);
  });

  it("is Chey Society's for Cheyenne's account made before the cutoff, while mail is off", async () => {
    await person("cheyenne", { email: "Chey@CheySociety.com", verified: false, createdAt: BEFORE });
    expect(await studioKitFor("cheyenne")).toEqual(CHEY);
    mailOn();
    expect(await studioKitFor("cheyenne")).toEqual({ id: "", name: "" });
  });

  it("is not Chey Society's for an unconfirmed account made after the cutoff, with mail off", async () => {
    await person("squatter", { email: "chey@cheysociety.com", verified: false });
    expect(await studioKitFor("squatter")).toEqual({ id: "", name: "" });
  });

  it("is not Chey Society's because a Google account is linked, without a confirmed email", async () => {
    await person("google", { email: "chey@cheysociety.com", verified: false, providers: ["grok-google"] });
    expect(await studioKitFor("google")).toEqual({ id: "", name: "" });
    mailOn();
    expect(await studioKitFor("google")).toEqual({ id: "", name: "" });
  });

  it("is Chey Society's for a password account whose email was confirmed", async () => {
    mailOn();
    await person("confirmed", { email: "chey@cheysociety.com", verified: true, providers: ["credential"] });
    expect(await studioKitFor("confirmed")).toEqual(CHEY);
  });

  it("is not Chey Society's for a password account nobody confirmed, once mail is on", async () => {
    mailOn();
    await person("squatter", { email: "chey@cheysociety.com", verified: false, providers: ["credential"] });
    expect(await studioKitFor("squatter")).toEqual({ id: "", name: "" });
  });

  it("follows HOUSE_DESIGNER_EMAILS, and links nobody when it is empty", async () => {
    await person("cheyenne", { email: "chey@cheysociety.com", verified: true });
    await person("other", { email: "new@example.com", verified: true });
    vi.stubEnv("HOUSE_DESIGNER_EMAILS", "nope, unknown-kit=new@example.com, chey-society=New@Example.com");
    expect(await studioKitFor("other")).toEqual(CHEY);
    expect(await studioKitFor("cheyenne")).toEqual({ id: "", name: "" });
    vi.stubEnv("HOUSE_DESIGNER_EMAILS", "");
    expect(await studioKitFor("other")).toEqual({ id: "", name: "" });
    expect(await studioKitFor(CHEY_MAKER.id)).toEqual(CHEY);
  });

  it("is no kit and the store's name for any other designer", async () => {
    await person("ada", { email: "ada@example.com", verified: true });
    await named("ada", "  Moth & Rust ");
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "Moth & Rust" });
    // The AI routes only need the id, so they skip the name.
    expect(await studioKitFor("ada", { name: false })).toEqual({ id: "", name: "" });
    expect(await studioKitFor(CHEY_MAKER.id, { name: false })).toEqual(CHEY_ID);
  });

  it("has no name with no store, or a profile nobody named", async () => {
    await person("bo", { email: "bo@example.com", verified: true });
    expect(await studioKitFor("bo")).toEqual({ id: "", name: "" });
    await named("bo", "Maker");
    expect(await studioKitFor("bo")).toEqual({ id: "", name: "" });
    expect(await studioKitFor("nobody")).toEqual({ id: "", name: "" });
  });

  it("adds the colours a designer's stored kit picked", async () => {
    await person("ada", { email: "ada@example.com", verified: true });
    await named("ada", "Moth & Rust");
    await storeKitJson("ada", {
      version: 1,
      palette: { extra: [{ name: "Moss", hex: "#33361F" }, { name: "Rust", hex: "#b7410e" }] },
      garmentColors: ["black", "ivory", "pepper"],
    });
    expect(await studioKitFor("ada")).toEqual({
      id: "",
      name: "Moth & Rust",
      colours: {
        // Ground and ink come from the store's look (night), the accent from its default.
        inks: [
          { name: "Night", hex: "#0b0b0d" },
          { name: "Brand ink", hex: "#f2ead9" },
          { name: "Brand accent", hex: "#e0182d" },
          { name: "Moss", hex: "#33361f" },
          { name: "Rust", hex: "#b7410e" },
        ],
        garments: ["black", "ivory", "pepper"],
      },
    });
    // The AI routes get no colours.
    expect(await studioKitFor("ada", { name: false })).toEqual({ id: "", name: "" });
  });

  it("adds no colours for a store with no kit, a kit it can't read, or a kit with no picks", async () => {
    await person("ada", { email: "ada@example.com", verified: true });
    await named("ada", "Moth & Rust");
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "Moth & Rust" });
    await storeKitJson("ada", { version: 1, palette: { extra: [] }, garmentColors: [] });
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "Moth & Rust" });
    await storeKitJson("ada", { version: 99, palette: { extra: [{ name: "Moss", hex: "#33361f" }] }, garmentColors: ["black"] });
    expect(await studioKitFor("ada")).toEqual({ id: "", name: "Moth & Rust" });
  });

  it("writes nothing", async () => {
    await person("ada", { email: "ada@example.com", verified: true });
    await person("bo", { email: "bo@example.com", verified: true });
    await named("ada", "Moth & Rust");
    const before = await counts();
    for (const id of ["ada", "bo", "nobody", CHEY_MAKER.id]) await studioKitFor(id);
    expect(await counts()).toEqual(before);
  });

  it("is no kit when the lookup fails, and never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = (() => Promise.reject(new Error("db down"))) as unknown as NonNullable<Parameters<typeof studioKitFor>[1]>["sql"];
    expect(await studioKitFor("ada", { sql: broken })).toEqual({ id: "", name: "" });
  });
});

describe("the house designer list", () => {
  it("defaults to Cheyenne's email and skips pairs it can't read", () => {
    expect([...houseDesigners().keys()]).toEqual(["chey@cheysociety.com"]);
    expect([...houseDesigners(" chey-society = A@B.co ,=x@y.z,chey-society=,chey-society=nobody").keys()]).toEqual([
      "a@b.co",
    ]);
  });
});
