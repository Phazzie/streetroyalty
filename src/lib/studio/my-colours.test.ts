import { describe, expect, it } from "vitest";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import { INKS } from "./inks.ts";
import { brandColours, garmentAllowed, garmentRow, shownInks } from "./my-colours.ts";

const CHEY_INKS = [
  { name: "Brand ground", hex: "#0a0a0b" },
  { name: "Brand ink", hex: "#f2ece4" },
  { name: "Brand accent", hex: "#e0182d" },
  { name: "Fill red", hex: "#d01229" },
  { name: "Red on paper", hex: "#c40f27" },
  { name: "Wine", hex: "#4a0d1a" },
];

type Palette = { ground: string; ink: string; accent: string; extra: { name: string; hex: string }[] };

function kit(palette: Partial<Palette>, garmentColors: string[] = []) {
  return {
    palette: { ground: "#0b0b0d", ink: "#f2ead9", accent: "#ff3b4f", extra: [], ...palette },
    garmentColors,
  };
}

describe("a brand's colours in the studio", () => {
  it("gives Chey Society six inks in order, not her text red, and no garment picks", () => {
    expect(brandColours(CHEY_KIT)).toEqual({ inks: CHEY_INKS, garments: [] });
  });

  it("is nothing for a kit with no extra colours and no garment picks", () => {
    expect(brandColours(kit({}))).toBeUndefined();
  });

  it("gives only garments when the brand picked garments but no extra colours", () => {
    expect(brandColours(kit({}, ["black", "ivory"]))).toEqual({ inks: [], garments: ["black", "ivory"] });
  });

  it("shows a colour once when an extra repeats one, whatever its case", () => {
    const colours = brandColours(kit({ accent: "#ff3b4f", extra: [{ name: "Loud", hex: "#FF3B4F" }, { name: "Moss", hex: "#33361f" }] }));
    expect(colours?.inks.map((item) => item.hex)).toEqual(["#0b0b0d", "#f2ead9", "#ff3b4f", "#33361f"]);
  });

  it("names a menu ground by its label and an ink from the studio list by its name", () => {
    const colours = brandColours(kit({ ground: "#efe6d8", ink: "#111111", accent: "#E3262F", extra: [{ name: "Moss", hex: "#33361f" }] }));
    expect(colours?.inks.slice(0, 3)).toEqual([
      { name: "Bone", hex: "#efe6d8" },
      { name: "Black", hex: "#111111" },
      { name: "Red", hex: "#e3262f" },
    ]);
  });
});

describe("which garment colours a brand allows", () => {
  it("allows every colour when the brand picked none", () => {
    expect(garmentAllowed({ color: "Black" }, [])).toBe(true);
  });

  it("matches the colour code, else the code made from the colour's name", () => {
    expect(garmentAllowed({ color: "Black", colorCode: "black" }, ["black"])).toBe(true);
    expect(garmentAllowed({ color: "Black", colorCode: "jet" }, ["black"])).toBe(false);
    expect(garmentAllowed({ color: "Chalky Mint" }, ["chalky-mint"])).toBe(true);
    expect(garmentAllowed({ color: "Chalky Mint" }, ["mint"])).toBe(false);
  });
});

describe("the ink swatches a picker shows", () => {
  const brand = CHEY_INKS;

  it("is the studio list with no brand inks", () => {
    expect(shownInks({ inks: INKS, hasInks: false, showAll: false, value: "#123456" })).toEqual(INKS);
  });

  it("is the brand inks, plus the current colour when it is off the list", () => {
    expect(shownInks({ inks: brand, hasInks: true, showAll: false, value: "#E0182D" })).toEqual(brand);
    expect(shownInks({ inks: brand, hasInks: true, showAll: false, value: undefined })).toEqual(brand);
    expect(shownInks({ inks: brand, hasInks: true, showAll: false, value: "#D6FF3C" })).toEqual([
      ...brand,
      { name: "Lime", hex: "#d6ff3c" },
    ]);
    expect(shownInks({ inks: brand, hasInks: true, showAll: false, value: "#123456" })).toEqual([
      ...brand,
      { name: "Current colour", hex: "#123456" },
    ]);
  });

  it("is the brand inks then the rest of the studio list, each once, when all show", () => {
    const withLime = [...brand, { name: "Lime", hex: "#d6ff3c" }];
    const shown = shownInks({ inks: withLime, hasInks: true, showAll: true, value: "#123456" });
    expect(shown.slice(0, withLime.length)).toEqual(withLime);
    expect(shown).toHaveLength(withLime.length + INKS.length - 1);
    expect(new Set(shown.map((item) => item.hex)).size).toBe(shown.length);
  });
});

describe("the garment colour row", () => {
  const colors = [
    { color: "Black", colorCode: "black" },
    { color: "Ivory", colorCode: "ivory" },
    { color: "White", colorCode: "white" },
    { color: "Pepper", colorCode: "pepper" },
  ];
  const [black, ivory, white, pepper] = colors;

  it("is every colour, no switch, when the brand picked no garments", () => {
    expect(garmentRow(colors, [], false, "Black")).toEqual({ colors, chip: false, none: false });
  });

  it("is the brand's colours plus the picked one, in the blank's order", () => {
    expect(garmentRow(colors, ["white", "ivory"], false, "Pepper")).toEqual({
      colors: [ivory, white, pepper],
      chip: true,
      none: false,
    });
    expect(garmentRow(colors, ["white"], false, "White")).toEqual({ colors: [white], chip: true, none: false });
  });

  it("puts the brand's colours first when all show", () => {
    expect(garmentRow(colors, ["white", "ivory"], true, "Black")).toEqual({
      colors: [ivory, white, black, pepper],
      chip: true,
      none: false,
    });
  });

  it("shows every colour and says so when none of the brand's come on this blank", () => {
    expect(garmentRow(colors, ["red"], false, "Black")).toEqual({ colors, chip: false, none: true });
  });
});
