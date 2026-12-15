/**
 * What a Claude call costs, and how much the shop lets Claude spend in a day. Pure, so
 * the money rules can be tested without a key, a database or a request. The meters read
 * the per-token prices from settings when called (see claudePrices).
 */
import { readNumberSetting, type NumberSetting } from "../made/math.ts";

/** The model every text and thinking job uses. */
export const CLAUDE_MODEL = "claude-opus-5-5";

/**
 * Claude Opus 5.5 list prices in US dollars per million tokens (Anthropic, Nov 2026).
 * A five-minute cache write costs 1.25 times the input price. Thinking is billed as output.
 */
export const CLAUDE_PRICES = {
  input: 4,
  cacheWrite: 5,
  cacheRead: 0.2,
  output: 20,
} as const;

export type ClaudePrices = { input: number; cacheWrite: number; cacheRead: number; output: number };

/**
 * A per-token price setting. It never goes below the list price, which would let the
 * spend caps under-count real spend, and at most ten times it. A typo gives the list price.
 */
export function listPriceSetting(name: string, listUsd: number): NumberSetting {
  return { name, unit: "usd-per-mtok", fallback: listUsd, low: listUsd, high: listUsd * 10 };
}

/** Settings that raise the Claude prices, in dollars per million tokens. */
export const CLAUDE_PRICE_SETTINGS = {
  input: listPriceSetting("CLAUDE_PRICE_INPUT_USD_PER_MTOK", CLAUDE_PRICES.input),
  output: listPriceSetting("CLAUDE_PRICE_OUTPUT_USD_PER_MTOK", CLAUDE_PRICES.output),
  cacheWrite: listPriceSetting("CLAUDE_PRICE_CACHE_WRITE_USD_PER_MTOK", CLAUDE_PRICES.cacheWrite),
  cacheRead: listPriceSetting("CLAUDE_PRICE_CACHE_READ_USD_PER_MTOK", CLAUDE_PRICES.cacheRead),
} satisfies Record<keyof ClaudePrices, NumberSetting>;

/** The Claude prices in use: the list prices unless a setting raises one. Server only. */
export function claudePrices(env: Record<string, string | undefined> = process.env): ClaudePrices {
  return {
    input: readNumberSetting(env, CLAUDE_PRICE_SETTINGS.input),
    cacheWrite: readNumberSetting(env, CLAUDE_PRICE_SETTINGS.cacheWrite),
    cacheRead: readNumberSetting(env, CLAUDE_PRICE_SETTINGS.cacheRead),
    output: readNumberSetting(env, CLAUDE_PRICE_SETTINGS.output),
  };
}

export type TokenUsage = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
};

const count = (value: number | null | undefined) => (Number.isFinite(value) && (value ?? 0) > 0 ? Math.floor(value ?? 0) : 0);

/** The cost of one call in millionths of a dollar, rounded up so the meter never reads low. */
export function costMicroUsd(
  usage: TokenUsage | null | undefined,
  prices: ClaudePrices = claudePrices(),
): number {
  if (!usage) return 0;
  // Dollars per million tokens is the same number as millionths of a dollar per token.
  const micro =
    count(usage.input_tokens) * prices.input +
    count(usage.cache_creation_input_tokens) * prices.cacheWrite +
    count(usage.cache_read_input_tokens) * prices.cacheRead +
    count(usage.output_tokens) * prices.output;
  return Math.ceil(micro);
}

/**
 * The most a call could cost, held from the day's budget before it starts. Input is
 * guessed high at one token per three characters and priced at the dearest input rate
 * (the cache write at list prices); output is the full max_tokens allowance.
 */
export function maxCostMicroUsd(
  inputChars: number,
  maxTokens: number,
  prices: ClaudePrices = claudePrices(),
): number {
  const inputTokens = Math.ceil(Math.max(0, inputChars) / 3);
  // A setting can raise any input rate above the cache write, so hold at the dearest one.
  const inputRate = Math.max(prices.input, prices.cacheWrite, prices.cacheRead);
  return Math.ceil(inputTokens * inputRate + Math.max(0, maxTokens) * prices.output);
}

/** Default monthly Claude budget: the $200 of credits, less $10 of headroom. */
export const DEFAULT_MONTHLY_USD = 190;

/**
 * Today's ceiling in millionths of a dollar: a thirtieth of the monthly budget.
 * AI_CLAUDE_MONTHLY_USD sets the budget; 0 turns Claude off. Anything unreadable
 * falls back to the default rather than to no limit.
 */
export function dailyCapMicroUsd(env: Record<string, string | undefined>): number {
  const raw = env.AI_CLAUDE_MONTHLY_USD?.trim();
  let monthly = DEFAULT_MONTHLY_USD;
  if (raw) {
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) monthly = Math.min(10_000, value);
  }
  return Math.floor((monthly / 30) * 1_000_000);
}

/** Default most one person can spend on Claude in a day. */
export const DEFAULT_PERSON_DAILY_USD = 1.5;

/**
 * One person's ceiling for the day in millionths of a dollar, so a heavy designer can't
 * use the whole site's day. AI_CLAUDE_PERSON_DAILY_USD sets it; 0 turns Claude off for
 * everyone. It is never more than the site's own daily cap, and anything unreadable
 * falls back to the default.
 */
export function personDailyCapMicroUsd(env: Record<string, string | undefined>): number {
  return Math.min(dailyCapMicroUsd(env), readDollars(env.AI_CLAUDE_PERSON_DAILY_USD, DEFAULT_PERSON_DAILY_USD));
}

/** Who gets a bigger daily Claude share by default: Cheyenne, Chey Society's designer. */
export const DEFAULT_BIGGER_SHARE_EMAILS = "chey@cheysociety.com";

/** Default daily Claude share for the people on the bigger-share list. */
export const DEFAULT_BIGGER_SHARE_DAILY_USD = 4;

/** Per-person daily budgets: lower-cased email to millionths of a dollar. */
export type PersonBudgets = ReadonlyMap<string, number>;

/** An email as budgets compare it. */
export function budgetEmail(email: string | null | undefined): string {
  return (email ?? "").trim().toLowerCase();
}

/**
 * AI_CLAUDE_BUDGETS: "email:dollars" pairs separated by commas, semicolons or new lines,
 * such as "ana@example.com:10, bo@example.com:2.50". A pair that can't be read is skipped,
 * never treated as no limit.
 */
export function parsePersonBudgets(raw: string | undefined): Map<string, number> {
  const budgets = new Map<string, number>();
  for (const pair of (raw ?? "").split(/[,;\n]/)) {
    const at = pair.lastIndexOf(":");
    if (at <= 0) continue;
    const email = budgetEmail(pair.slice(0, at));
    const usd = Number(pair.slice(at + 1).trim().replace(/^\$/, ""));
    if (!email.includes("@") || !pair.slice(at + 1).trim() || !Number.isFinite(usd) || usd < 0) continue;
    budgets.set(email, Math.floor(Math.min(10_000, usd) * 1_000_000));
  }
  return budgets;
}

/**
 * One person's own daily Claude budget before the site cap, given their sign-in email, and
 * where it came from. Budgets saved on the AI budgets page come first, then
 * AI_CLAUDE_BUDGETS, then the older AI_CLAUDE_BIGGER_SHARE_EMAILS list (Cheyenne by
 * default) at AI_CLAUDE_BIGGER_SHARE_DAILY_USD. Null when the person has none of their own.
 */
export function namedBudgetFor(
  email: string | null | undefined,
  env: Record<string, string | undefined>,
  saved: PersonBudgets = new Map(),
): { micro: number; source: "page" | "setting" | "list" } | null {
  const address = budgetEmail(email);
  if (!address) return null;
  const fromPage = saved.get(address);
  if (fromPage !== undefined) return { micro: fromPage, source: "page" };
  const fromSetting = parsePersonBudgets(env.AI_CLAUDE_BUDGETS).get(address);
  if (fromSetting !== undefined) return { micro: fromSetting, source: "setting" };
  const listed = (env.AI_CLAUDE_BIGGER_SHARE_EMAILS ?? DEFAULT_BIGGER_SHARE_EMAILS)
    .split(",")
    .map(budgetEmail)
    .filter(Boolean);
  if (!listed.includes(address)) return null;
  return {
    micro: readDollars(env.AI_CLAUDE_BIGGER_SHARE_DAILY_USD, DEFAULT_BIGGER_SHARE_DAILY_USD),
    source: "list",
  };
}

/**
 * One person's own daily Claude pot in millionths of a dollar, given their AI_CLAUDE_BUDGETS
 * amount: the whole amount when it is above the usual share, otherwise nothing. The site's
 * day doesn't cap it, because a pot is spent on top of the site's day, not out of it. A
 * smaller monthly budget doesn't lower it; a usual share of 0 (which a $0 monthly budget
 * also gives) turns it off with the rest of Claude. Every dollar setting is already held to
 * $10,000 where it is read.
 */
export function ownPotFor(settingMicro: number, env: Record<string, string | undefined>): number {
  const usual = personDailyCapMicroUsd(env);
  if (usual === 0 || !(settingMicro > usual)) return 0;
  return settingMicro;
}

/**
 * The own pot for a sign-in email. Only the AI_CLAUDE_BUDGETS setting makes one: budgets
 * saved on the AI budgets page and the bigger-share list stay limits inside the site's day.
 * The caller passes only a proven email (accountEmail), so an unproven account has no pot.
 */
export function ownPotForEmail(email: string | null | undefined, env: Record<string, string | undefined>): number {
  const address = budgetEmail(email);
  if (!address) return 0;
  return ownPotFor(parsePersonBudgets(env.AI_CLAUDE_BUDGETS).get(address) ?? 0, env);
}

/**
 * One person's Claude ceiling for the day, given their sign-in email: their own pot when
 * the setting gives them one (it wins over a page budget), else their own budget (see
 * namedBudgetFor) held to the site's daily cap, else the usual share. A usual share of 0
 * still turns Claude off for everyone.
 */
export function personCapForEmail(
  email: string | null | undefined,
  env: Record<string, string | undefined>,
  saved?: PersonBudgets,
): number {
  const usual = personDailyCapMicroUsd(env);
  // A zero share is the switch that turns Claude off for everyone, named budgets included.
  if (usual === 0) return 0;
  const pot = ownPotForEmail(email, env);
  if (pot > 0) return pot;
  const named = namedBudgetFor(email, env, saved);
  if (!named) return usual;
  return Math.min(dailyCapMicroUsd(env), named.micro);
}

/**
 * The meter row everyone without an own pot shares, capped at the site's day. People with
 * an own pot never touch it, so their spend never shrinks anyone else's day. Person rows
 * are claude:u:… and claude:v:…, so no clash.
 */
export const OPEN_POT_METER = "claude:open";

/** A dollar setting as millionths of a dollar. Blank or unreadable gives the default; at most $10,000. */
export function readDollars(raw: string | undefined, fallbackUsd: number): number {
  let usd = fallbackUsd;
  const text = raw?.trim();
  if (text) {
    const value = Number(text);
    if (Number.isFinite(value) && value >= 0) usd = Math.min(10_000, value);
  }
  return Math.floor(usd * 1_000_000);
}

/** Cents, for logs and the proof pack. */
export function microToCents(micro: number): number {
  return Math.round(micro / 100) / 100;
}
