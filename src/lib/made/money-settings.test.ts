import { afterEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_PRICES, claudePrices, costMicroUsd, maxCostMicroUsd } from "../ai/claude-cost.ts";
import { GROK_PRICES, grokCostMicroUsd, grokMaxCostMicroUsd, grokPrices } from "../ai/grok-cost.ts";
import { DEFAULT_FEES, floorCents, keepFor, pieceSplit, splitOrder } from "../stores/pricing.ts";
import { splitRetail } from "./math.ts";
import {
  FEE_SETTINGS,
  inspectNumberSetting,
  MONEY_SETTINGS,
  readMoneyFees,
  readMoneyReport,
  readNumberSetting,
} from "./money-settings.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("card fee and shipping allowance settings", () => {
  it("are today's numbers when nothing is set", () => {
    expect(readMoneyFees({})).toEqual({
      cardFeeBps: 290,
      cardFeeFixedCents: 30,
      shippingAllowanceCents: 2500,
    });
    expect(readMoneyFees({})).toEqual(DEFAULT_FEES);
  });

  it("falls back to the default on a typo, never to the low end", () => {
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "abc" }).cardFeeBps).toBe(290);
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "  " }).cardFeeBps).toBe(290);
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "3.5 percent" }).cardFeeBps).toBe(290);
    expect(readMoneyFees({ MONEY_CARD_FEE_FIXED_CENTS: "thirty" }).cardFeeFixedCents).toBe(30);
    expect(readMoneyFees({ MONEY_SHIPPING_ALLOWANCE_CENTS: "" }).shippingAllowanceCents).toBe(2500);
  });

  it("clamps out-of-range numbers to the range", () => {
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "-5" }).cardFeeBps).toBe(0);
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "99" }).cardFeeBps).toBe(1000);
    expect(readMoneyFees({ MONEY_CARD_FEE_FIXED_CENTS: "500" }).cardFeeFixedCents).toBe(100);
    expect(readMoneyFees({ MONEY_SHIPPING_ALLOWANCE_CENTS: "-1" }).shippingAllowanceCents).toBe(0);
    expect(readMoneyFees({ MONEY_SHIPPING_ALLOWANCE_CENTS: "20000" }).shippingAllowanceCents).toBe(
      10_000,
    );
  });

  it("takes a percent sign only on the percent, and a dollar sign only on AI prices", () => {
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "2.9%" }).cardFeeBps).toBe(290);
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "3.5%" }).cardFeeBps).toBe(350);
    expect(claudePrices({ CLAUDE_PRICE_INPUT_USD_PER_MTOK: "$4.5" }).input).toBe(4.5);
    // "$0.30" in a cents setting is not 0 cents, and "$25" is not 25 cents: both are unreadable.
    expect(readMoneyFees({ MONEY_CARD_FEE_FIXED_CENTS: "$0.30" }).cardFeeFixedCents).toBe(30);
    expect(readMoneyFees({ MONEY_SHIPPING_ALLOWANCE_CENTS: "$25" }).shippingAllowanceCents).toBe(
      2500,
    );
    expect(readMoneyFees({ MONEY_CARD_FEE_FIXED_CENTS: "30%" }).cardFeeFixedCents).toBe(30);
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "$3" }).cardFeeBps).toBe(290);
    expect(readMoneyFees({ MONEY_CARD_FEE_PERCENT: "3,5" }).cardFeeBps).toBe(290);
    expect(claudePrices({ CLAUDE_PRICE_INPUT_USD_PER_MTOK: "6%" }).input).toBe(4);
  });

  it("says whether a setting was left out, used, unreadable or held to its range", () => {
    const percent = FEE_SETTINGS.cardFeePercent;
    expect(inspectNumberSetting({}, percent)).toEqual({ value: 2.9, status: "default" });
    expect(inspectNumberSetting({ MONEY_CARD_FEE_PERCENT: "3.5" }, percent)).toEqual({
      value: 3.5,
      status: "used",
    });
    expect(inspectNumberSetting({ MONEY_CARD_FEE_PERCENT: "abc" }, percent)).toEqual({
      value: 2.9,
      status: "unreadable",
    });
    expect(inspectNumberSetting({ MONEY_CARD_FEE_PERCENT: "99" }, percent)).toEqual({
      value: 10,
      status: "held",
    });
    expect(readNumberSetting({ MONEY_CARD_FEE_PERCENT: "-5" }, percent)).toBe(0);
  });

  it("changes a $40 split by the expected cents at 3.5 percent", () => {
    const fees = readMoneyFees({ MONEY_CARD_FEE_PERCENT: "3.5" });
    expect(fees.cardFeeBps).toBe(350);
    // 2.9% of $40 is 116 cents, 3.5% is 140: the fee goes from 146 to 170 cents.
    const before = pieceSplit(4000, 1800, 0);
    const after = pieceSplit(4000, 1800, 0, fees);
    expect(before.cardFeeCents).toBe(146);
    expect(after.cardFeeCents).toBe(170);
    expect(before.makerCents - after.makerCents).toBe(24);
    // The estimate on a piece page moves the same way.
    expect(splitRetail(4000, 2.2, fees).cardFeeCents - splitRetail(4000, 2.2).cardFeeCents).toBe(
      24,
    );
  });

  it("raises the floor with the fee and the shipping allowance", () => {
    const open = { houseBps: 0, minKeepCents: 0 };
    const dearer = { ...open, fees: readMoneyFees({ MONEY_CARD_FEE_PERCENT: "10" }) };
    expect(floorCents(1560, open)).toBe(1800);
    expect(floorCents(1560, dearer)).toBeGreaterThan(1800);
    expect(keepFor(1800, 1560, dearer)).toBeLessThan(0);
    const noAllowance = { ...open, fees: { ...DEFAULT_FEES, shippingAllowanceCents: 0 } };
    expect(keepFor(1800, 1560, noAllowance)).toBeGreaterThan(keepFor(1800, 1560, open));
  });

  it("splits an order at the live rate, and the lines still add up to the real fee", () => {
    const fees = readMoneyFees({ MONEY_CARD_FEE_PERCENT: "4", MONEY_CARD_FEE_FIXED_CENTS: "50" });
    const lines = splitOrder(
      [
        { key: "a", quantity: 1, unitCents: 3500, makingCents: 1560 },
        { key: "b", quantity: 2, unitCents: 2500, makingCents: 1100 },
      ],
      0,
      845,
      fees,
    );
    const total = lines.reduce((sum, line) => sum + line.cardFeeCents, 0);
    expect(total).toBe(Math.round((3500 + 5000 + 845) * 0.04) + 50);
  });
});

describe("AI price settings", () => {
  it("are the list prices when nothing is set", () => {
    expect(claudePrices({})).toEqual(CLAUDE_PRICES);
    expect(grokPrices({})).toEqual(GROK_PRICES);
  });

  it("never go below the list price, so the spend caps never under-count", () => {
    expect(claudePrices({ CLAUDE_PRICE_INPUT_USD_PER_MTOK: "1" }).input).toBe(CLAUDE_PRICES.input);
    expect(claudePrices({ CLAUDE_PRICE_OUTPUT_USD_PER_MTOK: "-3" }).output).toBe(
      CLAUDE_PRICES.output,
    );
    expect(grokPrices({ GROK_PRICE_OUTPUT_USD_PER_MTOK: "0" }).output).toBe(GROK_PRICES.output);
  });

  it("take a higher price, up to ten times the list price, and ignore a typo", () => {
    expect(claudePrices({ CLAUDE_PRICE_INPUT_USD_PER_MTOK: "6" }).input).toBe(6);
    expect(claudePrices({ CLAUDE_PRICE_CACHE_READ_USD_PER_MTOK: "100" }).cacheRead).toBe(2);
    expect(claudePrices({ CLAUDE_PRICE_CACHE_WRITE_USD_PER_MTOK: "abc" }).cacheWrite).toBe(5);
    expect(grokPrices({ GROK_PRICE_CACHED_INPUT_USD_PER_MTOK: "0.6" }).cachedInput).toBe(0.6);
    expect(grokPrices({ GROK_PRICE_INPUT_USD_PER_MTOK: "1000" }).input).toBe(20);
  });

  it("are what the meters charge, read from the settings at call time", () => {
    expect(costMicroUsd({ input_tokens: 1000 })).toBe(4000);
    vi.stubEnv("CLAUDE_PRICE_INPUT_USD_PER_MTOK", "8");
    vi.stubEnv("CLAUDE_PRICE_OUTPUT_USD_PER_MTOK", "30");
    expect(costMicroUsd({ input_tokens: 1000 })).toBe(8000);
    // The hold before a call: 300 characters is 100 tokens at the dearest input rate (input
    // at 8 is now above the cache write at 5), plus output.
    expect(maxCostMicroUsd(300, 10)).toBe(100 * 8 + 10 * 30);
    vi.stubEnv("GROK_PRICE_OUTPUT_USD_PER_MTOK", "12");
    expect(grokCostMicroUsd({ completion_tokens: 100 })).toBe(1200);
  });

  it("hold at least what any call can charge, whichever input rate is dearest", () => {
    // Input raised to 40, above the cache write at 5: 1,000 input tokens charge 40,000.
    const claude = claudePrices({ CLAUDE_PRICE_INPUT_USD_PER_MTOK: "40" });
    const hold = maxCostMicroUsd(3000, 100, claude);
    for (const usage of [
      { input_tokens: 1000, output_tokens: 100 },
      { cache_creation_input_tokens: 1000, output_tokens: 100 },
      { cache_read_input_tokens: 1000, output_tokens: 100 },
    ]) {
      expect(costMicroUsd(usage, claude)).toBeLessThanOrEqual(hold);
    }
    expect(hold).toBe(1000 * 40 + 100 * 20);
    // Grok's cached input raised to 3, above regular input at 2.
    const grok = grokPrices({ GROK_PRICE_CACHED_INPUT_USD_PER_MTOK: "3" });
    const grokHold = grokMaxCostMicroUsd(3000, 100, grok);
    expect(
      grokCostMicroUsd(
        {
          prompt_tokens: 1000,
          prompt_tokens_details: { cached_tokens: 1000 },
          completion_tokens: 100,
        },
        grok,
      ),
    ).toBeLessThanOrEqual(grokHold);
    expect(grokHold).toBe(1000 * 3 + 100 * 2 * 6);
  });
});

describe("the list of money settings", () => {
  it("names every new setting once", () => {
    expect(MONEY_SETTINGS.map((setting) => setting.name)).toEqual([
      "MONEY_CARD_FEE_PERCENT",
      "MONEY_CARD_FEE_FIXED_CENTS",
      "MONEY_SHIPPING_ALLOWANCE_CENTS",
      "CLAUDE_PRICE_INPUT_USD_PER_MTOK",
      "CLAUDE_PRICE_OUTPUT_USD_PER_MTOK",
      "CLAUDE_PRICE_CACHE_WRITE_USD_PER_MTOK",
      "CLAUDE_PRICE_CACHE_READ_USD_PER_MTOK",
      "GROK_PRICE_INPUT_USD_PER_MTOK",
      "GROK_PRICE_CACHED_INPUT_USD_PER_MTOK",
      "GROK_PRICE_OUTPUT_USD_PER_MTOK",
    ]);
  });
});

describe("the money report", () => {
  const row = (env: Record<string, string>, name: string) =>
    readMoneyReport(env).find((item) => item.name === name);

  it("shows the fee numbers actually charged, after rounding", () => {
    expect(row({ MONEY_CARD_FEE_PERCENT: "2.955" }, "MONEY_CARD_FEE_PERCENT")).toMatchObject({
      unit: "percent",
      status: "used",
      value: 2.96,
    });
    expect(row({ MONEY_CARD_FEE_FIXED_CENTS: "30.4" }, "MONEY_CARD_FEE_FIXED_CENTS")).toMatchObject(
      {
        unit: "cents",
        value: 30,
      },
    );
    expect(row({}, "CLAUDE_PRICE_CACHE_READ_USD_PER_MTOK")).toMatchObject({
      unit: "usd-per-mtok",
      status: "default",
      value: 0.2,
    });
  });

  it("flags a card fee percent typed as a fraction", () => {
    expect(row({ MONEY_CARD_FEE_PERCENT: "0.029" }, "MONEY_CARD_FEE_PERCENT")?.warning).toBe(
      "Check this: it looks like a fraction. 2.9 percent is typed as 2.9.",
    );
    expect(row({ MONEY_CARD_FEE_PERCENT: "3" }, "MONEY_CARD_FEE_PERCENT")?.warning).toBeUndefined();
    expect(row({}, "MONEY_CARD_FEE_PERCENT")?.warning).toBeUndefined();
  });
});
