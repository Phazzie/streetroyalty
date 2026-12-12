import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { colorCodeFor } from "../pod/catalog-product.ts";
import { INKS } from "../studio/inks.ts";
import { mergeChoices, pickCodes, pickExtras, type ChoiceSource } from "./brand-choices.ts";

const TEE: ChoiceSource = {
  colors: [
    { code: "black", name: "Black", hex: "#1b1b1c" },
    { code: "ivory", name: "Ivory", hex: "#fff4d9" },
  ],
  placements: [
    { placement: "front", title: "Front" },
    { placement: "back", title: "Back" },
  ],
};
const HOODIE: ChoiceSource = {
  colors: [
    { code: "black", name: "Jet Black", hex: "#080808" },
    { name: "Heather Midnight Navy", hex: "#22263a" },
  ],
  placements: [
    { placement: "back", title: "Big back" },
    { placement: "label_inside", title: "Inside label" },
  ],
};

describe("mergeChoices", () => {
  const choices = mergeChoices([TEE, HOODIE]);

  it("offers the inks in their order", () => {
    expect(choices.inks).toEqual(INKS.map(({ name, hex }) => ({ name, hex })));
  });

  it("lists each blank colour once, the first name and hex kept, in product then colour order", () => {
    expect(choices.garments).toEqual([
      { code: "black", name: "Black", hex: "#1b1b1c" },
      { code: "ivory", name: "Ivory", hex: "#fff4d9" },
      {
        code: colorCodeFor("Heather Midnight Navy"),
        name: "Heather Midnight Navy",
        hex: "#22263a",
      },
    ]);
    expect(choices.garments[2]?.code).toBe("heather-midnight-navy");
  });

  it("lists each spot once by placement, the first title kept, in order", () => {
    expect(choices.spots).toEqual([
      { placement: "front", title: "Front" },
      { placement: "back", title: "Back" },
      { placement: "label_inside", title: "Inside label" },
    ]);
  });

  it("loads no zod: it never imports the kit's runtime", () => {
    const file = readFileSync(new URL("./brand-choices.ts", import.meta.url), "utf8");
    expect(file).not.toMatch(/from\s+["'][^"']*kit\.ts["']/);
    expect(file).not.toMatch(/from\s+["']zod["']/);
  });
});

describe("picking from the choices", () => {
  const choices = mergeChoices([TEE, HOODIE]);

  it("names a colour from the list, ink first, never from the sender, each once", () => {
    expect(
      pickExtras(
        [
          { name: "Evil", hex: "#E3262F" },
          "#fff4d9",
          { name: "Mine", hex: "#123456" },
          { hex: "#e3262f" },
          { name: "White blank", hex: "#ffffff" },
          null,
          7,
        ],
        choices,
      ),
    ).toEqual([
      { name: "Red", hex: "#e3262f" },
      { name: "Ivory", hex: "#fff4d9" },
      { name: "White", hex: "#ffffff" },
    ]);
  });

  it("also takes colours it was told to keep, under their kept names", () => {
    expect(pickExtras(["#4a0d1a"], choices, [{ name: "Wine", hex: "#4a0d1a" }])).toEqual([
      { name: "Wine", hex: "#4a0d1a" },
    ]);
  });

  it("keeps only allowed codes, each once, in the order sent", () => {
    expect(pickCodes(["ivory", "neon", "black", "ivory", 4], ["black", "ivory"])).toEqual([
      "ivory",
      "black",
    ]);
  });
});
