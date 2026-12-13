/**
 * Store prices and the split of a sale. Pure, whole cents, safe on the client.
 *
 * A designer sets one price for a piece. It is kept as an amount on top of the site price
 * (price_delta_cents), so a bigger size still costs what the printer adds for it. The floor
 * is the lowest whole-dollar price where the designer keeps at least the minimum after the
 * making cost, the card fee and the site's cut.
 */
import {
  cardFee,
  DEFAULT_CARD_FEE,
  shareOf,
  type CardFee,
  type NumberSetting,
} from "../made/math.ts";

const MAX_CENTS = 10_000_000;

function cents(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * The card fee is also taken on shipping, which a piece's line pays its share of. The floor
 * allows for the fee on this much shipping, so one piece shipped on its own still doesn't
 * lose money. Shipping above it is rare; the house covers any gap (see splitOrder).
 */
export const SHIPPING_FEE_ALLOWANCE_CENTS = 2500;

/**
 * The fees prices allow for. Settings can change them (money-settings.ts reads them on the
 * server); this file stays pure and takes them as numbers. Left out, today's defaults.
 */
export type MoneyFees = CardFee & { shippingAllowanceCents: number };

export const DEFAULT_FEES: MoneyFees = {
  ...DEFAULT_CARD_FEE,
  shippingAllowanceCents: SHIPPING_FEE_ALLOWANCE_CENTS,
};

/**
 * The settings that change those fees: names, defaults and limits. Plain data, so the
 * go-live checklist can quote the same numbers the server reads with.
 */
export const FEE_SETTINGS = {
  cardFeePercent: {
    name: "MONEY_CARD_FEE_PERCENT",
    unit: "percent",
    fallback: DEFAULT_FEES.cardFeeBps / 100,
    low: 0,
    high: 10,
  },
  cardFeeFixedCents: {
    name: "MONEY_CARD_FEE_FIXED_CENTS",
    unit: "cents",
    fallback: DEFAULT_FEES.cardFeeFixedCents,
    low: 0,
    high: 100,
  },
  shippingAllowanceCents: {
    name: "MONEY_SHIPPING_ALLOWANCE_CENTS",
    unit: "cents",
    fallback: DEFAULT_FEES.shippingAllowanceCents,
    low: 0,
    high: 10_000,
  },
} as const satisfies Record<string, NumberSetting>;

export type PriceRules = { houseBps: number; minKeepCents: number; fees?: MoneyFees };

/** What the designer keeps from one piece at this price. It can be below zero. */
export function keepFor(priceCents: number, makingCents: number, rules: PriceRules): number {
  const price = Math.max(0, cents(priceCents));
  const fees = rules.fees ?? DEFAULT_FEES;
  return (
    price -
    Math.max(0, cents(makingCents)) -
    cardFee(price, fees.cardFeeBps, fees.cardFeeFixedCents) -
    shareOf(fees.shippingAllowanceCents, fees.cardFeeBps) -
    shareOf(price, rules.houseBps)
  );
}

/**
 * A stitched piece's floor, raised by the stitch fee that is still unpaid, so the house
 * is not out the fee when the piece earns less than it or is refunded after Printful made it.
 */
export function floorWithFee(makingCents: number, stitchFeeCents: number, rules: PriceRules): number {
  return floorCents(makingCents + Math.max(0, cents(stitchFeeCents)), rules);
}

/** The lowest whole-dollar price that keeps at least the minimum. */
export function floorCents(makingCents: number, rules: PriceRules): number {
  const need = Math.max(0, cents(rules.minKeepCents));
  let low = 0;
  let high = MAX_CENTS;
  if (keepFor(high, makingCents, rules) < need) return high;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (keepFor(middle, makingCents, rules) >= need) high = middle;
    else low = middle + 1;
  }
  return Math.ceil(low / 100) * 100;
}

/**
 * The price a buyer pays for one piece in one size: the site price plus the designer's
 * change, never below the floor. The floor catches a printer price rise after the
 * designer set their price.
 */
export function unitCents(input: {
  siteCents: number;
  makingCents: number;
  deltaCents: number;
  rules: PriceRules;
  /** Unpaid stitch file fee, in cents. Raises the floor while the fee is still owed. */
  stitchFeeCents?: number;
}): number {
  const asked = cents(input.siteCents) + cents(input.deltaCents);
  const floor =
    input.stitchFeeCents && input.stitchFeeCents > 0
      ? floorWithFee(input.makingCents, input.stitchFeeCents, input.rules)
      : floorCents(input.makingCents, input.rules);
  return Math.min(MAX_CENTS, Math.max(asked, floor));
}

/** What making one piece costs, from the printer's price. Falls back to the markup estimate. */
export function makingCentsOf(input: {
  wholesaleCents: number | null | undefined;
  extraWholesaleCents: number;
  siteCents: number;
  markup: number;
}): number {
  if (input.wholesaleCents != null && Number.isFinite(input.wholesaleCents)) {
    return cents(input.wholesaleCents) + cents(input.extraWholesaleCents);
  }
  const factor = Number.isFinite(input.markup) && input.markup >= 1 ? input.markup : 1;
  return Math.round(cents(input.siteCents) / factor);
}

export type SplitLine = {
  key: string;
  quantity: number;
  unitCents: number;
  makingCents: number;
};

export type LineSplit = {
  key: string;
  quantity: number;
  unitCents: number;
  grossCents: number;
  makingCents: number;
  cardFeeCents: number;
  houseBps: number;
  houseCents: number;
  makerCents: number;
};

/**
 * Who gets what from each line of one order. The card fee is charged once on the whole
 * charge, shipping included. Each line pays the percent on its own price, and the rest of
 * the fee (the fixed part, and the percent on shipping) is shared out by each line's size,
 * so the lines always add up to the real fee. Shipping itself goes to the printer. A line
 * never leaves the designer below zero; the house covers the gap.
 */
export function splitOrder(
  lines: readonly SplitLine[],
  houseBps: number,
  shippingCents = 0,
  rate: CardFee = DEFAULT_CARD_FEE,
): LineSplit[] {
  const grosses = lines.map(
    (line) => cents(line.unitCents) * Math.max(0, Math.round(line.quantity)),
  );
  const subtotal = grosses.reduce((sum, gross) => sum + gross, 0);
  const own = grosses.map((gross) => (gross > 0 ? shareOf(gross, rate.cardFeeBps) : 0));
  const total =
    subtotal > 0
      ? cardFee(subtotal + Math.max(0, cents(shippingCents)), rate.cardFeeBps, rate.cardFeeFixedCents)
      : 0;
  const left = total - own.reduce((sum, fee) => sum + fee, 0);
  const shared = Math.max(0, left);
  const shares = grosses.map((gross) =>
    subtotal > 0 ? Math.floor((shared * gross) / subtotal) : 0,
  );
  let spare = shared - shares.reduce((sum, share) => sum + share, 0);
  for (let index = 0; spare > 0 && index < shares.length; index += 1) {
    if ((grosses[index] ?? 0) <= 0) continue;
    shares[index] = (shares[index] ?? 0) + 1;
    spare -= 1;
  }
  // Each line's percent is rounded on its own, which can come to a cent or two more than the
  // fee on the whole charge (with no fixed part to absorb it). Take the extra back from the
  // biggest lines, a cent each, so the lines always add up to the real fee.
  let over = Math.max(0, -left);
  const biggest = grosses
    .map((gross, index) => ({ gross, index }))
    .filter((item) => item.gross > 0)
    .sort((a, b) => b.gross - a.gross);
  while (over > 0) {
    const before = over;
    for (const { index } of biggest) {
      if (over === 0) break;
      if ((own[index] ?? 0) + (shares[index] ?? 0) <= 0) continue;
      shares[index] = (shares[index] ?? 0) - 1;
      over -= 1;
    }
    if (over === before) break;
  }
  return lines.map((line, index) => {
    const quantity = Math.max(0, Math.round(line.quantity));
    const gross = grosses[index] ?? 0;
    const making = cents(line.makingCents) * quantity;
    const fee = gross > 0 ? (own[index] ?? 0) + (shares[index] ?? 0) : 0;
    const cut = shareOf(gross, houseBps);
    // A designer is never left owing: if a line comes up short (big shipping on a piece
    // priced at the floor), the house takes the gap out of its own share.
    const short = Math.max(0, making + fee + cut - gross);
    const house = cut - short;
    return {
      key: line.key,
      quantity,
      unitCents: cents(line.unitCents),
      grossCents: gross,
      makingCents: making,
      cardFeeCents: fee,
      houseBps,
      houseCents: house,
      makerCents: gross - making - fee - house,
    };
  });
}

/**
 * One piece on its own, before shipping: the split the piece page shows. The same rules as
 * splitOrder, so the page and the recorded sale can't drift apart. At checkout the card fee
 * on shipping is shared out too (see splitOrder), which takes a few cents more.
 */
export function pieceSplit(
  priceCents: number,
  makingCents: number,
  houseBps: number,
  rate: CardFee = DEFAULT_CARD_FEE,
): LineSplit {
  const [line] = splitOrder(
    [{ key: "piece", quantity: 1, unitCents: priceCents, makingCents }],
    houseBps,
    0,
    rate,
  );
  return line!;
}
