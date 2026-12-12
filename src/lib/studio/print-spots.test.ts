import { describe, expect, it } from "vitest";
import type { CatalogProduct } from "@/lib/pod/types";
import { createSandboxProvider } from "@/lib/pod/sandbox";
import { applyMarkup } from "@/lib/pod/money";
import { clashPairs, extraSpotCents, spotClashes } from "./print-spots.ts";

function product(placements: CatalogProduct["placements"]): CatalogProduct {
  return {
    id: "hoodie-pullover",
    name: "Hoodie",
    type: "Hoodie",
    description: "",
    discontinued: false,
    techniques: [],
    placements,
    colors: [],
    sizes: [],
    variants: [],
  };
}

const spot = (placement: string, conflicts?: string[]) => ({
  placement,
  technique: "dtg",
  title: placement,
  ...(conflicts ? { conflicts } : {}),
});

const HOODIE = product([
  spot("front"),
  spot("back", ["label_outside"]),
  spot("sleeve_left"),
  spot("sleeve_right"),
  spot("label_inside", ["label_outside"]),
  spot("label_outside", ["back", "label_inside"]),
]);

describe("spotClashes", () => {
  it("names a pair Printful prints only one of, once, only when both have art", () => {
    expect(spotClashes(HOODIE, ["back", "label_outside"])).toEqual([["back", "label_outside"]]);
    // Whatever order the art came in, the pair reads in the product's own spot order.
    expect(spotClashes(HOODIE, ["label_outside", "front", "back"])).toEqual([["back", "label_outside"]]);
    expect(spotClashes(HOODIE, ["back"])).toEqual([]);
    expect(spotClashes(HOODIE, ["label_outside", "front"])).toEqual([]);
  });

  it("lets the back and the inside label print together", () => {
    expect(spotClashes(HOODIE, ["front", "back", "label_inside"])).toEqual([]);
  });

  it("finds nothing on a product without conflicts, or with no product", () => {
    const tote = product([spot("front"), spot("back")]);
    expect(spotClashes(tote, ["front", "back"])).toEqual([]);
    expect(spotClashes(null, ["back", "label_outside"])).toEqual([]);
  });

  it("gives both pairs when all three hoodie spots have art", () => {
    expect(spotClashes(HOODIE, ["label_outside", "label_inside", "back"])).toEqual([
      ["back", "label_outside"],
      ["label_inside", "label_outside"],
    ]);
  });

  it("counts a pair even when only one side lists it", () => {
    expect(clashPairs([spot("back"), spot("label_outside", ["back"])], ["back", "label_outside"])).toEqual([
      ["back", "label_outside"],
    ]);
  });
});

describe("extraSpotCents", () => {
  const art = (placement: string) => ({ placement, layers: [] });

  it("adds the mix charge for a printed front and a stitched wrist, and not for the front and the back", async () => {
    const hoodie = await createSandboxProvider().getProduct("hoodie-pullover");
    expect(extraSpotCents(hoodie, [art("front"), art("embroidery_wrist_left")], "extraWholesaleCents")).toBe(357 + 675);
    expect(extraSpotCents(hoodie, [art("front"), art("embroidery_wrist_left")], "extraRetailCents")).toBe(
      applyMarkup(357, 2.2) + applyMarkup(675, 2.2),
    );
    expect(extraSpotCents(hoodie, [art("front"), art("back")], "extraWholesaleCents")).toBe(675);
    expect(extraSpotCents(null, [art("front"), art("embroidery_wrist_left")], "extraRetailCents")).toBe(0);
  });
});

describe("spotClashes on a practice-mode top", () => {
  it("lets the front and a stitched wrist print together, and still flags the front and the left chest", async () => {
    const hoodie = await createSandboxProvider().getProduct("hoodie-pullover");
    expect(spotClashes(hoodie, ["front", "embroidery_wrist_left"])).toEqual([]);
    expect(spotClashes(hoodie, ["back", "embroidery_chest_left", "label_inside"])).toEqual([]);
    expect(spotClashes(hoodie, ["front", "embroidery_chest_left"])).toEqual([["front", "embroidery_chest_left"]]);
    expect(spotClashes(hoodie, ["sleeve_left", "embroidery_wrist_right"])).toEqual([["sleeve_left", "embroidery_wrist_right"]]);
  });
});
