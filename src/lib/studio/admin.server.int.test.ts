import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { runsShop } from "./admin.server.ts";

const OWNER = "owner@example.com";

async function person(
  id: string,
  opts: { verified: boolean; providers: string[]; email?: string },
) {
  const sql = await getSql();
  await sql`
    insert into "user" ("id", "name", "email", "emailVerified")
    values (${id}, ${id}, ${opts.email ?? OWNER}, ${opts.verified})
  `;
  for (const provider of opts.providers) {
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

describe("who runs the shop", () => {
  it("is not someone who typed the owner's email into the password sign-up and never confirmed it", async () => {
    await person("squatter", { verified: false, providers: ["credential"] });
    expect(await runsShop("squatter")).toBe(false);
  });

  it("is the owner once that email is confirmed", async () => {
    await person("owner", { verified: true, providers: ["credential"] });
    expect(await runsShop("owner")).toBe(true);
  });

  it("is the owner who signed in with Google, whatever the broker said about verification", async () => {
    await person("google", { verified: false, providers: ["grok-google"] });
    expect(await runsShop("google")).toBe(true);
  });

  it("is not an unconfirmed account that no identity provider vouches for", async () => {
    await person("bare", { verified: false, providers: [] });
    expect(await runsShop("bare")).toBe(false);
  });

  it("is the owner who added Google to a password account", async () => {
    await person("both", { verified: false, providers: ["credential", "grok-google"] });
    expect(await runsShop("both")).toBe(true);
  });

  it("is never someone whose email is not on the list", async () => {
    await person("other", {
      verified: true,
      providers: ["grok-google"],
      email: "else@example.com",
    });
    expect(await runsShop("other")).toBe(false);
    expect(await runsShop("nobody")).toBe(false);
  });
});
