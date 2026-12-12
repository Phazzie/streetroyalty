/** Currency helpers. No environment access, safe on the client. */

export function moneyToCents(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(value * 100);
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [dollars, fraction = ""] = trimmed.split(".");
  return Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
}

/**
 * One Printful price entry in cents: the list price, because a discounted price carries store
 * discounts this store may not have (Printful v2 docs). The discounted one only when that is all there is.
 */
export function printfulPriceCents(entry: Record<string, unknown> | null | undefined): number | null {
  return moneyToCents(entry?.price ?? entry?.discounted_price);
}

export function centsToDecimal(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function clampMarkup(markup: number): number {
  if (!Number.isFinite(markup)) return 2.2;
  return Math.min(5, Math.max(1, markup));
}

/**
 * Wholesale times the markup, rounded up to a whole dollar. A tag reads $35, not $34.32.
 * Rounding up keeps the shop's cut at or above the markup it set.
 */
export function applyMarkup(wholesaleCents: number, markup: number): number {
  const factor = clampMarkup(markup);
  const raw = Math.max(0, Math.round(wholesaleCents * factor));
  return Math.ceil(raw / 100) * 100;
}

/** "$35" for a whole-dollar price, "$40.95" otherwise. */
export function formatMoney(cents: number, currency = "USD"): string {
  const value = Number.isFinite(cents) ? Math.round(cents) : 0;
  const digits = value % 100 === 0 ? 0 : 2;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value / 100);
  } catch {
    return `$${(value / 100).toFixed(digits)}`;
  }
}
