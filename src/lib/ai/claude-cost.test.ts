import { describe, expect, it } from "vitest";
import {
  DEFAULT_BIGGER_SHARE_EMAILS,
  OPEN_POT_METER,
  costMicroUsd,
  dailyCapMicroUsd,
  maxCostMicroUsd,
  microToCents,
  namedBudgetFor,
  ownPotFor,
  ownPotForEmail,
  parsePersonBudgets,
  personCapForEmail,
} from "./claude-cost.ts";

describe("what a Claude call costs", () => {
  it("prices each kind of token at its own rate", () => {
    // 1,000 input at $4/M is 4,000 micro; 200 output at $20/M is 4,000 micro.
    expect(costMicroUsd({ input_tokens: 1000, output_tokens: 200 })).toBe(8000);
    // Cached reads are a twentieth of fresh input; cache writes cost a quarter more.
    expect(costMicroUsd({ cache_read_input_tokens: 1000 })).toBe(200);
    expect(costMicroUsd({ cache_creation_input_tokens: 1000 })).toBe(5000);
  });

  it("rounds up and ignores missing or nonsense counts", () => {
    expect(costMicroUsd({ cache_read_input_tokens: 1 })).toBe(1);
    expect(costMicroUsd({ input_tokens: null, output_tokens: -5 })).toBe(0);
    expect(costMicroUsd({ input_tokens: Number.NaN, output_tokens: 1.9 })).toBe(20);
    expect(costMicroUsd(null)).toBe(0);
    expect(costMicroUsd(undefined)).toBe(0);
  });

  it("shows cents for the logs", () => {
    expect(microToCents(8000)).toBe(0.8);
    expect(microToCents(123_456)).toBe(12.35);
  });
});

describe("how much Claude may spend in a day", () => {
  it("is a thirtieth of $190 by default", () => {
    expect(dailyCapMicroUsd({})).toBe(Math.floor((190 / 30) * 1_000_000));
  });

  it("follows AI_CLAUDE_MONTHLY_USD, and 0 switches Claude off", () => {
    expect(dailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "30" })).toBe(1_000_000);
    expect(dailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "0" })).toBe(0);
  });

  it("falls back to the default, never to no limit, when the setting is unreadable", () => {
    const fallback = dailyCapMicroUsd({});
    expect(dailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "lots" })).toBe(fallback);
    expect(dailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "-5" })).toBe(fallback);
    expect(dailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "  " })).toBe(fallback);
    expect(dailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "1e9" })).toBe(Math.floor((10_000 / 30) * 1_000_000));
  });

  it("holds the most a call could cost before it starts", () => {
    // 3,000 characters is at most 1,000 tokens at the cache-write rate, plus all 4,000 output tokens.
    expect(maxCostMicroUsd(3000, 4000)).toBe(1000 * 5 + 4000 * 20);
    expect(maxCostMicroUsd(1, 0)).toBe(5);
    expect(maxCostMicroUsd(-10, -10)).toBe(0);
  });
});

describe("per-person Claude budgets", () => {
  it("reads email:dollars pairs and skips anything it can't read", () => {
    const budgets = parsePersonBudgets(" Ana@Example.com:10, bo@example.com:$2.50;\ncy@example.com:0, bad, nope:5, dee@example.com:lots, eve@example.com: ");
    expect([...budgets]).toEqual([
      ["ana@example.com", 10_000_000],
      ["bo@example.com", 2_500_000],
      ["cy@example.com", 0],
    ]);
    expect(parsePersonBudgets(undefined).size).toBe(0);
    expect(parsePersonBudgets("big@example.com:99999").get("big@example.com")).toBe(10_000_000_000);
  });

  it("takes the budgets page first, then the setting, then the older bigger-share list", () => {
    const env = { AI_CLAUDE_BUDGETS: "ana@example.com:3", AI_CLAUDE_BIGGER_SHARE_EMAILS: "ana@example.com,bo@example.com" };
    const saved = new Map([["ana@example.com", 5_000_000]]);
    expect(namedBudgetFor("ANA@example.com", env, saved)).toEqual({ micro: 5_000_000, source: "page" });
    expect(namedBudgetFor("ana@example.com", env)).toEqual({ micro: 3_000_000, source: "setting" });
    expect(namedBudgetFor("bo@example.com", env)).toEqual({ micro: 4_000_000, source: "list" });
    expect(namedBudgetFor("cy@example.com", env)).toBeNull();
    expect(namedBudgetFor(null, env)).toBeNull();
  });

  it("holds a page or list budget to the site's day, and a zero usual share still turns everyone off", () => {
    const saved = new Map([["ana@example.com", 10_000_000]]);
    // The default site cap is $190 a month, $6.33 a day.
    expect(personCapForEmail("ana@example.com", {}, saved)).toBe(6_333_333);
    expect(personCapForEmail("ana@example.com", { AI_CLAUDE_MONTHLY_USD: "300" }, saved)).toBe(10_000_000);
    expect(personCapForEmail("ana@example.com", { AI_CLAUDE_PERSON_DAILY_USD: "0" }, saved)).toBe(0);
    expect(personCapForEmail("bo@example.com", { AI_CLAUDE_BIGGER_SHARE_EMAILS: "bo@example.com", AI_CLAUDE_BIGGER_SHARE_DAILY_USD: "20" })).toBe(6_333_333);
    // A budget can also be smaller than the usual share.
    expect(personCapForEmail("ana@example.com", {}, new Map([["ana@example.com", 500_000]]))).toBe(500_000);
  });
});

describe("an own pot, set in AI_CLAUDE_BUDGETS", () => {
  const env = {}; // $6.33 a day, $1.50 usual share

  it("is the whole amount above the usual share, past the site's day, and nothing at or under it", () => {
    expect(ownPotFor(15_000_000, env)).toBe(15_000_000);
    expect(ownPotFor(1_500_001, env)).toBe(1_500_001);
    expect(ownPotFor(1_500_000, env)).toBe(0);
    expect(ownPotFor(1_000_000, env)).toBe(0);
    expect(ownPotFor(0, env)).toBe(0);
  });

  it("is nothing while either kill switch has Claude off", () => {
    expect(ownPotFor(15_000_000, { AI_CLAUDE_MONTHLY_USD: "0" })).toBe(0);
    expect(ownPotFor(15_000_000, { AI_CLAUDE_PERSON_DAILY_USD: "0" })).toBe(0);
  });

  it("comes only from the setting, never from the page or the bigger-share list", () => {
    const setting = { AI_CLAUDE_BUDGETS: "p@example.test:15, small@example.test:1" };
    expect(ownPotForEmail(" P@Example.test ", setting)).toBe(15_000_000);
    expect(ownPotForEmail("small@example.test", setting)).toBe(0);
    expect(ownPotForEmail("nobody@example.test", setting)).toBe(0);
    expect(ownPotForEmail(null, setting)).toBe(0);
    // The list's $4 is a limit, not a pot.
    expect(ownPotForEmail(DEFAULT_BIGGER_SHARE_EMAILS, {})).toBe(0);
    expect(ownPotForEmail("l@example.test", { AI_CLAUDE_BIGGER_SHARE_EMAILS: "l@example.test", AI_CLAUDE_BIGGER_SHARE_DAILY_USD: "20" })).toBe(0);
  });

  it("caps each person at their pot, past the site's day; smaller budgets and the usual share as before", () => {
    const setting = { AI_CLAUDE_BUDGETS: "p@example.test:15, small@example.test:1" };
    expect(personCapForEmail("p@example.test", setting)).toBe(15_000_000);
    expect(personCapForEmail("small@example.test", setting)).toBe(1_000_000);
    expect(personCapForEmail("ana@example.test", setting)).toBe(1_500_000);
    expect(personCapForEmail("p@example.test", { ...setting, AI_CLAUDE_MONTHLY_USD: "0" })).toBe(0);
    expect(personCapForEmail("p@example.test", { ...setting, AI_CLAUDE_PERSON_DAILY_USD: "0" })).toBe(0);
    // A lower monthly budget doesn't lower the pot; only 0 stops it.
    expect(personCapForEmail("p@example.test", { ...setting, AI_CLAUDE_MONTHLY_USD: "60" })).toBe(15_000_000);
  });

  it("wins over a page budget for the same person, bigger or smaller", () => {
    const setting = { AI_CLAUDE_BUDGETS: "p@example.test:15" };
    expect(personCapForEmail("p@example.test", setting, new Map([["p@example.test", 20_000_000]]))).toBe(15_000_000);
    expect(personCapForEmail("p@example.test", setting, new Map([["p@example.test", 0]]))).toBe(15_000_000);
    // A page budget of $20 on its own is no pot: it is held to the site's day.
    expect(personCapForEmail("q@example.test", setting, new Map([["q@example.test", 20_000_000]]))).toBe(6_333_333);
  });

  it("reads a setting past $10,000 as $10,000, and that is the pot", () => {
    const setting = { AI_CLAUDE_BUDGETS: "x@y.z:20000" };
    expect(parsePersonBudgets(setting.AI_CLAUDE_BUDGETS).get("x@y.z")).toBe(10_000_000_000);
    expect(ownPotForEmail("x@y.z", setting)).toBe(10_000_000_000);
    expect(personCapForEmail("x@y.z", setting)).toBe(10_000_000_000);
  });

  it("uses a meter row no person's row can be named", () => {
    expect(OPEN_POT_METER).toBe("claude:open");
    expect(OPEN_POT_METER).not.toMatch(/^claude:[uv]:/);
  });
});
