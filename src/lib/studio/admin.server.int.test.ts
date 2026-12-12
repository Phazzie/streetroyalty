import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { GRANDFATHER_CUTOFF, provenEmail, runsShop } from "./admin.server.ts";

const OWNER = "owner@example.com";
/** An account made the day before the cutoff, and one made the day after. */
const BEFORE = "2026-12-11T00:00:00Z";
const AFTER = "2026-12-13T00:00:00Z";

async function person(
  id: string,
  opts: { verified: boolean; createdAt: string; providers?: string[]; email?: string },
) {
  const sql = await getSql();
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
    values (${id}, ${id}, ${opts.email ?? OWNER}, ${opts.verified}, ${opts.createdAt}, ${opts.createdAt})
  `;
  for (const provider of opts.providers ?? ["credential"]) {
    await sql`
      insert into account ("id", "accountId", "providerId", "userId", "createdAt", "updatedAt")
      values (${`${id}-${provider}`}, ${id}, ${provider}, ${id}, now(), now())
    `;
  }
}

beforeEach(async () => {
  await truncateAll();
  process.env.STUDIO_ADMIN_EMAILS = OWNER;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function mailOn() {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("EMAIL_FROM", "Shop <shop@example.com>");
  vi.stubEnv("EMAIL_VERIFICATION", "");
}

describe("the grandfather cutoff", () => {
  it("is midnight UTC on Dec 12 2026, written into the code, already past", () => {
    expect(GRANDFATHER_CUTOFF).toBe("2026-12-12T00:00:00Z");
    expect(Date.parse(GRANDFATHER_CUTOFF)).toBeLessThan(Date.now());
  });
});

describe("who runs the shop", () => {
  it("is a listed account made before the cutoff, unconfirmed, while mail is off", async () => {
    await person("owner", { verified: false, createdAt: BEFORE });
    expect(await runsShop("owner")).toBe(true);
  });

  it("is not that same account once mail is on, until it confirms by the emailed link", async () => {
    mailOn();
    await person("owner", { verified: false, createdAt: BEFORE });
    expect(await runsShop("owner")).toBe(false);
  });

  it("is never an unconfirmed listed account made after the cutoff, mail on or off", async () => {
    await person("squatter", { verified: false, createdAt: AFTER });
    expect(await runsShop("squatter")).toBe(false);
    mailOn();
    expect(await runsShop("squatter")).toBe(false);
  });

  it("is a listed account made after the cutoff once its email is confirmed", async () => {
    await person("owner", { verified: true, createdAt: AFTER });
    expect(await runsShop("owner")).toBe(true);
    mailOn();
    expect(await runsShop("owner")).toBe(true);
  });

  it("counts an account made exactly at the cutoff as made after it", async () => {
    await person("edge", { verified: false, createdAt: GRANDFATHER_CUTOFF });
    expect(await runsShop("edge")).toBe(false);
  });

  it("does not count a linked Google account as proof, mail on or off", async () => {
    await person("google", { verified: false, createdAt: AFTER, providers: ["credential", "grok-google"] });
    expect(await runsShop("google")).toBe(false);
    mailOn();
    expect(await runsShop("google")).toBe(false);
  });

  it("is never someone whose email is not on the list, however old or confirmed", async () => {
    await person("old", { verified: false, createdAt: BEFORE, email: "else@example.com" });
    await person("other", { verified: true, createdAt: AFTER, email: "other@example.com" });
    expect(await runsShop("old")).toBe(false);
    expect(await runsShop("other")).toBe(false);
    expect(await runsShop("nobody")).toBe(false);
  });

  it("writes nothing: no account is marked confirmed by being grandfathered", async () => {
    await person("owner", { verified: false, createdAt: BEFORE });
    expect(await runsShop("owner")).toBe(true);
    const sql = await getSql();
    const rows = await sql<{ verified: boolean }>`select "emailVerified" as verified from "user" where id = 'owner'`;
    expect(rows[0]?.verified).toBe(false);
  });
});

describe("whose email is proven", () => {
  it("is only an email marked confirmed, whatever the account's age or mail", async () => {
    await person("pw", { verified: false, createdAt: BEFORE, email: "pw@example.com" });
    await person("ok", { verified: true, createdAt: AFTER, email: "ok@example.com" });
    expect(await provenEmail("pw")).toBeNull();
    expect(await provenEmail("ok")).toBe("ok@example.com");
    expect(await provenEmail("nobody")).toBeNull();
  });

  it("lets an old unconfirmed email count for the shop's lists only while mail is off", async () => {
    await person("pw", { verified: false, createdAt: BEFORE, email: "pw@example.com" });
    await person("new", { verified: false, createdAt: AFTER, email: "new@example.com" });
    expect(await provenEmail("pw", { grandfather: true })).toBe("pw@example.com");
    expect(await provenEmail("new", { grandfather: true })).toBeNull();
    mailOn();
    expect(await provenEmail("pw", { grandfather: true })).toBeNull();
  });

  it("throws when the account can't be read, so nothing is granted by accident", async () => {
    const broken = (() => Promise.reject(new Error("db down"))) as unknown as NonNullable<
      Parameters<typeof provenEmail>[1]
    >["sql"];
    await expect(provenEmail("owner", { sql: broken })).rejects.toThrow("db down");
  });
});
