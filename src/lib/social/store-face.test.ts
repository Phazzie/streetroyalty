import { describe, expect, it } from "vitest";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import { DEFAULT_KIT } from "../brand/kit.ts";
import { DEFAULT_LOOK } from "../stores/look.ts";
import {
  faceWithLook,
  LETTER_EM,
  nameFit,
  posterVars,
  splitName,
  storeFace,
  tapeWords,
} from "./store-face.ts";

const NIGHT = { ground: "#0b0b0d", ink: "#f2ead9", extra: [] };

describe("storeFace", () => {
  it("draws Chey Society from her kit", () => {
    const face = storeFace(CHEY_KIT);
    expect(face).toMatchObject({
      front: "poster",
      mark: "/chey/chy-eye.svg",
      ground: "#0a0a0b",
      ink: "#f2ece4",
      accent: "#e0182d",
      accentText: "#ff3b4f",
      display: "loud",
      body: "serif",
      tagline: CHEY_KIT.voice.tagline,
    });
    expect(face.extras.map((extra) => extra.name)).toEqual(["Fill red", "Red on paper", "Wine"]);
  });

  it("gives a store kit without a text red its accent", () => {
    const kit = { ...DEFAULT_KIT, palette: { ...NIGHT, accent: "#d6ff3c" } };
    expect(storeFace(kit).accentText).toBe("#d6ff3c");
  });

  it("never carries a brand's hidden spots, banned words or house settings", () => {
    const face = storeFace({
      ...CHEY_KIT,
      garmentColors: ["black"],
      voice: { tagline: "Hers.", avoidWords: ["cheap"] },
      rules: { markSpots: ["inside_label"] },
    });
    const json = JSON.stringify(face);
    for (const key of ["garmentColors", "rules", "avoidWords", "markSpots", "house", "site"]) {
      expect(json).not.toContain(key);
    }
    expect(json).not.toContain("cheap");
    expect(json).not.toContain("inside_label");
  });

  it("reads an unknown front as the poster", () => {
    const kit = { ...DEFAULT_KIT, front: "roll-up" } as unknown as typeof DEFAULT_KIT;
    expect(storeFace(kit).front).toBe("poster");
    expect(storeFace({ ...DEFAULT_KIT, front: "corner" }).front).toBe("corner");
  });

  it("puts on the accent whichever of ground and ink reads better", () => {
    expect(storeFace(CHEY_KIT).onAccent).toBe("#f2ece4");
    const pale = { ...DEFAULT_KIT, palette: { ...NIGHT, accent: "#f5ebdd" } };
    expect(storeFace(pale).onAccent).toBe("#0b0b0d");
  });
});

describe("splitName", () => {
  it("keeps the last word apart", () => {
    expect(splitName("Chey Society")).toEqual(["Chey", "Society"]);
    expect(splitName("Big Mike Customs")).toEqual(["Big Mike", "Customs"]);
  });

  it("leaves a one-word name whole", () => {
    expect(splitName("Ada")).toEqual(["Ada", ""]);
    expect(splitName("  Ada  ")).toEqual(["Ada", ""]);
  });
});

describe("tapeWords", () => {
  it("runs the name, the extra colours and made to order, each once", () => {
    const extras = [
      { name: "Red", hex: "#e3262f" },
      { name: "Gold", hex: "#d4a017" },
      { name: "Red", hex: "#e3262f" },
    ];
    expect(tapeWords("Ada", extras)).toEqual(["Ada", "Red", "Gold", "Made to order"]);
    expect(tapeWords("Made to order", [])).toEqual(["Made to order"]);
  });
});

describe("posterVars", () => {
  it("sets the poster's colours and faces from the face", () => {
    expect(posterVars(storeFace(CHEY_KIT))).toEqual({
      "--pf-ground": "#0a0a0b",
      "--pf-ink": "#f2ece4",
      "--pf-accent": "#e0182d",
      "--pf-accent-text": "#ff3b4f",
      "--pf-on-accent": "#f2ece4",
      "--pf-display": "var(--font-display)",
      "--pf-body": '"Instrument Serif", Georgia, "Times New Roman", serif',
      "--pf-display-weight": "900",
      "--pf-body-weight": "400",
      "--pf-hush-style": "italic",
    });
  });

  it("sets the last word upright unless the body face is the serif, narrow at 700", () => {
    const narrow = { ...DEFAULT_KIT, type: { display: "narrow", body: "narrow" } } as const;
    expect(posterVars(storeFace(narrow))).toMatchObject({
      "--pf-display-weight": "700",
      "--pf-body-weight": "700",
      "--pf-hush-style": "normal",
    });
    const mono = { ...DEFAULT_KIT, type: { display: "mono", body: "serif" } } as const;
    expect(posterVars(storeFace(mono))).toMatchObject({
      "--pf-display-weight": "700",
      "--pf-hush-style": "italic",
    });
  });
});

describe("faceWithLook", () => {
  it("puts the look's ground, accent, mark and font on a face", () => {
    const face = storeFace({ ...DEFAULT_KIT, voice: { tagline: "Hi.", avoidWords: [] } });
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    const next = faceWithLook(face, {
      ...DEFAULT_LOOK,
      ground: "bone",
      accent: "#b0101f",
      font: "serif",
      logo,
    });
    expect(next).toMatchObject({
      ground: "#efe6d8",
      ink: "#141012",
      accent: "#b0101f",
      accentText: "#b0101f",
      onAccent: "#efe6d8",
      mark: logo,
      display: "serif",
      // A body face that matched the headline follows it, as the saved kit does.
      body: "serif",
      tagline: "Hi.",
      front: face.front,
    });
  });

  it("keeps a body face picked on its own, and a house text red", () => {
    const face = storeFace(CHEY_KIT);
    const next = faceWithLook(face, { ...DEFAULT_LOOK, font: "narrow" });
    expect(next.body).toBe("serif");
    expect(next.display).toBe("narrow");
    expect(next.accentText).toBe("#ff3b4f");
  });
});

describe("nameFit", () => {
  const cqi = (size: string) => Number(/([\d.]+)cqi/.exec(size)?.[1]);

  it("sizes each half of the name from its longest word, smaller for longer words", () => {
    const short = nameFit(["Ada", ""], "loud", "serif");
    const long = nameFit(["Thunderclaps", ""], "loud", "serif");
    expect(cqi(long.first)).toBeLessThan(cqi(short.first));
    expect(short.last).toBe("");
    expect(nameFit(["Big Mike", "Customs"], "loud", "serif").last).toMatch(/cqi/);
  });

  it("fits a word of twelve letters across its line in every face", () => {
    for (const face of ["loud", "serif", "narrow", "mono"] as const) {
      const { first } = nameFit(["Wwwwwwwwwwww", ""], face, face);
      // Twelve capitals at the face's letter width still fit across the line.
      expect(cqi(first) * 12 * LETTER_EM[face].upper).toBeLessThanOrEqual(100);
    }
  });

  it("stops shrinking past twelve letters, so a longer word wraps instead of going tiny", () => {
    expect(nameFit(["Supercalifragilistic", ""], "loud", "loud").first).toBe(
      nameFit(["Thunderclaps", ""], "loud", "loud").first,
    );
  });

  it("is a wider face's headline smaller than a narrow one's", () => {
    expect(cqi(nameFit(["Customs", ""], "mono", "mono").first)).toBeLessThan(
      cqi(nameFit(["Customs", ""], "narrow", "narrow").first),
    );
  });
});
