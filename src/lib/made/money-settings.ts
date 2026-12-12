/**
 * The money numbers Trizzy can change in Vercel without new code. Server only: browser code
 * gets them from a route loader or a server function (money-api.ts), never from here.
 * Leaving every one unset gives today's numbers exactly.
 *
 * - MONEY_CARD_FEE_PERCENT, MONEY_CARD_FEE_FIXED_CENTS, MONEY_SHIPPING_ALLOWANCE_CENTS: the
 *   card fee and the shipping a piece's floor allows it on. Names, defaults and limits are in
 *   FEE_SETTINGS (stores/pricing.ts).
 * - CLAUDE_PRICE_* and GROK_PRICE_*: per-token prices the AI meters charge, in dollars per
 *   million tokens (see claude-cost.ts and grok-cost.ts). Never below the list price.
 *
 * A typo gives the default, never the low end.
 */
import { CLAUDE_PRICE_SETTINGS } from "../ai/claude-cost.ts";
import { GROK_PRICE_SETTINGS } from "../ai/grok-cost.ts";
import { FEE_SETTINGS, type MoneyFees } from "../stores/pricing.ts";
import {
  inspectNumberSetting,
  readNumberSetting,
  type NumberSetting,
  type SettingStatus,
} from "./math.ts";

export { FEE_SETTINGS, inspectNumberSetting, readNumberSetting, type NumberSetting };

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

/** A money setting on the go-live board: the number in use and how it was read. */
export type MoneyReport = {
  name: string;
  unit: NumberSetting["unit"];
  status: SettingStatus;
  value: number;
  /** Something that reads fine but is probably a mistake. */
  warning?: string;
};

/**
 * Every money setting as the app reads it. The fee rows show what is charged after rounding
 * to whole basis points and cents, so "2.955" shows as 2.96.
 */
export function readMoneyReport(env: Record<string, string | undefined>): MoneyReport[] {
  const fees = readMoneyFees(env);
  const charged: Record<string, number> = {
    [FEE_SETTINGS.cardFeePercent.name]: fees.cardFeeBps / 100,
    [FEE_SETTINGS.cardFeeFixedCents.name]: fees.cardFeeFixedCents,
    [FEE_SETTINGS.shippingAllowanceCents.name]: fees.shippingAllowanceCents,
  };
  return MONEY_SETTINGS.map((setting) => {
    const read = inspectNumberSetting(env, setting);
    const value = charged[setting.name] ?? read.value;
    const report: MoneyReport = {
      name: setting.name,
      unit: setting.unit,
      status: read.status,
      value,
    };
    // "0.029" for 2.9 percent reads fine and charges almost nothing.
    if (
      setting.name === FEE_SETTINGS.cardFeePercent.name &&
      read.status !== "default" &&
      value > 0 &&
      value < 1
    ) {
      report.warning = `Check this: it looks like a fraction. ${setting.fallback} percent is typed as ${setting.fallback}.`;
    }
    return report;
  });
}
