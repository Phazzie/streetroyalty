import { describe, expect, it } from "vitest";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import { DEFAULT_KIT } from "../brand/kit.ts";
import { posterVars, splitName, storeFace, tapeWords } from "./store-face.ts";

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
    });
  });
});
