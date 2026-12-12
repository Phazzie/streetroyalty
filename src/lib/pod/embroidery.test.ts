import { describe, expect, it } from "vitest";
import { STITCH_FEE_CENTS_PER_SPOT, stitchFeeCents, stitchFeeRefusal, stitchQuoteCents } from "./embroidery.ts";

describe("the stitch file fee quote", () => {
  it("is $6.50 for each stitched spot, and nothing for printed ones", () => {
    expect(STITCH_FEE_CENTS_PER_SPOT).toBe(650);
    expect(stitchQuoteCents([{ placement: "front" }, { placement: "back" }])).toBe(0);
    expect(stitchQuoteCents([{ placement: "embroidery_front" }, { placement: "embroidery_back" }])).toBe(1300);
    expect(stitchQuoteCents([{ placement: "embroidery_chest_left", technique: "embroidery" }, { placement: "front" }])).toBe(650);
  });

  it("counts a saved spot only once it has its file", () => {
    expect(
      stitchFeeCents([
        { placement: "embroidery_front", technique: "embroidery", printFileId: "f1" },
        { placement: "embroidery_back", technique: "embroidery", printFileId: null },
        { placement: "front", technique: "dtg", printFileId: "f2" },
      ]),
    ).toBe(650);
  });

  it("says the amount, and the amount a spot when there are more", () => {
    expect(stitchFeeRefusal(650)).toBe(
      "This piece is stitched. Printful charges a one-time stitch file fee of up to $6.50. Tick the box to agree it comes out of what this piece earns, then publish.",
    );
    expect(stitchFeeRefusal(1300)).toContain("up to $13 ($6.50 for each of its 2 stitched spots)");
  });
});
