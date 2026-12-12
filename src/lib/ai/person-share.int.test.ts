import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { thinkChat } from "./brain.server.ts";
import { personMeter, reserveSpend, settleSpend, spentToday } from "./budget.server.ts";
import { askClaude, CLAUDE_PROVIDER } from "./claude.server.ts";
import { dailyCapMicroUsd, OPEN_POT_METER, openPotMicroUsd, personCapForEmail } from "./claude-cost.ts";
import { GROK_PROVIDER } from "./grok-cost.ts";
import { completeText } from "./grok.server.ts";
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
    // Cheyenne isn't on this list, so she has the usual share. Bo's $50 is held to the
    // site's 20 cents, and two-thirds of the day is kept for him, so Cheyenne shares the
    // other 6.7 cents (9 calls start under it); Bo has the rest of the site's day.
    expect(await callsUntilRefused("chey")).toBe(9);
    expect(await callsUntilRefused("bo")).toBe(16);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(200_000);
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

describe("a bigger budget set aside from the site's day", () => {
  // Today's defaults: a $6.33 day and a $1.50 usual share. P has a proven $4 budget, so
  // $4 is kept for her and everyone else shares the other $2.33.
  const day = 6_333_333;
  const usual = 1_500_000;
  const pool = { meter: OPEN_POT_METER, capMicro: 2_333_333 };
  const now = new Date();

  /** One call that costs exactly what it held. */
  async function spend(who: string, capMicro: number, amount: number, open?: typeof pool): Promise<boolean> {
    if (!(await reserveSpend(CLAUDE_PROVIDER, amount, day, now, { who, capMicro, pool: open }))) return false;
    await settleSpend(CLAUDE_PROVIDER, amount, amount, now, who, open?.meter);
    return true;
  }

  /** Every row with something on it. A refused first hold can leave an empty row behind. */
  async function rowsNow() {
    return (await meterRows())
      .map((row) => [row.provider, Number(row.micro_usd), row.calls])
      .filter(([, micro, calls]) => micro !== 0 || calls !== 0);
  }

  it("works out the open pot from today's defaults", () => {
    expect(dailyCapMicroUsd(process.env)).toBe(day);
    expect(openPotMicroUsd(process.env, 4_000_000)).toBe(pool.capMicro);
  });

  it("stops everyone else at the open pot, though the site's day still has room", async () => {
    expect(await spend("u:ada", usual, 1_500_000, pool)).toBe(true);
    expect(await spend("u:bo", usual, 833_333, pool)).toBe(true);
    const before = await rowsNow();
    expect(await spend("u:bo", usual, 100_000, pool)).toBe(false);
    expect(await spend("u:cy", usual, 100_000, pool)).toBe(false);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(2_333_333);
    // The refused calls handed the person holds back: every row reads as before.
    expect(await rowsNow()).toEqual(before);
  });

  it("still lets P spend her $4 once everyone else has used theirs, then stops her at her own row", async () => {
    expect(await spend("u:ada", usual, 1_500_000, pool)).toBe(true);
    expect(await spend("u:bo", usual, 833_333, pool)).toBe(true);
    for (let call = 0; call < 4; call += 1) expect(await spend("u:p", 4_000_000, 1_000_000)).toBe(true);
    expect(await spend("u:p", 4_000_000, 1)).toBe(false);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(day);
    expect(await spentToday(personMeter(CLAUDE_PROVIDER, "u:p"))).toBe(4_000_000);
    // P is never held by the open pot.
    expect(await spentToday(OPEN_POT_METER)).toBe(2_333_333);
  });

  it("stops P at her own budget while the site's day still has room", async () => {
    for (let call = 0; call < 4; call += 1) expect(await spend("u:p", 4_000_000, 1_000_000)).toBe(true);
    expect(await spend("u:p", 4_000_000, 1)).toBe(false);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(4_000_000);
  });

  it("lets P borrow open room nobody used, up to her own budget and never past the site's day", async () => {
    // A $5 budget: $4.22 is kept (two-thirds of the day), and she may use all $5 when others are idle.
    const five = personCapForEmail("p@example.com", { AI_CLAUDE_BUDGETS: "p@example.com:5" });
    for (let call = 0; call < 5; call += 1) expect(await spend("u:p", five, 1_000_000)).toBe(true);
    expect(await spend("u:p", five, 1)).toBe(false);
    // A $10 budget is held to the site's day.
    const ten = personCapForEmail("q@example.com", { AI_CLAUDE_BUDGETS: "q@example.com:10" });
    expect(ten).toBe(day);
    expect(await spend("u:q", ten, 1_333_333)).toBe(true);
    expect(await spend("u:q", ten, 1)).toBe(false);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(day);
  });

  it("hands back the person's and the pot's holds when the site's day refuses", async () => {
    expect(await reserveSpend(CLAUDE_PROVIDER, day, day)).toBe(true);
    const before = await rowsNow();
    expect(await spend("u:ada", usual, 100_000, pool)).toBe(false);
    expect(await rowsNow()).toEqual(before);
  });

  it("refuses an empty open pot without writing anything", async () => {
    expect(await spend("u:ada", usual, 100_000, { meter: OPEN_POT_METER, capMicro: 0 })).toBe(false);
    expect(await rowsNow()).toEqual([]);
  });

  it("holds people without their own budget under the open pot, and Cheyenne under her own row", async () => {
    await seedUser("chey", "chey@cheysociety.com"); // on the default list at $4
    await seedUser("ada");
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).not.toBeNull();
    expect(await spentToday(OPEN_POT_METER)).toBe(8000);
    expect(await askClaude({ system: "s", messages: hi, userId: "chey" })).not.toBeNull();
    expect(await spentToday(OPEN_POT_METER)).toBe(8000);
    expect(await spentToday(CLAUDE_PROVIDER)).toBe(16_000);
    // Everyone else uses the open pot up; Ada falls back, Cheyenne still gets Claude.
    expect(await spend("u:filler", pool.capMicro, pool.capMicro, pool)).toBe(true);
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).toBeNull();
    expect(seenTo("api.anthropic.com")).toHaveLength(2);
    expect(await askClaude({ system: "s", messages: hi, userId: "chey" })).not.toBeNull();
  });

  it("holds everyone on the open pot, capped at the whole day, when nothing is set aside", async () => {
    // Cheyenne is on the default list but has no account here, so nothing is kept.
    await seedUser("ada");
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).not.toBeNull();
    expect(await spentToday(OPEN_POT_METER)).toBe(8000);
    // Others may use the whole day: the pot stops nobody before the site does.
    expect(await spend("u:filler", day, day - 8001, { meter: OPEN_POT_METER, capMicro: day })).toBe(true);
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).not.toBeNull();
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).toBeNull();
  });

  it("keeps nothing for an account that hasn't proven its email", async () => {
    const sql = await getSql();
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
      values ('claimer', 'claimer', 'chey@cheysociety.com', false, now(), now())
    `;
    // Others have spent past what would be the open pot if $4 were kept; Ada still gets Claude.
    expect(await spend("u:filler", day, 2_400_000, { meter: OPEN_POT_METER, capMicro: day })).toBe(true);
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).not.toBeNull();
  });

  it("protects her reserve from the moment her account is proven, counting what others spent before", async () => {
    const sql = await getSql();
    await sql`
      insert into "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt")
      values ('chey', 'chey', 'chey@cheysociety.com', false, now(), now())
    `;
    await seedUser("ada");
    // Before she is proven, nothing is kept: others spend $5.90 of the $6.33 day.
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).not.toBeNull();
    expect(await spend("u:filler", day, 5_892_000, { meter: OPEN_POT_METER, capMicro: day })).toBe(true);
    expect(await spentToday(OPEN_POT_METER)).toBe(5_900_000);
    // Her account is proven (an admin vouches); the kept $4 now counts the $5.90 already spent.
    await sql`update "user" set "emailVerified" = true where id = 'chey'`;
    delete (globalThis as Record<string, unknown>).__srClaudeSetAside;
    expect(await askClaude({ system: "s", messages: hi, userId: "ada" })).toBeNull();
    const calls = seenTo("api.anthropic.com").length;
    expect(await askClaude({ system: "s", messages: hi, userId: "chey" })).not.toBeNull();
    expect(seenTo("api.anthropic.com")).toHaveLength(calls + 1);
  });
});
