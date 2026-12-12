import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { askClaude } from "./claude.server.ts";
import { AI_BUDGETS_ONLY, VOUCH_LISTED } from "./budgets.ts";
import { listAiBudgets, removeAiBudget, saveAiBudget, setAsideToday, vouchForEmail } from "./budgets.server.ts";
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
    process.env.AI_CLAUDE_BUDGETS = "bo@example.com:2, ana@example.com:1";
    process.env.AI_CLAUDE_BIGGER_SHARE_EMAILS = "cy@example.com";
    process.env.AI_CLAUDE_MONTHLY_USD = "30"; // $1 a day for the whole site
    await saveAiBudget("owner", "ana@example.com", 0.5);
    await askClaude({ system: "s", messages: hi, userId: "ana" });
    const board = await listAiBudgets("owner");
    expect(board.siteDailyUsd).toBe(1);
    expect(board.usualUsd).toBe(0.1);
    expect(board.people).toEqual([
      { email: "ana@example.com", dailyUsd: 0.5, source: "page", allowedUsd: 0.5, spentTodayUsd: 0.01, account: "proven" },
      { email: "bo@example.com", dailyUsd: 2, source: "setting", allowedUsd: 1, spentTodayUsd: 0, account: "none" },
      { email: "cy@example.com", dailyUsd: 4, source: "list", allowedUsd: 1, spentTodayUsd: 0, account: "none" },
    ]);
  });

  it("falls back to the setting once the page's budget is removed", async () => {
    process.env.AI_CLAUDE_BUDGETS = "ana@example.com:0.2";
    await saveAiBudget("owner", "ana@example.com", 0);
    expect(await callsUntilRefused("ana")).toBe(0);
    const board = await removeAiBudget("owner", "ANA@example.com");
    if (!board) throw new Error("the board did not come back");
    expect(board.people.find((row) => row.email === "ana@example.com")?.source).toBe("setting");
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
    await saveAiBudget("owner", "chey@example.com", 0.2);
    expect((await listAiBudgets("owner")).people.find((row) => row.email === "chey@example.com")?.account).toBe("unproven");
    // Unproven, so only the usual share.
    expect(await callsUntilRefused("chey")).toBe(13);

    await expect(vouchForEmail("ana", "chey@example.com")).rejects.toThrow(AI_BUDGETS_ONLY);
    expect(await setAsideToday()).toBe(0);
    const board = await vouchForEmail("owner", "CHEY@example.com");
    // The vouch counts her $0.20 as kept at once, not a minute later.
    expect(await setAsideToday()).toBe(200_000);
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

describe("what is set aside from the site's day", () => {
  async function unproven(id: string, email: string) {
    const sql = await getSql();
    await sql`insert into "user" ("id", "name", "email", "emailVerified") values (${id}, ${id}, ${email}, false)`;
  }

  it("counts proven budgets above the usual share, from the page and the setting", async () => {
    await seedUser("bo");
    await seedUser("cy");
    await seedUser("dee");
    await unproven("eve", "eve@example.com");
    // Usual share is $0.10. Cy's is at it and Dee's under it: limits, not set-asides.
    process.env.AI_CLAUDE_BUDGETS = "bo@example.com:2, cy@example.com:0.1, dee@example.com:0.05, eve@example.com:3, nobody@example.com:3";
    await saveAiBudget("owner", "Ana@Example.com", 1.5);
    // Cheyenne is on the default list, but no account uses her address here.
    expect(await setAsideToday()).toBe(3_500_000);
  });

  it("counts an address once even when two proven accounts share it", async () => {
    await seedUser("bo");
    await seedUser("bo2", "BO@example.com");
    process.env.AI_CLAUDE_BUDGETS = "bo@example.com:2";
    expect(await setAsideToday()).toBe(2_000_000);
  });

  it("keeps Cheyenne's default $4 once her account is proven", async () => {
    await seedUser("chey", "chey@cheysociety.com");
    expect(await setAsideToday()).toBe(4_000_000);
  });

  it("keeps the answer for a minute, and a change on the page refreshes it at once", async () => {
    expect(await setAsideToday()).toBe(0);
    const sql = await getSql();
    // A budget written behind the page's back waits for the minute to pass.
    await sql`insert into ai_budgets (email, micro_usd) values ('ana@example.com', 1000000)`;
    expect(await setAsideToday()).toBe(0);
    const later = Date.now() + 61_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    expect(await setAsideToday()).toBe(1_000_000);
    await saveAiBudget("owner", "ana@example.com", 2);
    expect(await setAsideToday()).toBe(2_000_000);
    await removeAiBudget("owner", "ana@example.com");
    expect(await setAsideToday()).toBe(0);
  });

  it("throws when it can't read the accounts", async () => {
    const sql = await getSql();
    await sql`alter table "user" rename to user_away`;
    try {
      await expect(setAsideToday()).rejects.toThrow();
    } finally {
      await sql`alter table user_away rename to "user"`;
    }
  });

  it("tells the board what is kept and what everyone else shares", async () => {
    let board = await listAiBudgets("owner");
    expect([board.setAsideUsd, board.openUsd, board.setAsideCut]).toEqual([0, 6.33, false]);
    await saveAiBudget("owner", "ana@example.com", 4);
    board = await listAiBudgets("owner");
    expect([board.setAsideUsd, board.openUsd, board.setAsideCut]).toEqual([4, 2.33, false]);
    await saveAiBudget("owner", "ana@example.com", 10);
    board = await listAiBudgets("owner");
    // At most two-thirds of the day is kept.
    expect([board.setAsideUsd, board.openUsd, board.setAsideCut]).toEqual([4.22, 2.11, true]);
    // With Claude off for everyone, nothing is said to be kept.
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0";
    board = await listAiBudgets("owner");
    expect([board.setAsideUsd, board.openUsd, board.setAsideCut]).toEqual([0, 6.33, false]);
  });
});
