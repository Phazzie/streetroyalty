/**
 * The store rules Trizzy can change without new code. Each one is a Vercel environment
 * variable with a safe default, so leaving them all unset is a working shop.
 *
 * - STORE_HOUSE_CUT_PERCENT: the site's cut of each piece's price. Default 0.
 * - STORE_MIN_KEEP_DOLLARS: the least a designer must keep from one piece. A price below
 *   that is refused, so nothing sells at a loss. Default 0.
 * - STORE_SIGNUP: "open" lets anyone publish into their own store. "admins" lets only the
 *   people in STUDIO_ADMIN_EMAILS (and the house shops) publish. Default open.
 * - Payouts are record-only: sales write down what each designer is owed, and nothing is
 *   paid out until Stripe payouts are set up.
 */

export type StoreSettings = {
  houseBps: number;
  minKeepCents: number;
  signup: "open" | "admins";
  payouts: "record";
};

export type StoreEnv = {
  STORE_HOUSE_CUT_PERCENT?: string;
  STORE_MIN_KEEP_DOLLARS?: string;
  STORE_SIGNUP?: string;
};

function number(raw: string | undefined, low: number, high: number): number {
  const value = Number.parseFloat(String(raw ?? "").trim());
  if (!Number.isFinite(value)) return low;
  return Math.min(high, Math.max(low, value));
}

export function readStoreSettings(env: StoreEnv = process.env): StoreSettings {
  return {
    houseBps: Math.round(number(env.STORE_HOUSE_CUT_PERCENT, 0, 90) * 100),
    minKeepCents: Math.round(number(env.STORE_MIN_KEEP_DOLLARS, 0, 1000) * 100),
    signup: env.STORE_SIGNUP?.trim().toLowerCase() === "admins" ? "admins" : "open",
    payouts: "record",
  };
}
