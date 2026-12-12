import { readNumberSetting, type NumberSetting } from "../made/math.ts";
import { listPriceSetting, readDollars } from "./claude-cost.ts";

/**
 * What a Grok call costs, and how much the shop lets Grok spend in a day. Grok is the
 * backup when Claude can't answer, so it gets its own dollar meter, a site-wide daily
 * cap and a per-person share, the same as Claude. Pure, so the money rules can be
 * tested without a key, a database or a request.
 */

export const GROK_PROVIDER = "grok";

/** The model the studio's text jobs fall back to. */
export const GROK_MODEL = "grok-4.5";

/** Grok 4.5 list prices in US dollars per million tokens (xAI docs, Dec 2026). */
export const GROK_PRICES = {
  input: 2,
  cachedInput: 0.3,
  output: 6,
} as const;

export type GrokPrices = { input: number; cachedInput: number; output: number };

/** Settings that raise the Grok prices, never below the list price (see listPriceSetting). */
export const GROK_PRICE_SETTINGS = {
  input: listPriceSetting("GROK_PRICE_INPUT_USD_PER_MTOK", GROK_PRICES.input),
  cachedInput: listPriceSetting("GROK_PRICE_CACHED_INPUT_USD_PER_MTOK", GROK_PRICES.cachedInput),
  output: listPriceSetting("GROK_PRICE_OUTPUT_USD_PER_MTOK", GROK_PRICES.output),
} satisfies Record<keyof GrokPrices, NumberSetting>;

/** The Grok prices in use: the list prices unless a setting raises one. Server only. */
export function grokPrices(env: Record<string, string | undefined> = process.env): GrokPrices {
  return {
    input: readNumberSetting(env, GROK_PRICE_SETTINGS.input),
    cachedInput: readNumberSetting(env, GROK_PRICE_SETTINGS.cachedInput),
    output: readNumberSetting(env, GROK_PRICE_SETTINGS.output),
  };
}

/** The usage block xAI returns on a chat completion. */
export type GrokUsage = {
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  prompt_tokens_details?: { cached_tokens?: number | null } | null;
  completion_tokens_details?: { reasoning_tokens?: number | null } | null;
};

const count = (value: number | null | undefined) => (Number.isFinite(value) && (value ?? 0) > 0 ? Math.floor(value ?? 0) : 0);

/**
 * The cost of one call in millionths of a dollar, rounded up. Thinking tokens are billed
 * as output; they are added on top of the answer, which can only make the meter read high.
 */
export function grokCostMicroUsd(
  usage: GrokUsage | null | undefined,
  prices: GrokPrices = grokPrices(),
): number {
  if (!usage) return 0;
  const prompt = count(usage.prompt_tokens);
  const cached = Math.min(prompt, count(usage.prompt_tokens_details?.cached_tokens));
  const output = count(usage.completion_tokens) + count(usage.completion_tokens_details?.reasoning_tokens);
  return Math.ceil(
    (prompt - cached) * prices.input + cached * prices.cachedInput + output * prices.output,
  );
}

/**
 * The most a call could cost, held before it starts: input guessed high at one token per
 * three characters, and output at the full max_tokens allowance, plus the same again for
 * thinking.
 */
export function grokMaxCostMicroUsd(
  inputChars: number,
  maxTokens: number,
  prices: GrokPrices = grokPrices(),
): number {
  const inputTokens = Math.ceil(Math.max(0, inputChars) / 3);
  // A setting can raise cached input above fresh input, so hold at the dearer one.
  const inputRate = Math.max(prices.input, prices.cachedInput);
  return Math.ceil(inputTokens * inputRate + Math.max(0, maxTokens) * 2 * prices.output);
}

/** Default monthly Grok budget for the studio's text jobs. */
export const DEFAULT_GROK_MONTHLY_USD = 90;

/** Default most one person can spend on Grok in a day. */
export const DEFAULT_GROK_PERSON_DAILY_USD = 0.5;

/** Today's Grok ceiling: a thirtieth of AI_GROK_MONTHLY_USD. 0 turns Grok text off. */
export function grokDailyCapMicroUsd(env: Record<string, string | undefined>): number {
  return Math.floor(readDollars(env.AI_GROK_MONTHLY_USD, DEFAULT_GROK_MONTHLY_USD) / 30);
}

/** One person's Grok ceiling for the day (AI_GROK_PERSON_DAILY_USD), never more than the site's. */
export function grokPersonDailyCapMicroUsd(env: Record<string, string | undefined>): number {
  return Math.min(
    grokDailyCapMicroUsd(env),
    readDollars(env.AI_GROK_PERSON_DAILY_USD, DEFAULT_GROK_PERSON_DAILY_USD),
  );
}
