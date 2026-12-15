import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { thinkChat } from "./brain.server.ts";
import { personMeter, reserveSpend, settleSpend, spentToday } from "./budget.server.ts";
import { ownPotsToday } from "./budgets.server.ts";
import { askClaude, CLAUDE_PROVIDER } from "./claude.server.ts";
import { dailyCapMicroUsd, OPEN_POT_METER } from "./claude-cost.ts";
import { GROK_PROVIDER } from "./grok-cost.ts";
import { completeText } from "./grok.server.ts";
import { usageDay } from "./limits.ts";
import { meterPerson } from "./person.server.ts";
import { truncateAll } from "../../test/db.ts";
import { claudeMessage } from "../../test/fixtures/anthropic.ts";
import { xaiChat } from "../../test/fixtures/xai.ts";
import { seenTo, server } from "../../test/msw/server.ts";
import { asVisitor } from "../../test/request.ts";
import { seedUser } from "../../test/seed.ts";

/**
 * Each person gets their own share of the day's AI budget, so one or two heavy designers
 * can't spend the whole site's day and leave everyone else on the backup. These run the
 * shares against the real meter table.
 */

const CLAUDE_URL = "https://api.anthropic.com/v1/messages";
const XAI_URL = "https://api.x.ai/v1/chat/completions";
const hi = [{ role: "user" as const, content: "hi" }];

async function meterRows() {
  const sql = await getSql();
  return sql<{ provider: string; micro_usd: string | number; calls: number }>`
    select provider, micro_usd, calls from ai_spend order by provider
  `;
}

/** The person rows for one service, as [spend, calls], in no particular order. */
async function personRows(provider: string) {
  const rows = await meterRows();
  return rows
    .filter((row) => row.provider.startsWith(`${provider}:`) && row.provider !== OPEN_POT_METER)
    .map((row) => [Number(row.micro_usd), row.calls])
    .sort();
}

beforeEach(async () => {
  await truncateAll();
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
  asVisitor("203.0.113.7");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  // 1,000 in at $4/M and 200 out at $20/M: 8,000 millionths of a dollar a call.
  server.use(http.post(CLAUDE_URL, () => HttpResponse.json(claudeMessage("ok"))));
  server.use(http.post(XAI_URL, () => HttpResponse.json(xaiChat("from grok"))));
});

describe("each person's share of Claude", () => {
  it("charges a call to the person as well as the site", async () => {
    await askClaude({ system: "s", messages: hi, userId: "ada" });
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(8000);
    expect(await personRows(CLAUDE_PROVIDER)).toEqual([[8000, 1]]);
    // The row is named by a daily hash, never by the account id.
    expect((await meterRows()).some((row) => row.provider.includes("ada"))).toBe(false);
  });

  it("stops one person at their share and leaves the rest of the day for everyone else", async () => {
    // Each call holds about 8 cents before it starts, so a 10-cent share fits one call at a time.
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0.1";
    const ada = [];
    for (let index = 0; index < 15; index += 1) ada.push(Boolean(await askClaude({ system: "s", messages: hi, userId: "ada" })));
    // Real calls cost 0.8 cents, so Ada gets about 10 cents' worth, then nothing.
    expect(ada.filter(Boolean)).toHaveLength(13);
    expect(ada.slice(-2)).toEqual([false, false]);
    expect(await askClaude({ system: "s", messages: hi, userId: "bo" })).not.toBeNull();
    expect(await personRows(CLAUDE_PROVIDER)).toEqual([[104_000, 13], [8000, 1]]);
  });

  it("gives a signed-out visitor a share by address", async () => {
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0.01";
    expect(await askClaude({ system: "s", messages: hi })).not.toBeNull();
    expect(await askClaude({ system: "s", messages: hi })).not.toBeNull();
    expect(await askClaude({ system: "s", messages: hi })).toBeNull();
    asVisitor("198.51.100.9");
    expect(await askClaude({ system: "s", messages: hi })).not.toBeNull();
  });

  it("never gives a person more than the site has left", async () => {
    process.env.AI_CLAUDE_MONTHLY_USD = "30"; // $1 a day
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "50";
    expect(await reserveSpend(CLAUDE_PROVIDER, 1_000_000, 1_000_000)).toBe(true);
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).toBeNull();
    expect(seenTo("api.anthropic.com")).toEqual([]);
    // The site refused, so Ada's hold went straight back.
    expect(await personRows(CLAUDE_PROVIDER)).toEqual([[0, 0]]);
  });

  it("turns Claude off for everyone at a zero share", async () => {
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0";
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).toBeNull();
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("makes no paid call when it can't tell who is asking", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    delete process.env.BETTER_AUTH_SECRET;
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).toBeNull();
    process.env.XAI_API_KEY = "xai-test-key";
    expect(await completeText("hi", 50, "ada")).toBeNull();
    expect(seenTo("api.anthropic.com")).toEqual([]);
    expect(seenTo("api.x.ai")).toEqual([]);
  });

  it("settles the person's hold to what the call really cost", async () => {
    const share = { who: "u:test", capMicro: 1_000_000 };
    expect(await reserveSpend(CLAUDE_PROVIDER, 50_000, 5_000_000, new Date(), share)).toBe(true);
    await settleSpend(CLAUDE_PROVIDER, 50_000, 1234, new Date(), share.who);
    const rows = await meterRows();
    const person = rows.find((row) => row.provider === personMeter(CLAUDE_PROVIDER, "u:test"));
    expect(Number(person?.micro_usd)).toBe(1234);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(1234);
  });
});

describe("a bigger share for the people on the list", () => {
  async function callsUntilRefused(userId: string): Promise<number> {
    let made = 0;
    while (made < 100 && (await askClaude({ system: "s", messages: hi, userId }))) made += 1;
    return made;
  }

  it("gives Cheyenne a bigger day than everyone else by default", async () => {
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0.1";
    process.env.AI_CLAUDE_BIGGER_SHARE_DAILY_USD = "0.2";
    await seedUser("chey", "Chey@CheySociety.com");
    await seedUser("ada");
    // 0.8 cents a call: about 10 cents' worth for Ada, about 20 for Cheyenne.
    expect(await callsUntilRefused("ada")).toBe(13);
    expect(await callsUntilRefused("chey")).toBe(25);
  });

  it("follows the list and amount in the settings, and never goes past the site's day", async () => {
    process.env.AI_CLAUDE_BIGGER_SHARE_EMAILS = "bo@example.com, someone@else.test";
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0.1";
    process.env.AI_CLAUDE_BIGGER_SHARE_DAILY_USD = "50";
    process.env.AI_CLAUDE_MONTHLY_USD = "6"; // 20 cents a day
    await seedUser("chey", "chey@cheysociety.com");
    await seedUser("bo");
    // Cheyenne isn't on this list, so she has the usual share. Bo's $50 is a limit, not a
    // pot: it is held to the site's 20 cents, which he shares with everyone else.
    expect(await callsUntilRefused("chey")).toBe(13);
    expect(await callsUntilRefused("bo")).toBe(12);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(200_000);
    expect(await spentToday(OPEN_POT_METER)).toBe(200_000);
  });

  it("gives nothing extra for an email typed into sign-up but never proven", async () => {
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0.1";
    process.env.AI_CLAUDE_BIGGER_SHARE_DAILY_USD = "0.2";
    const sql = await getSql();
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
      values ('claimer', 'claimer', 'chey@cheysociety.com', false, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')
    `;
    // Made before the shop's grandfather cutoff, with mail off: the AI share still won't count it.
    expect(await callsUntilRefused("claimer")).toBe(13);
  });
});

describe("Grok's dollar meter", () => {
  beforeEach(() => {
    process.env.XAI_API_KEY = "xai-test-key";
  });

  it("adds what each call cost to today's meter, for the site and the person", async () => {
    expect(await completeText("name this shirt", 50, "ada")).toBe("from grok");
    // The fixture reports 12 in at $2/M and 8 out at $6/M.
    expect(await spentToday(GROK_PROVIDER)).toBe(12 * 2 + 8 * 6);
    expect(await personRows(GROK_PROVIDER)).toEqual([[72, 1]]);
  });

  it("makes no call once the day's Grok budget is spent", async () => {
    process.env.AI_GROK_MONTHLY_USD = "0";
    expect(await completeText("hi", 50, "ada")).toBeNull();
    expect(seenTo("api.x.ai")).toEqual([]);
  });

  it("stops one person at their Grok share", async () => {
    // A 180-token ask holds about 0.2 cents; a 0.3-cent share fits one hold at a time.
    process.env.AI_GROK_PERSON_DAILY_USD = "0.003";
    const results = [];
    for (let index = 0; index < 60; index += 1) results.push(await completeText("hi", 180, "ada"));
    expect(results.at(-1)).toBeNull();
    expect(results.filter(Boolean).length).toBeGreaterThan(1);
    expect(await completeText("hi", 180, "bo")).toBe("from grok");
  });

  it("hands the hold back when xAI refuses the request", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.post(XAI_URL, () => HttpResponse.json({}, { status: 400 })));
    expect(await completeText("hi", 50, "ada")).toBeNull();
    expect(await spentToday(GROK_PROVIDER)).toBe(0);
  });

  it("keeps the whole hold when the connection drops", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    server.use(http.post(XAI_URL, () => HttpResponse.error()));
    expect(await completeText("abc", 50, "ada")).toBeNull();
    // 3 characters is 1 token at $2/M, plus 50 tokens of answer and 50 of thinking at $6/M.
    expect(await spentToday(GROK_PROVIDER)).toBe(2 + 100 * 6);
  });
});

describe("the hand-off from Claude to Grok", () => {
  it("charges the same person on both when their Claude share runs out", async () => {
    process.env.XAI_API_KEY = "xai-test-key";
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0";
    const { thought } = await thinkChat("sys", hi, "ada");
    expect(thought?.by).toBe("grok");
    expect(seenTo("api.anthropic.com")).toEqual([]);
    expect(await personRows(GROK_PROVIDER)).toHaveLength(1);
  });
});

describe("an own pot, set in AI_CLAUDE_BUDGETS", () => {
  // Today's defaults: a $6.33 day and a $1.50 usual share. P has a proven $15 own pot.
  const day = 6_333_333;
  const now = new Date();

  /** A call that costs exactly its answer allowance: $1 for 50,000 tokens at $20/M. */
  function costsWhatItHolds() {
    server.use(
      http.post(CLAUDE_URL, async ({ request }) => {
        const body = (await request.json()) as { max_tokens: number };
        return HttpResponse.json(claudeMessage("ok", { input_tokens: 0, output_tokens: body.max_tokens }));
      }),
    );
  }

  /** One Claude call that costs `usd`; true when Claude answered. */
  async function claudeCall(userId: string, usd: number): Promise<boolean> {
    return Boolean(await askClaude({ system: "s", messages: hi, userId, maxTokens: Math.round(usd * 50_000) }));
  }

  /** How many calls of `usd` start before this person is refused. */
  async function callsUntilRefused(userId: string, usd: number): Promise<number> {
    let made = 0;
    while (made < 100 && (await claudeCall(userId, usd))) made += 1;
    return made;
  }

  /** What one account has spent on Claude today, from the row its cap is checked on. */
  async function spentBy(userId: string): Promise<number | null> {
    return spentToday(personMeter(CLAUDE_PROVIDER, meterPerson(usageDay(now), userId) ?? "none"));
  }

  beforeEach(async () => {
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15";
    costsWhatItHolds();
    await seedUser("p", "p@example.test");
    for (const id of ["ada", "bo", "cy", "dee", "eve"]) await seedUser(id);
  });

  it("lets P spend past the site's day up to her $15, then stops her at her own row", async () => {
    expect(dailyCapMicroUsd(process.env)).toBe(day);
    expect(await callsUntilRefused("p", 1)).toBe(15);
    expect(await spentBy("p")).toBe(15_000_000);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(15_000_000);
    expect(seenTo("api.anthropic.com")).toHaveLength(15);
  });

  it("never touches the open pot, so after her $15 everyone else still shares the whole day", async () => {
    expect(await callsUntilRefused("p", 1)).toBe(15);
    expect(await spentToday(OPEN_POT_METER)).toBe(0);
    // Everyone else: 50-cent calls, at most $1.50 each, the whole $6.33 between them.
    const others = [];
    for (const id of ["ada", "bo", "cy", "dee", "eve"]) others.push(await callsUntilRefused(id, 0.5));
    expect(others).toEqual([3, 3, 3, 3, 1]);
    for (const id of ["ada", "bo", "cy", "dee"]) expect(await spentBy(id)).toBe(1_500_000);
    expect(await spentToday(OPEN_POT_METER)).toBe(6_500_000);
    // The site's row keeps all of it: her $15 and everyone else's $6.50.
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(21_500_000);
  });

  it("holds everyone else together to the site's day though the site's row still has room", async () => {
    const others = [];
    for (const id of ["ada", "bo", "cy", "dee", "eve"]) others.push(await callsUntilRefused(id, 0.5));
    expect(others).toEqual([3, 3, 3, 3, 1]);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(6_500_000);
    // The site's row could take $21.33 today; P's $15 is all still there for her.
    expect(await callsUntilRefused("p", 1)).toBe(15);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(21_500_000);
  });

  it("holds a smaller own budget under the open pot and its own $1", async () => {
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15, small@example.test:1";
    await seedUser("small", "small@example.test");
    expect(await callsUntilRefused("small", 0.5)).toBe(2);
    expect(await spentToday(OPEN_POT_METER)).toBe(1_000_000);
    await truncateAll();
    await seedUser("small", "small@example.test");
    // With the open pot used up by others, her $1 doesn't get her past it.
    expect(await reserveSpend(CLAUDE_PROVIDER, day, day * 2, now, { who: "u:filler", capMicro: day, pool: { meter: OPEN_POT_METER, capMicro: day } })).toBe(true);
    expect(await claudeCall("small", 0.5)).toBe(false);
  });

  it("gives an unproven account with a $15 entry the usual share, the open pot and no room on the site's row", async () => {
    process.env.AI_CLAUDE_BUDGETS = "claimer@example.test:15";
    const sql = await getSql();
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
      values ('claimer', 'claimer', 'claimer@example.test', false, now(), now())
    `;
    expect(await callsUntilRefused("claimer", 0.5)).toBe(3);
    expect(await spentToday(OPEN_POT_METER)).toBe(1_500_000);
    // The site's row is held to the site's day: the unproven $15 adds nothing to it.
    await truncateAll();
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
      values ('claimer', 'claimer', 'claimer@example.test', false, now(), now())
    `;
    expect(await reserveSpend(CLAUDE_PROVIDER, day, day)).toBe(true);
    expect(await claudeCall("claimer", 0.5)).toBe(false);
  });

  it("gives P no Claude call while either kill switch is on", async () => {
    process.env.AI_CLAUDE_MONTHLY_USD = "0";
    expect(await claudeCall("p", 1)).toBe(false);
    delete process.env.AI_CLAUDE_MONTHLY_USD;
    process.env.AI_CLAUDE_PERSON_DAILY_USD = "0";
    expect(await claudeCall("p", 1)).toBe(false);
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });

  it("raises the site's row by both pots when two people have one", async () => {
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15, q@example.test:10";
    await seedUser("q", "q@example.test");
    expect(await callsUntilRefused("p", 1)).toBe(15);
    // With only P's pot on top, Q would stop at $21.33 on the site's row, after 7 calls.
    expect(await callsUntilRefused("q", 1)).toBe(10);
    expect(await callsUntilRefused("ada", 0.5)).toBe(3);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(26_500_000);
  });

  it("refuses P at the site's row, the day plus today's pots, while her own row still has room", async () => {
    // Everything but a millionth of $21.33 is already on the site's row; P's own row is empty.
    expect(await reserveSpend(CLAUDE_PROVIDER, day + 15_000_000 - 1, 100_000_000)).toBe(true);
    expect(await claudeCall("p", 1)).toBe(true);
    expect(await claudeCall("p", 1)).toBe(false);
    expect(await spentBy("p")).toBe(1_000_000);
    expect(seenTo("api.anthropic.com")).toHaveLength(1);
  });

  it("counts her pot on the site's row from her first call after she is proven, before the minute's answer catches up", async () => {
    const sql = await getSql();
    await sql`update "user" set "emailVerified" = false where id = 'p'`;
    // Kept for a minute: no pot today, as far as this server knows.
    expect(await ownPotsToday()).toBe(0);
    // She proves her email by the link or the Grok gate, which doesn't clear what is kept.
    await sql`update "user" set "emailVerified" = true where id = 'p'`;
    expect(await ownPotsToday()).toBe(0);
    // Everyone else has used the whole site's day; her calls come on top of it, not out of it.
    expect(await reserveSpend(CLAUDE_PROVIDER, day, day * 2, now, { who: "u:filler", capMicro: day, pool: { meter: OPEN_POT_METER, capMicro: day } })).toBe(true);
    expect(await callsUntilRefused("p", 1)).toBe(15);
    expect(await spentToday(OPEN_POT_METER)).toBe(day);
  });

  it("can stop Claude for everyone else until midnight when her pot is taken away mid-day", async () => {
    // Accepted: what she already spent still sits on the site's row, now held to the site's day.
    expect(await callsUntilRefused("p", 1)).toBe(15);
    delete process.env.AI_CLAUDE_BUDGETS;
    expect(await claudeCall("ada", 0.5)).toBe(false);
    expect(seenTo("api.anthropic.com")).toHaveLength(15);
  });

  it("treats the bigger-share list's $4 as a limit under the open pot, not a pot", async () => {
    await seedUser("chey", "chey@cheysociety.com"); // on the default list at $4
    expect(await callsUntilRefused("chey", 1)).toBe(4);
    expect(await spentBy("chey")).toBe(4_000_000);
    expect(await spentToday(OPEN_POT_METER)).toBe(4_000_000);
    // What she spent comes out of everyone else's day.
    expect(await callsUntilRefused("ada", 0.5)).toBe(3);
    expect(await callsUntilRefused("bo", 0.5)).toBe(2);
    expect(await spentToday(OPEN_POT_METER)).toBe(6_500_000);
  });
});
