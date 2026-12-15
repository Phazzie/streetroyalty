import { describe, expect, it } from "vitest";
import { missingCartPrice } from "./cart-price-message.ts";

describe("a bag line that cannot be priced", () => {
  it("names the size when that size is missing", () => {
    expect(missingCartPrice("Crown Tee", null)).toBe("Crown Tee is not available in that size.");
  });

  it("asks the buyer to try again when the size has no price", () => {
    expect(missingCartPrice("Crown Tee", { retailCents: null })).toBe(
      "Crown Tee can't get a price right now. Try again.",
    );
  });
});
