import { describe, expect, it } from "vitest";
import { costMicroUsd, dailyCapMicroUsd, maxCostMicroUsd, microToCents } from "./claude-cost.ts";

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
