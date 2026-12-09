import { describe, expect, it } from "vitest";
import { personCapForEmail, personDailyCapMicroUsd } from "./claude-cost.ts";
import { grokCostMicroUsd, grokDailyCapMicroUsd, grokMaxCostMicroUsd, grokPersonDailyCapMicroUsd } from "./grok-cost.ts";

describe("what a Grok call costs", () => {
  it("prices input, cached input, answer and thinking", () => {
    expect(grokCostMicroUsd({ prompt_tokens: 1000, completion_tokens: 100 })).toBe(1000 * 2 + 100 * 6);
    expect(
      grokCostMicroUsd({
        prompt_tokens: 1000,
        completion_tokens: 100,
        prompt_tokens_details: { cached_tokens: 400 },
        completion_tokens_details: { reasoning_tokens: 50 },
      }),
    ).toBe(600 * 2 + Math.ceil(400 * 0.3) + 150 * 6);
  });

  it("reads missing or junk usage as nothing, and never counts more cached tokens than were sent", () => {
    expect(grokCostMicroUsd(null)).toBe(0);
    expect(grokCostMicroUsd({ prompt_tokens: -5, completion_tokens: Number.NaN })).toBe(0);
    expect(grokCostMicroUsd({ prompt_tokens: 10, prompt_tokens_details: { cached_tokens: 99 } })).toBe(3);
  });

  it("holds the most a call could cost, thinking included", () => {
    expect(grokMaxCostMicroUsd(300, 180)).toBe(100 * 2 + 360 * 6);
  });
});

describe("the daily Grok and per-person caps", () => {
  it("defaults to $3 a day for the site and 50 cents a person", () => {
    expect(grokDailyCapMicroUsd({})).toBe(3_000_000);
    expect(grokPersonDailyCapMicroUsd({})).toBe(500_000);
  });

  it("reads the settings, and never gives a person more than the site", () => {
    expect(grokDailyCapMicroUsd({ AI_GROK_MONTHLY_USD: "30" })).toBe(1_000_000);
    expect(grokPersonDailyCapMicroUsd({ AI_GROK_MONTHLY_USD: "3", AI_GROK_PERSON_DAILY_USD: "5" })).toBe(100_000);
    expect(grokDailyCapMicroUsd({ AI_GROK_MONTHLY_USD: "0" })).toBe(0);
    expect(grokDailyCapMicroUsd({ AI_GROK_MONTHLY_USD: "lots" })).toBe(3_000_000);
  });

  it("gives each person $1.50 of Claude a day unless told otherwise", () => {
    expect(personDailyCapMicroUsd({})).toBe(1_500_000);
    expect(personDailyCapMicroUsd({ AI_CLAUDE_PERSON_DAILY_USD: "0.25" })).toBe(250_000);
    expect(personDailyCapMicroUsd({ AI_CLAUDE_PERSON_DAILY_USD: "0" })).toBe(0);
    expect(personDailyCapMicroUsd({ AI_CLAUDE_PERSON_DAILY_USD: "-1" })).toBe(1_500_000);
    // $30 a month is $1 a day, so the person's share stops there.
    expect(personDailyCapMicroUsd({ AI_CLAUDE_MONTHLY_USD: "30" })).toBe(1_000_000);
  });

  it("gives the bigger-share list $4 a day, Cheyenne by default, any letter case", () => {
    expect(personCapForEmail("chey@cheysociety.com", {})).toBe(4_000_000);
    expect(personCapForEmail(" CHEY@cheysociety.com ", {})).toBe(4_000_000);
    expect(personCapForEmail("ada@example.com", {})).toBe(1_500_000);
    expect(personCapForEmail(null, {})).toBe(1_500_000);
    expect(personCapForEmail("ada@example.com", { AI_CLAUDE_BIGGER_SHARE_EMAILS: "ada@example.com" })).toBe(4_000_000);
    expect(personCapForEmail("chey@cheysociety.com", { AI_CLAUDE_BIGGER_SHARE_EMAILS: "" })).toBe(1_500_000);
    expect(personCapForEmail("chey@cheysociety.com", { AI_CLAUDE_BIGGER_SHARE_DAILY_USD: "100" })).toBe(6_333_333);
    // Turning Claude off for everyone turns it off for the list too.
    expect(personCapForEmail("chey@cheysociety.com", { AI_CLAUDE_PERSON_DAILY_USD: "0" })).toBe(0);
  });
});
