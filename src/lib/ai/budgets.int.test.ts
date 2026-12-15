import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askClaude } from "./claude.server.ts";
import { AI_BUDGETS_ONLY, VOUCH_LISTED } from "./budgets.ts";
import { listAiBudgets, ownPotsToday, removeAiBudget, saveAiBudget, vouchForEmail } from "./budgets.server.ts";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { claudeMessage } from "../../test/fixtures/anthropic.ts";
import { server } from "../../test/msw/server.ts";
import { asVisitor } from "../../test/request.ts";
import { seedUser } from "../../test/seed.ts";

/**
 * The shop owner sets each person's daily Claude budget on the AI budgets page, or in
 * the AI_CLAUDE_BUDGETS setting, and the meter follows it on the very next call.
 */

const hi = [{ role: "user" as const, content: "hi" }];

async function callsUntilRefused(userId: string): Promise<number> {
  let made = 0;
  while (made < 100 && (await askClaude({ system: "s", messages: hi, userId }))) made += 1;
  return made;
}

beforeEach(async () => {
  await truncateAll();
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
  process.env.STUDIO_ADMIN_EMAILS = "owner@example.com";
  // Each call costs 0.8 cents; a 10-cent usual share is about 13 calls.
  process.env.AI_CLAUDE_PERSON_DAILY_USD = "0.1";
  asVisitor("203.0.113.7");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  server.use(http.post("https://api.anthropic.com/v1/messages", () => HttpResponse.json(claudeMessage("ok"))));
  await seedUser("owner");
  await seedUser("ana");
});

describe("the AI budgets page", () => {
  it("is only for the people who run the shop", async () => {
    await expect(listAiBudgets("ana")).rejects.toThrow(AI_BUDGETS_ONLY);
    await expect(saveAiBudget("ana", "ana@example.com", 50)).rejects.toThrow(AI_BUDGETS_ONLY);
    await expect(removeAiBudget("ana", "ana@example.com")).rejects.toThrow(AI_BUDGETS_ONLY);
  });

  it("gives a person their saved budget on the next call", async () => {
    await saveAiBudget("owner", " Ana@Example.com ", 0.2);
    expect(await callsUntilRefused("ana")).toBe(25);
  });

  it("stops Claude rather than guess when the saved budgets can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await saveAiBudget("owner", "ana@example.com", 0);
    const sql = await getSql();
    await sql`alter table ai_budgets rename to ai_budgets_away`;
    try {
      expect(await askClaude({ system: "s", messages: hi, userId: "ana" })).toBeNull();
    } finally {
      await sql`alter table ai_budgets_away rename to ai_budgets`;
    }
  });

  it("stops Claude rather than guess when the account can't be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await saveAiBudget("owner", "ana@example.com", 0);
    const sql = await getSql();
    await sql`alter table "user" rename to user_away`;
    try {
      expect(await askClaude({ system: "s", messages: hi, userId: "ana" })).toBeNull();
    } finally {
      await sql`alter table user_away rename to "user"`;
    }
  });

  it("lists every named budget with where it came from and what it allows", async () => {
    process.env.AI_CLAUDE_BUDGETS = "bo@example.com:2, ana@example.com:1, dee@example.com:0.05";
    process.env.AI_CLAUDE_BIGGER_SHARE_EMAILS = "cy@example.com";
    process.env.AI_CLAUDE_MONTHLY_USD = "30"; // $1 a day for the whole site
    await saveAiBudget("owner", "ana@example.com", 0.5);
    await saveAiBudget("owner", "eve@example.com", 3);
    await askClaude({ system: "s", messages: hi, userId: "ana" });
    const board = await listAiBudgets("owner");
    expect(board.siteDailyUsd).toBe(1);
    expect(board.usualUsd).toBe(0.1);
    // Ana's own pot from the setting replaces her page budget. Bo's is a pot too, past the
    // site's day, but no account uses his email, so only Ana's counts today.
    expect(board.ownPotsUsd).toBe(1);
    expect(board.people).toEqual([
      { email: "ana@example.com", dailyUsd: 0.5, source: "page", allowedUsd: 1, ownPotUsd: 1, spentTodayUsd: 0.01, account: "proven" },
      { email: "bo@example.com", dailyUsd: 2, source: "setting", allowedUsd: 2, ownPotUsd: 2, spentTodayUsd: 0, account: "none" },
      { email: "cy@example.com", dailyUsd: 4, source: "list", allowedUsd: 1, ownPotUsd: 0, spentTodayUsd: 0, account: "none" },
      { email: "dee@example.com", dailyUsd: 0.05, source: "setting", allowedUsd: 0.05, ownPotUsd: 0, spentTodayUsd: 0, account: "none" },
      { email: "eve@example.com", dailyUsd: 3, source: "page", allowedUsd: 1, ownPotUsd: 0, spentTodayUsd: 0, account: "none" },
    ]);
  });

  it("falls back to the setting once the page's budget is removed", async () => {
    process.env.AI_CLAUDE_BUDGETS = "ana@example.com:0.05";
    await saveAiBudget("owner", "ana@example.com", 0);
    expect(await callsUntilRefused("ana")).toBe(0);
    const board = await removeAiBudget("owner", "ANA@example.com");
    if (!board) throw new Error("the board did not come back");
    expect(board.people.find((row) => row.email === "ana@example.com")?.source).toBe("setting");
    expect(await callsUntilRefused("ana")).toBe(7);
  });

  it("lets an own pot in the setting win over a page budget for the same person", async () => {
    process.env.AI_CLAUDE_BUDGETS = "ana@example.com:0.2";
    const board = await saveAiBudget("owner", "ana@example.com", 0);
    expect(board?.people.find((row) => row.email === "ana@example.com")).toMatchObject({
      dailyUsd: 0,
      source: "page",
      allowedUsd: 0.2,
      ownPotUsd: 0.2,
    });
    expect(await callsUntilRefused("ana")).toBe(25);
  });

  it("refuses an address or amount it can't use", async () => {
    await expect(saveAiBudget("owner", "not an email", 5)).rejects.toThrow(/email/);
    await expect(saveAiBudget("owner", "ana@example.com", -1)).rejects.toThrow(/between/);
    await expect(saveAiBudget("owner", "ana@example.com", Number.NaN)).rejects.toThrow(/between/);
    expect((await listAiBudgets("owner")).people.filter((row) => row.source === "page")).toEqual([]);
  });

  it("lets an admin vouch for a password account, so its budget counts", async () => {
    const sql = await getSql();
    await sql`insert into "user" ("id", "name", "email", "emailVerified") values ('chey', 'chey', 'chey@example.com', false)`;
    process.env.AI_CLAUDE_BUDGETS = "chey@example.com:0.2";
    expect((await listAiBudgets("owner")).people.find((row) => row.email === "chey@example.com")?.account).toBe("unproven");
    // Unproven, so only the usual share.
    expect(await callsUntilRefused("chey")).toBe(13);

    await expect(vouchForEmail("ana", "chey@example.com")).rejects.toThrow(AI_BUDGETS_ONLY);
    expect(await ownPotsToday()).toBe(0);
    const board = await vouchForEmail("owner", "CHEY@example.com");
    // The vouch counts her $0.20 pot at once, not a minute later.
    expect(await ownPotsToday()).toBe(200_000);
    if (!board) throw new Error("the board did not come back");
    expect(board.people.find((row) => row.email === "chey@example.com")?.account).toBe("proven");
    // The rest of her $0.20: 25 calls in all.
    expect(await callsUntilRefused("chey")).toBe(12);
  });

  it("won't vouch for an email on the admin list or the house designer list", async () => {
    process.env.STUDIO_ADMIN_EMAILS = "owner@example.com, partner@example.com";
    const sql = await getSql();
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified") values
        ('partner', 'partner', 'partner@example.com', false),
        ('house', 'house', 'chey@cheysociety.com', false)
    `;
    await expect(vouchForEmail("owner", " Partner@Example.com ")).rejects.toThrow(VOUCH_LISTED);
    await expect(vouchForEmail("owner", "CHEY@cheysociety.com")).rejects.toThrow(VOUCH_LISTED);
    // A grandfathered admin can't vouch for itself either.
    await expect(vouchForEmail("owner", "owner@example.com")).rejects.toThrow(VOUCH_LISTED);
    const rows = await sql<{ id: string; verified: boolean }>`
      select id, "emailVerified" as verified from "user" where id in ('partner', 'house') order by id
    `;
    expect(rows).toEqual([
      { id: "house", verified: false },
      { id: "partner", verified: false },
    ]);
    expect(VOUCH_LISTED).toMatch(/Grok/);
    expect(VOUCH_LISTED).toMatch(/account mail/);
  });
});

describe("today's own pots", () => {
  async function unproven(id: string, email: string) {
    const sql = await getSql();
    await sql`insert into "user" ("id", "name", "email", "emailVerified") values (${id}, ${id}, ${email}, false)`;
  }

  it("counts proven setting budgets above the usual share, and nothing else", async () => {
    await seedUser("bo");
    await seedUser("cy");
    await seedUser("dee");
    await seedUser("chey", "chey@cheysociety.com"); // the bigger-share list's $4: a limit, not a pot
    await unproven("eve", "eve@example.com");
    // Usual share is $0.10. Cy's is at it and Dee's under it: limits, not pots.
    process.env.AI_CLAUDE_BUDGETS = "bo@example.com:2, cy@example.com:0.1, dee@example.com:0.05, eve@example.com:3, nobody@example.com:3";
    // A page budget never makes a pot, even at $20.
    await saveAiBudget("owner", "Ana@Example.com", 20);
    expect(await ownPotsToday()).toBe(2_000_000);
  });

  it("counts an address once even when two proven accounts share it", async () => {
    await seedUser("bo");
    await seedUser("bo2", "BO@example.com");
    process.env.AI_CLAUDE_BUDGETS = "bo@example.com:2";
    expect(await ownPotsToday()).toBe(2_000_000);
  });

  it("keeps the answer for a minute, and a changed setting is read at once", async () => {
    process.env.AI_CLAUDE_BUDGETS = "zed@example.com:1";
    expect(await ownPotsToday()).toBe(0);
    // An account proven behind the page's back waits for the minute to pass.
    await seedUser("zed");
    expect(await ownPotsToday()).toBe(0);
    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(await ownPotsToday()).toBe(1_000_000);
    process.env.AI_CLAUDE_BUDGETS = "zed@example.com:3";
    expect(await ownPotsToday()).toBe(3_000_000);
  });

  it("throws when it can't read the accounts, and reads nothing when the setting has no pot", async () => {
    const sql = await getSql();
    await sql`alter table "user" rename to user_away`;
    try {
      expect(await ownPotsToday()).toBe(0);
      process.env.AI_CLAUDE_BUDGETS = "ana@example.com:0.05";
      expect(await ownPotsToday()).toBe(0);
      process.env.AI_CLAUDE_BUDGETS = "ana@example.com:2";
      await expect(ownPotsToday()).rejects.toThrow();
    } finally {
      await sql`alter table user_away rename to "user"`;
    }
  });

  it("tells the board P's pot and what it allows", async () => {
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "1.5";
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15";
    await seedUser("p", "p@example.test");
    let board = await listAiBudgets("owner");
    expect(board.ownPotsUsd).toBe(15);
    expect(board.people.find((row) => row.email === "p@example.test")).toMatchObject({
      dailyUsd: 15,
      source: "setting",
      allowedUsd: 15,
      ownPotUsd: 15,
      account: "proven",
    });
    // With Claude off for everyone, no pot is said to count.
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0";
    board = await listAiBudgets("owner");
    expect(board.ownPotsUsd).toBe(0);
    expect(board.people.find((row) => row.email === "p@example.test")?.allowedUsd).toBe(0);
  });
});
