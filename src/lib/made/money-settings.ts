/**
 * The money numbers Trizzy can change in Vercel without new code. Server only: browser code
 * gets them from a route loader or a server function (money-api.ts), never from here.
 * Leaving every one unset gives today's numbers exactly.
 *
 * - MONEY_CARD_FEE_PERCENT: the card fee's percent. Default 2.9, held to 0-10.
 * - MONEY_CARD_FEE_FIXED_CENTS: the card fee's fixed part. Default 30, held to 0-100.
 * - MONEY_SHIPPING_ALLOWANCE_CENTS: the shipping a piece's floor allows the card fee on.
 *   Default 2500, held to 0-10000.
 * - CLAUDE_PRICE_* and GROK_PRICE_*: per-token prices the AI meters charge, in dollars per
 *   million tokens (see claude-cost.ts and grok-cost.ts). Never below the list price.
 *
 * A typo gives the default, never the low end.
 */
import { CLAUDE_PRICE_SETTINGS } from "../ai/claude-cost.ts";
import { GROK_PRICE_SETTINGS } from "../ai/grok-cost.ts";
import { DEFAULT_FEES, type MoneyFees } from "../stores/pricing.ts";
import { readNumberSetting, type NumberSetting } from "./math.ts";

export { readNumberSetting, type NumberSetting };

export const FEE_SETTINGS = {
  cardFeePercent: {
    name: "MONEY_CARD_FEE_PERCENT",
    fallback: DEFAULT_FEES.cardFeeBps / 100,
    low: 0,
    high: 10,
  },
  cardFeeFixedCents: {
    name: "MONEY_CARD_FEE_FIXED_CENTS",
    fallback: DEFAULT_FEES.cardFeeFixedCents,
    low: 0,
    high: 100,
  },
  shippingAllowanceCents: {
    name: "MONEY_SHIPPING_ALLOWANCE_CENTS",
    fallback: DEFAULT_FEES.shippingAllowanceCents,
    low: 0,
    high: 10_000,
  },
} satisfies Record<string, NumberSetting>;

/** Every money setting, for the go-live board. */
export const MONEY_SETTINGS: readonly NumberSetting[] = [
  ...Object.values(FEE_SETTINGS),
  ...Object.values(CLAUDE_PRICE_SETTINGS),
  ...Object.values(GROK_PRICE_SETTINGS),
];

/** The card fee and shipping allowance in use, as whole basis points and cents. */
export function readMoneyFees(env: Record<string, string | undefined> = process.env): MoneyFees {
  return {
    cardFeeBps: Math.round(readNumberSetting(env, FEE_SETTINGS.cardFeePercent) * 100),
    cardFeeFixedCents: Math.round(readNumberSetting(env, FEE_SETTINGS.cardFeeFixedCents)),
    shippingAllowanceCents: Math.round(readNumberSetting(env, FEE_SETTINGS.shippingAllowanceCents)),
  };
}
