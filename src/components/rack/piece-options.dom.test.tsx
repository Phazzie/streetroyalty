import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PieceOptions } from "@/components/rack/piece-options";
import type { ShopPiece } from "@/lib/studio/models";

const piece = (over: Partial<ShopPiece>) =>
  ({
    productName: "Full-Zip Hoodie",
    colorName: "Black",
    placement: "front",
    placements: ["front"],
    ...over,
  }) as ShopPiece;

describe("PieceOptions", () => {
  it("names the spots of a piece saved on the synced full-zip hoodie the way the house piece does", () => {
    // Saved on Printful's 943 before it joined the house list: its ids are Printful's.
    const { container } = render(
      <PieceOptions
        piece={piece({
          templateId: "943",
          productId: "943",
          placements: ["front", "back", "sleeve_left"],
        })}
      />,
    );
    expect(container.textContent).toBe(
      "Full-Zip Hoodie · Black · printed on front, back and left sleeve",
    );
  });

  it("names the shorts' legs and a stitched corner, under the house id", () => {
    const { container } = render(
      <PieceOptions
        piece={piece({
          productName: "Fleece Shorts",
          templateId: "shorts-fleece",
          productId: "shorts-fleece",
          placements: ["leg_front_left", "embroidery_corner_right"],
        })}
      />,
    );
    expect(container.textContent).toBe(
      "Fleece Shorts · Black · printed on left leg, front and right corner (stitched)",
    );
  });
});
