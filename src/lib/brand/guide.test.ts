import { describe, expect, it } from "vitest";
import { contrastRatio } from "../contrast.ts";
import { HOUSE_BLANKS } from "../pod/house-blanks.ts";
import { INKS } from "../studio/inks.ts";
import { DEFAULT_LOOK, FONTS, GROUNDS, readableAccent, type Ground } from "../stores/look.ts";
import { mergeChoices } from "./brand-choices.ts";
import {
  FACES,
  chipType,
  faceCount,
  guideColours,
  guideFace,
  guideGarments,
  guidePiece,
  guideSpots,
  guideVars,
  markCard,
  rgbOf,
  saveButton,
  typeOn,
  typeOnLine,
} from "./guide.ts";
import { DEFAULT_KIT, kitFromLook, type BrandKit } from "./kit.ts";
import { CHEY_KIT } from "./kits/chey.ts";

const choices = mergeChoices(HOUSE_BLANKS);

/** A designer's kit on a menu ground, the way the store editor saves one. */
function designer(ground: Ground, accent: string, extra: BrandKit["palette"]["extra"] = []) {
  const kit = kitFromLook(
    { ...DEFAULT_LOOK, ground, accent: readableAccent(accent, ground) },
    { name: "Ada Royal", handle: "ada" },
  );
  return { ...kit, palette: { ...kit.palette, extra } };
}

describe("guideColours", () => {
  it("names Chey's colours by role, in order, from her kit alone", () => {
    const colours = guideColours(CHEY_KIT, choices);
    expect(colours.map(({ role, name, hex }) => [role, name, hex])).toEqual([
      ["Ground", "Night", "#0a0a0b"],
      ["Ink", "Bone", "#f2ece4"],
      ["Accent", "House red", "#e0182d"],
      ["Accent as type", "House red as type", "#ff3b4f"],
      ["Mark card", "Wine", "#4a0d1a"],
      ["Also prints in", "Fill red", "#d01229"],
      ["Also prints in", "Red on paper", "#c40f27"],
    ]);
    expect(colours.filter((colour) => colour.name === "Wine")).toHaveLength(1);
  });

  it("draws any house-like kit the same way, with no special case for Chey", () => {
    const other: BrandKit = {
      ...CHEY_KIT,
      name: "Olive Branch",
      handle: "olivebranch",
      marks: { primary: "/brand/olive.svg", ground: "#2b2f35" },
      palette: {
        ground: "#33361f",
        ink: "#f2ead9",
        accent: "#d4a017",
        line: "#4a4d33",
        extra: [{ name: "Moss", hex: "#5a6b2e" }],
      },
      store: { ...CHEY_KIT.store, ground: "olive" },
      house: { makerId: "olive", markGround: "#000000" },
    };
    expect(guideColours(other, choices).map(({ role, name }) => [role, name])).toEqual([
      ["Ground", "Olive"],
      ["Ink", "Bone"],
      // The accent is a real ink, so it takes the ink's name.
      ["Accent", "Gold"],
      ["Line", "Line"],
      // The mark's own card wins over the house block's.
      ["Mark card", "Mark card"],
      ["Also prints in", "Moss"],
    ]);
  });

  it("calls the ink Black on a bone ground", () => {
    const [, ink] = guideColours(designer("bone", "#c40f27"), choices);
    expect(ink).toMatchObject({ role: "Ink", name: "Black", hex: GROUNDS.bone.ink });
  });

  it("gives an accent that is an ink the ink's name, else House red or Accent", () => {
    const red = INKS.find((ink) => ink.name === "Red")!;
    expect(guideColours(designer("night", red.hex), choices)[2].name).toBe("Red");
    expect(guideColours(designer("night", DEFAULT_LOOK.accent), choices)[2].name).toBe("House red");
    expect(guideColours(designer("night", "#ff3b4e"), choices)[2].name).toBe("Accent");
  });

  it("lists a designer's extras under their stored names, each colour once", () => {
    const kit = designer("steel", "#d6ff3c", [
      { name: "Lime", hex: "#d6ff3c" },
      { name: "Cream", hex: "#f5ebdd" },
    ]);
    // Lime is the accent already, so it isn't listed again as an extra.
    expect(guideColours(kit, choices).map(({ role, name }) => [role, name])).toEqual([
      ["Ground", "Steel"],
      ["Ink", "Bone"],
      ["Accent", "Lime"],
      ["Also prints in", "Cream"],
    ]);
  });

  it("writes each colour's code as RGB too", () => {
    expect(rgbOf("#e0182d")).toBe("R 224 G 24 B 45");
    expect(guideColours(CHEY_KIT, choices)[0].rgb).toBe("R 10 G 10 B 11");
  });

  it("drops a mark card that is just the ground", () => {
    const kit = { ...CHEY_KIT, house: { ...CHEY_KIT.house, markGround: CHEY_KIT.palette.ground } };
    expect(guideColours(kit, choices).map(({ role }) => role)).not.toContain("Mark card");
    expect(markCard(kit)).toBe(CHEY_KIT.palette.ground);
    expect(markCard(CHEY_KIT)).toBe("#4a0d1a");
  });
});

describe("type on a colour", () => {
  const grounds = Object.values(GROUNDS);

  it.each(grounds)("on $label, a label on a chip always reads, for every ink", (ground) => {
    for (const ink of [...INKS, ground]) {
      const result = typeOn(ink.hex, ground.hex, ground.ink);
      const best = Math.max(contrastRatio(ink.hex, ground.hex), contrastRatio(ink.hex, ground.ink));
      const drawn = chipType({ hex: ink.hex, typeOn: result }, ground.hex, ground.ink);
      if (drawn) {
        expect(contrastRatio(drawn, ink.hex)).toBeGreaterThanOrEqual(4.5);
        expect(result.level).toBe("body");
      } else {
        // The label goes under the chip, and the line says how far type can go on it.
        expect(result.level).not.toBe("body");
        expect(best).toBeLessThan(4.5);
      }
      if (result.level === "big") expect(best).toBeGreaterThanOrEqual(3);
      if (result.level === "none") expect(best).toBeLessThan(3);
    }
  });

  it("calls 3:1 big type and anything under it not for type", () => {
    const [ground, ink] = ["#333333", "#cccccc"];
    const under = "#7a7a7a";
    const best = Math.max(contrastRatio(under, ground), contrastRatio(under, ink));
    expect(best).toBeGreaterThan(2.5);
    expect(best).toBeLessThan(3);
    expect(typeOn(under, ground, ink).level).toBe("none");
    expect(typeOn("#808080", ground, ink).level).toBe("big");
  });

  it("picks whichever of ground and ink reads better", () => {
    expect(typeOn("#ffffff", "#0b0b0d", "#f2ead9")).toMatchObject({ on: "ground", level: "body" });
    expect(typeOn("#111111", "#0b0b0d", "#f2ead9")).toMatchObject({ on: "ink", level: "body" });
  });

  it("says it plainly under the chip", () => {
    const colours = guideColours(CHEY_KIT, choices);
    const [ground, ink, accent] = colours;
    expect(typeOnLine(ground, colours)).toBe("Type on it: Bone, body text");
    expect(typeOnLine(ink, colours)).toBe("Type on it: Night, body text");
    expect(accent.typeOn.level).not.toBe("body");
    const mid = { ...accent, typeOn: { on: "ink" as const, level: "big" as const, ratio: 3.2 } };
    expect(typeOnLine(mid, colours)).toBe("Type on it: Bone, big type only");
    const none = { ...accent, typeOn: { on: "ink" as const, level: "none" as const, ratio: 1.2 } };
    expect(typeOnLine(none, colours)).toBe("Not for type");
  });
});

describe("guideSpots", () => {
  it("names each mark spot from the choices, in the kit's order", () => {
    expect(guideSpots(["back", "sleeve_left", "embroidery_front"], choices)).toEqual([
      { title: "Back", loud: true },
      { title: "Left sleeve", loud: false },
      { title: "Front (stitched)", loud: true },
    ]);
  });

  it("spaces an unknown spot's code and leaves a known stitched title alone", () => {
    expect(guideSpots(["under_the_hood"], choices)).toEqual([
      { title: "under the hood", loud: false },
    ]);
    const named = {
      ...choices,
      spots: [...choices.spots, { placement: "embroidery_side", title: "Side (stitched)" }],
    };
    expect(guideSpots(["embroidery_side"], named)).toEqual([
      { title: "Side (stitched)", loud: false },
    ]);
  });

  it("lists nothing when the kit has no spots", () => {
    expect(guideSpots([], choices)).toEqual([]);
  });
});

describe("guidePiece", () => {
  it("keeps a published piece's public face and links its picture by address", () => {
    const piece = guidePiece(
      {
        title: "Night Bus",
        slug: "night-bus",
        productName: "Heavyweight Tee",
        colorName: "Black",
        placement: "front",
        picture: "/api/pieces/piece-1/picture?v=1",
      },
      choices,
    );
    expect(piece).toEqual({
      title: "Night Bus",
      slug: "night-bus",
      picture: "/api/pieces/piece-1/picture?v=1",
      product: "Heavyweight Tee",
      colour: "Black",
      spot: "Front",
    });
  });

  it("keeps a picture address and drops a piece with no slug", () => {
    expect(
      guidePiece(
        {
          title: "Salt",
          slug: "salt",
          productName: "Heavyweight Tee",
          colorName: "Ivory",
          placement: "sleeve_left",
          picture: "https://cdn.example/salt.png",
        },
        choices,
      ),
    ).toMatchObject({ picture: "https://cdn.example/salt.png", spot: "Left sleeve" });
    expect(
      guidePiece(
        {
          title: "Untitled",
          slug: "",
          productName: "Heavyweight Tee",
          colorName: "Black",
          placement: "front",
          picture: null,
        },
        choices,
      ),
    ).toBeNull();
  });
});

describe("guideGarments", () => {
  it("names the kit's blanks in its order and leaves out codes nobody knows", () => {
    const [first, second] = choices.garments.slice(-2);
    expect(guideGarments([second.code, "made_up_code", first.code], choices)).toEqual([
      { name: second.name, hex: second.hex },
      { name: first.name, hex: first.hex },
    ]);
    expect(guideGarments([], choices)).toEqual([]);
  });
});

describe("faces", () => {
  it("names every store face once, in one place", () => {
    expect(Object.keys(FACES).sort()).toEqual(Object.keys(FONTS).sort());
    expect(FACES.loud).toBe("Big Shoulders Display, Black 900");
    expect(FACES.serif).toBe("Instrument Serif, Italic");
  });

  it("counts faces by family, so Loud over Narrow is one", () => {
    expect(faceCount({ display: "loud", body: "narrow" })).toBe(1);
    expect(faceCount({ display: "loud", body: "loud" })).toBe(1);
    expect(faceCount({ display: "loud", body: "serif" })).toBe(2);
    expect(faceCount({ display: "mono", body: "narrow" })).toBe(2);
  });
});

describe("the sheet's colours", () => {
  it("wears the kit's ground, ink and faces as CSS variables", () => {
    const vars = guideVars(guideFace(CHEY_KIT));
    expect(vars).toMatchObject({
      "--g-ground": "#0a0a0b",
      "--g-ink": "#f2ece4",
      "--g-accent": "#e0182d",
      "--g-accent-text": "#ff3b4f",
      "--pf-display": FONTS.loud.stack,
      "--pf-body": FONTS.serif.stack,
      "--pf-hush-style": "italic",
      "--g-display-style": "normal",
      "--g-display-case": "uppercase",
    });
    const serif = guideVars({ ...guideFace(CHEY_KIT), display: "serif" });
    expect(serif).toMatchObject({ "--g-display-style": "italic", "--g-display-case": "none" });
    // With no line colour of its own, rules are the ink.
    expect(guideVars(guideFace(DEFAULT_KIT))["--g-line"]).toBe(DEFAULT_KIT.palette.ink);
  });

  it.each(Object.keys(GROUNDS) as Ground[])(
    "keeps the accent big-type readable and the Save button legible on %s, for every ink",
    (ground) => {
      for (const ink of INKS) {
        const face = guideFace(designer(ground, ink.hex));
        expect(contrastRatio(face.accentText, face.ground)).toBeGreaterThanOrEqual(3);
        const button = saveButton(face);
        expect(contrastRatio(button.type, button.fill)).toBeGreaterThanOrEqual(3);
      }
    },
  );

  it("puts the Save button in ink on the ground when the accent's own type won't read", () => {
    const face = { ...guideFace(CHEY_KIT), ground: "#444444", ink: "#bbbbbb", accent: "#7a7a7a" };
    const muddy = { ...face, onAccent: "#bbbbbb" };
    expect(saveButton(muddy)).toEqual({ fill: "#bbbbbb", type: "#444444" });
  });

  it("keeps Chey's type red readable as big type on her ground", () => {
    const face = guideFace(CHEY_KIT);
    expect(contrastRatio(face.accentText, face.ground)).toBeGreaterThanOrEqual(3);
  });
});
