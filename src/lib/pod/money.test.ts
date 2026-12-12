import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { formatMoney, printfulPriceCents } from "./money.ts";

describe("formatMoney", () => {
  it("prints dollars and treats a bad number as zero", () => {
    assert.equal(formatMoney(2790), "$27.90");
    assert.equal(formatMoney(3500), "$35");
    assert.equal(formatMoney(Number.NaN), "$0");
    assert.equal(formatMoney(Number.POSITIVE_INFINITY), "$0");
  });
});

describe("printfulPriceCents", () => {
  it("reads Printful's list price, and the discounted one only when that is all there is", () => {
    assert.equal(printfulPriceCents({ price: "17.25", discounted_price: "14.75" }), 1725);
    assert.equal(printfulPriceCents({ discounted_price: "15.60" }), 1560);
    assert.equal(printfulPriceCents({}), null);
    assert.equal(printfulPriceCents(null), null);
    assert.equal(printfulPriceCents(undefined), null);
  });
});
