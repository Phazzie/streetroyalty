import { describe, expect, it } from "vitest";
import { cardFee } from "../made/math.ts";
import {
  floorCents,
  floorWithFee,
  keepFor,
  makingCentsOf,
  pieceSplit,
  splitOrder,
  unitCents,
} from "./pricing.ts";

const OPEN = { houseBps: 0, minKeepCents: 0 };

describe("the price floor", () => {
  it("is the lowest whole-dollar price that does not lose money", () => {
    // Making 1560, plus the fee on $25 of shipping (73). At $18: 1800 - 1560 - (52 + 30) - 73 = 85.
    // At $17: 1700 - 1560 - 79 - 73 < 0.
    expect(floorCents(1560, OPEN)).toBe(1800);
    expect(keepFor(1800, 1560, OPEN)).toBeGreaterThanOrEqual(0);
    expect(keepFor(1700, 1560, OPEN)).toBeLessThan(0);
  });

  it("rises with the site's cut and the minimum a designer must keep", () => {
    const withCut = floorCents(1560, { houseBps: 2000, minKeepCents: 0 });
    const withKeep = floorCents(1560, { houseBps: 0, minKeepCents: 500 });
    expect(withCut).toBeGreaterThan(1800);
    expect(withKeep).toBeGreaterThan(1800);
    expect(keepFor(withKeep, 1560, { houseBps: 0, minKeepCents: 500 })).toBeGreaterThanOrEqual(500);
    expect(withCut % 100).toBe(0);
  });

  it("raises a stitched piece's floor by its unpaid stitch fee", () => {
    const plain = floorCents(1560, OPEN);
    expect(floorWithFee(1560, 0, OPEN)).toBe(plain);
    const raised = floorWithFee(1560, 650, OPEN);
    expect(raised).toBe(floorCents(1560 + 650, OPEN));
    expect(raised).toBeGreaterThan(plain);
    expect(raised % 100).toBe(0);
    // The fee is unpaid until a sale covers it, so a later price still carries it.
    expect(floorWithFee(1560, 1300, OPEN)).toBe(floorCents(1560 + 1300, OPEN));
    expect(
      unitCents({ siteCents: 1800, makingCents: 1560, deltaCents: 0, rules: OPEN, stitchFeeCents: 650 }),
    ).toBe(raised);
    expect(unitCents({ siteCents: 1800, makingCents: 1560, deltaCents: 0, rules: OPEN })).toBe(
      Math.max(1800, plain),
    );
  });
});

describe("the price a buyer pays", () => {
  it("is the site price when the designer changed nothing", () => {
    expect(unitCents({ siteCents: 3500, makingCents: 1560, deltaCents: 0, rules: OPEN })).toBe(
      3500,
    );
  });

  it("adds the designer's change, so bigger sizes keep their printer surcharge", () => {
    expect(unitCents({ siteCents: 3500, makingCents: 1560, deltaCents: 1000, rules: OPEN })).toBe(
      4500,
    );
    expect(unitCents({ siteCents: 3900, makingCents: 1760, deltaCents: 1000, rules: OPEN })).toBe(
      4900,
    );
  });

  it("never drops below the floor, even if the printer raised its price later", () => {
    expect(unitCents({ siteCents: 3500, makingCents: 1560, deltaCents: -3000, rules: OPEN })).toBe(
      1800,
    );
  });
});

describe("the making cost", () => {
  it("is the printer's price plus each extra spot", () => {
    expect(
      makingCentsOf({ wholesaleCents: 1560, extraWholesaleCents: 595, siteCents: 0, markup: 2.2 }),
    ).toBe(2155);
  });

  it("falls back to the markup estimate when the printer has no price", () => {
    expect(
      makingCentsOf({ wholesaleCents: null, extraWholesaleCents: 0, siteCents: 3300, markup: 2.2 }),
    ).toBe(1500);
  });
});

describe("splitting an order", () => {
  it("adds up, line by line, to what the buyer paid for the pieces", () => {
    const lines = splitOrder(
      [
        { key: "a", quantity: 2, unitCents: 4500, makingCents: 1560 },
        { key: "b", quantity: 1, unitCents: 3333, makingCents: 1400 },
      ],
      1000,
    );
    for (const line of lines) {
      expect(line.makingCents + line.cardFeeCents + line.houseCents + line.makerCents).toBe(
        line.grossCents,
      );
    }
    // The fixed 30 cents is charged once per order, shared across the lines.
    const fees = lines.reduce((sum, line) => sum + line.cardFeeCents, 0);
    expect(fees).toBe(Math.round(12333 * 0.029) + 30);
    expect(lines[0]).toMatchObject({ grossCents: 9000, makingCents: 3120, houseCents: 900 });
  });

  it("charges the lines the card fee on shipping too, since it is one charge", () => {
    // $35 piece, $10 shipping: the fee on $45 is 131 + 30 = 161, all of it on the piece.
    const [line] = splitOrder(
      [{ key: "a", quantity: 1, unitCents: 3500, makingCents: 1560 }],
      0,
      1000,
    );
    expect(line).toMatchObject({ cardFeeCents: 161, makerCents: 3500 - 1560 - 161 });
    const two = splitOrder(
      [
        { key: "a", quantity: 1, unitCents: 3500, makingCents: 1560 },
        { key: "b", quantity: 3, unitCents: 2101, makingCents: 900 },
      ],
      0,
      845,
    );
    expect(two.reduce((sum, item) => sum + item.cardFeeCents, 0)).toBe(
      Math.round((3500 + 6303 + 845) * 0.029) + 30,
    );
  });

  it("never leaves the designer owing: the house covers a short line", () => {
    // A piece at its floor, shipped on its own for $40: the fee on shipping is more than the allowance.
    const [line] = splitOrder(
      [{ key: "a", quantity: 1, unitCents: 1800, makingCents: 1700 }],
      0,
      4000,
    );
    expect(line?.makerCents).toBe(0);
    expect(line?.houseCents).toBeLessThan(0);
    expect((line?.makingCents ?? 0) + (line?.cardFeeCents ?? 0) + (line?.houseCents ?? 0)).toBe(
      1800,
    );
  });

  it("gives a zero-cut house nothing and the designer the rest", () => {
    const [line] = splitOrder([{ key: "a", quantity: 1, unitCents: 3500, makingCents: 1560 }], 0);
    expect(line).toMatchObject({
      houseCents: 0,
      cardFeeCents: 102 + 30,
      makerCents: 3500 - 1560 - 132,
    });
  });

  it("charges nothing on an empty order", () => {
    expect(
      splitOrder([{ key: "a", quantity: 0, unitCents: 3500, makingCents: 1560 }], 0)[0],
    ).toMatchObject({
      grossCents: 0,
      cardFeeCents: 0,
      makerCents: 0,
    });
  });
});

describe("the piece page's split", () => {
  it("is the recorded split before shipping, and shipping only adds its card fee", () => {
    // A $35 tee that costs $15.60 to make, with a 10% site cut.
    const page = pieceSplit(3500, 1560, 1000);
    expect(page).toMatchObject({ cardFeeCents: 132, houseCents: 350, makerCents: 1458 });
    const [noShipping] = splitOrder([{ key: "piece", quantity: 1, unitCents: 3500, makingCents: 1560 }], 1000);
    expect(page).toEqual(noShipping);
    // $4.75 shipping: the card fee on it (13 cents after rounding) is the only difference.
    const [recorded] = splitOrder(
      [{ key: "piece", quantity: 1, unitCents: 3500, makingCents: 1560 }],
      1000,
      475,
    );
    expect(page.makerCents - recorded!.makerCents).toBe(13);
  });
});

describe("the card fee shared across an order's lines", () => {
  const feeTotal = (lines: ReturnType<typeof splitOrder>) =>
    lines.reduce((sum, line) => sum + line.cardFeeCents, 0);

  it("takes back a cent when rounding each line's percent comes to more than the real fee", () => {
    // 2.9% of $35 is 101.5, so each line rounds to 102, but 2.9% of $70 is 203.
    const lines = splitOrder(
      [
        { key: "a", quantity: 1, unitCents: 3500, makingCents: 1560 },
        { key: "b", quantity: 1, unitCents: 3500, makingCents: 1560 },
      ],
      0,
      0,
      { cardFeeBps: 290, cardFeeFixedCents: 0 },
    );
    expect(feeTotal(lines)).toBe(cardFee(7000, 290, 0));
    expect(feeTotal(lines)).toBe(203);
    for (const line of lines) expect(line.grossCents).toBe(line.makingCents + line.cardFeeCents + line.houseCents + line.makerCents);
  });

  it("always adds up to the fee on the whole charge", () => {
    // A seeded walk through many orders, so a failure can be replayed.
    let seed = 7;
    const next = (top: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed % top;
    };
    for (const fixed of [0, 30, 99]) {
      for (let run = 0; run < 400; run += 1) {
        const bps = next(1001);
        const count = 1 + next(5);
        const order = Array.from({ length: count }, (_, index) => ({
          key: String(index),
          quantity: 1 + next(3),
          unitCents: 100 + next(20_000),
          makingCents: next(3000),
        }));
        const shipping = next(2) === 0 ? 0 : next(3000);
        const lines = splitOrder(order, next(3000), shipping, {
          cardFeeBps: bps,
          cardFeeFixedCents: fixed,
        });
        const subtotal = lines.reduce((sum, line) => sum + line.grossCents, 0);
        expect(feeTotal(lines), `fixed ${fixed}, run ${run}`).toBe(
          cardFee(subtotal + shipping, bps, fixed),
        );
        for (const line of lines) expect(line.cardFeeCents).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
