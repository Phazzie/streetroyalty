import { describe, expect, it } from "vitest";
import { contrastRatio } from "../contrast.ts";
import { WARN_CONTRAST } from "./preflight.ts";
import {
  houseIdeas,
  ideaPrompt,
  ideaSystemPrompt,
  landedTitle,
  landingOps,
  logoCards,
  MAX_CARDS,
  parseIdeas,
  printWords,
  promptPieces,
  type IdeaPiece,
} from "./ideas.ts";

const tee: IdeaPiece = {
  id: "tee",
  name: "Heavy Tee",
  group: "tees",
  shape: "tee",
  house: true,
  colors: [
    { name: "Black", hex: "#111111" },
    { name: "White", hex: "#ffffff" },
    { name: "Red", hex: "#c81e1e" },
  ],
  spots: [
    { placement: "front", title: "Front", extraCents: 0 },
    { placement: "back", title: "Back", extraCents: 600 },
  ],
};
const hoodie: IdeaPiece = {
  ...tee,
  id: "hoodie",
  name: "Pullover Hoodie",
  group: "hoodies",
  shape: "hoodie",
};
const cap: IdeaPiece = {
  ...tee,
  id: "4711",
  name: "Dad Hat",
  group: "hats",
  shape: "hat",
  house: false,
  spots: [{ placement: "front", title: "Front", extraCents: 0 }],
};
const bare: IdeaPiece = { ...tee, id: "bare", house: false, spots: [] };

describe("the pieces Claude chooses from", () => {
  it("is only the picked piece when there is one", () => {
    expect(promptPieces([tee, hoodie, cap], "4711").map((piece) => piece.id)).toEqual(["4711"]);
  });

  it("puts house pieces first, spreads the rest across kinds and leaves out pieces with no spot", () => {
    const more = Array.from({ length: 40 }, (_, index) => ({ ...cap, id: `hat-${index}` }));
    const bags = Array.from({ length: 3 }, (_, index) => ({
      ...cap,
      id: `bag-${index}`,
      group: "bags" as const,
    }));
    const list = promptPieces([bare, tee, hoodie, ...more, ...bags]);
    expect(list.slice(0, 2).map((piece) => piece.id)).toEqual(["tee", "hoodie"]);
    expect(list.some((piece) => piece.id === "bare")).toBe(false);
    expect(list.filter((piece) => piece.group === "bags")).toHaveLength(3);
    expect(list).toHaveLength(30);
  });

  it("keeps stitched spots so looks can stitch them, including a piece with only stitched spots", () => {
    const stitched = { placement: "embroidery_chest_left", title: "Left chest (stitched)", extraCents: 785 };
    const beanie = { ...cap, id: "beanie-cuffed", spots: [{ ...stitched, placement: "embroidery_front", title: "Front" }] };
    const list = promptPieces([{ ...hoodie, spots: [...hoodie.spots, stitched] }, beanie]);
    expect(list.map((piece) => piece.id)).toEqual(["hoodie", "beanie-cuffed"]);
    expect(list[0]?.spots.map((spot) => spot.placement)).toEqual(["front", "back", "embroidery_chest_left"]);
    expect(ideaSystemPrompt()).toMatch(/stitch/i);
    expect(ideaSystemPrompt()).not.toMatch(/No embroidery/);
  });
});

describe("the prompt", () => {
  it("lists each piece with its colours and spots, and the designer's idea", () => {
    const text = ideaPrompt([tee], "a tiger for my brother", 0);
    expect(text).toContain(
      "tee | Heavy Tee | colours: Black, White, Red | spots: front (Front), back (Back)",
    );
    expect(text).toContain("Their idea, in their words: a tiger for my brother");
    expect(ideaPrompt([tee, hoodie], "", 2)).toContain("surprise them");
    expect(ideaPrompt([tee, hoodie], "", 2)).toContain("seen 2 sets");
    expect(ideaSystemPrompt()).toContain(`exactly ${MAX_CARDS} cards`);
  });
});

describe("reading Claude's cards", () => {
  const raw = JSON.stringify({
    cards: [
      {
        title: "Night crest",
        pitch: "Old English over a star.",
        piece: "hoodie",
        color: "black",
        ops: [
          {
            op: "add_text",
            spot: "front",
            text: "NO DAYS OFF",
            font: "UnifrakturCook",
            color: "#111111",
            y: 0.3,
            arc: -40,
          },
          { op: "add_stamp", spot: "sleeve", stamp: "chicago-star", color: "#e11d2e" },
          { op: "clear", spot: "front" },
          { op: "set_blank", blank: "something" },
        ],
        art: null,
      },
      {
        title: "Tiger",
        pitch: "A tiger.",
        piece: "tee",
        color: "Red",
        ops: [],
        art: { idea: "a tiger head", style: "nope", spot: "back" },
      },
      {
        title: "Ghost piece",
        piece: "not-offered",
        color: "Black",
        ops: [{ op: "add_text", text: "HI" }],
      },
      {
        title: "Empty",
        piece: "tee",
        color: "White",
        ops: [{ op: "remove", layer: "x" }],
        art: null,
      },
    ],
  });
  const cards = parseIdeas(`Here you go:\n${raw}`, [tee, hoodie], { id: "chey-society" });

  it("keeps only cards on offered pieces with something on them", () => {
    expect(cards.map((card) => card.title)).toEqual(["Night crest", "Tiger"]);
  });

  it("keeps only words and stamps, on the piece's own spots, in ink that reads", () => {
    const [crest] = cards;
    expect(crest!.color).toEqual({ name: "Black", hex: "#111111" });
    expect(crest!.ops.map((op) => op.op)).toEqual(["add_text", "add_stamp"]);
    // Black words on a black hoodie would vanish, so they come back white.
    expect(crest!.ops[0]).toMatchObject({ text: "NO DAYS OFF", color: "#ffffff", spot: "front" });
    // A spot the hoodie doesn't have falls back to its first.
    expect(crest!.ops[1]).toMatchObject({ spot: "front" });
    expect(crest!.placement).toBe("front");
  });

  it("carries a picture to draw on its own spot with a known style", () => {
    const tiger = cards[1]!;
    expect(tiger.art).toEqual({ op: "make_art", spot: "back", idea: "a tiger head", style: "ink" });
    expect(tiger.placement).toBe("back");
    expect(tiger.by).toBe("claude");
  });

  it("drops a stamp the designer's kit doesn't offer", () => {
    const plain = parseIdeas(raw, [tee, hoodie]);
    expect(plain.map((card) => card.title)).toEqual(["Night crest", "Tiger"]);
    expect(plain[0]!.ops.map((op) => op.op)).toEqual(["add_text"]);
    expect(parseIdeas(raw, [tee, hoodie], { id: "" })[0]!.ops.map((op) => op.op)).toEqual(["add_text"]);
  });

  it("gives nothing for an answer with no cards", () => {
    expect(parseIdeas("no idea", [tee])).toEqual([]);
    expect(parseIdeas('{"cards":"nope"}', [tee])).toEqual([]);
    expect(parseIdeas("{broken", [tee])).toEqual([]);
  });
});

describe("free house cards", () => {
  it("makes six finished looks on house pieces in readable ink", () => {
    const cards = houseIdeas([tee, hoodie, cap]);
    expect(cards).toHaveLength(MAX_CARDS);
    expect(new Set(cards.map((card) => card.piece.id))).toEqual(new Set(["tee", "hoodie"]));
    expect(new Set(cards.map((card) => card.title)).size).toBe(MAX_CARDS);
    for (const card of cards) {
      expect(card.ops.length).toBeGreaterThan(0);
      expect(card.by).toBe("house");
      expect(card.art).toBeNull();
    }
  });

  it("puts a look on the back of a piece with a zip down its front", () => {
    const zip: IdeaPiece = {
      ...hoodie,
      id: "hoodie-zip",
      name: "Full-Zip Hoodie",
      shape: "ziphoodie",
      spots: [
        { placement: "front", title: "Front", extraCents: 0, widthIn: 13, heightIn: 13 },
        { placement: "back", title: "Back", extraCents: 1400, widthIn: 12, heightIn: 16 },
      ],
    };
    const cards = houseIdeas([zip, tee]);
    expect(
      cards.filter((card) => card.piece.id === "hoodie-zip").map((card) => card.placement),
    ).toEqual(["back", "back", "back"]);
    expect(cards.find((card) => card.piece.id === "hoodie-zip")?.area).toEqual({
      widthIn: 12,
      heightIn: 16,
    });
    // Every other piece keeps its first spot.
    expect(
      new Set(cards.filter((card) => card.piece.id === "tee").map((card) => card.placement)),
    ).toEqual(new Set(["front"]));
  });

  it("puts no stamp and no Chicago on any card for a kit without stamps", () => {
    for (let seed = 0; seed <= 5; seed += 1) {
      for (const idea of ["", "no days off", "a tiger with flames for my brother"]) {
        for (const card of houseIdeas([tee, hoodie, cap], idea, seed)) {
          expect(card.ops.some((op) => op.op === "add_stamp")).toBe(false);
          expect(`${card.title} ${card.pitch}`).not.toMatch(/chicago|\bskyline\b|\bstar\b/i);
          expect(card.ops.length).toBeGreaterThan(0);
          for (const op of card.ops) {
            if (op.op !== "add_text") continue;
            expect(contrastRatio(op.color!, card.color.hex), `${card.title} on ${card.color.name}`).toBeGreaterThanOrEqual(
              WARN_CONTRAST,
            );
          }
        }
      }
    }
  });

  it("keeps the crest's star and the tour shirt's skyline for Chey Society's designer", () => {
    const stamps = houseIdeas([tee, hoodie], "", 0, "", { id: "chey-society" }).flatMap((card) =>
      card.ops.flatMap((op) => (op.op === "add_stamp" ? [op.stamp] : [])),
    );
    expect(stamps).toEqual(["chicago-star", "chicago-skyline"]);
  });

  it("puts short words of the designer's on every card", () => {
    const cards = houseIdeas([tee], "Mama's boy");
    const printed = cards.map((card) =>
      card.ops.flatMap((op) => (op.op === "add_text" ? [op.text] : [])).join(" "),
    );
    // The stacked look splits them over two lines.
    expect(printed.every((text) => text.includes("MAMA'S BOY"))).toBe(true);
  });

  it("turns a longer idea into the picture to draw, with the words moved under it", () => {
    const cards = houseIdeas([tee], "a tiger with flames coming off it for my brother");
    expect(cards[0]!.art).toMatchObject({
      idea: "a tiger with flames coming off it for my brother",
      spot: "front",
    });
    expect(cards[0]!.ops.every((op) => op.op === "add_text" && (op.y ?? 0) > 0.6)).toBe(true);
  });

  it("stays on the picked piece, and shows something new for each seed", () => {
    expect(
      houseIdeas([tee, hoodie, cap], "", 0, "4711").every((card) => card.piece.id === "4711"),
    ).toBe(true);
    const first = houseIdeas([tee, hoodie]).map((card) => card.id);
    const next = houseIdeas([tee, hoodie], "", 1).map((card) => card.id);
    expect(next.some((id) => first.includes(id))).toBe(false);
    expect(houseIdeas([bare])).toEqual([]);
  });

  it("only takes a short line of the designer's as words to print", () => {
    expect(printWords("no days off")).toBe("NO DAYS OFF");
    expect(printWords("   ")).toBe("");
    expect(printWords("a tiger with flames for my brother")).toBe("");
  });
});

describe("logo cards", () => {
  it("puts a cut-out logo on the colour it stands out on most", () => {
    const cards = logoCards([tee, hoodie], "#f5f5f5", true);
    expect(cards.map((card) => card.piece.id)).toEqual(["tee", "hoodie"]);
    expect(cards[0]!.color.name).toBe("Black");
    expect(logoCards([tee], "#111111", true)[0]!.color.name).toBe("White");
  });

  it("keeps a logo on a solid backdrop on the lightest colour", () => {
    expect(logoCards([tee], "#f5f5f5", false)[0]!.color.name).toBe("White");
    expect(
      logoCards([tee, hoodie, cap], "#000000", true, "4711").map((card) => card.piece.id),
    ).toEqual(["4711"]);
  });
});

describe("logo cards for a logo of more than one ink", () => {
  it("picks the colour every ink reads on, not just the main one", () => {
    const piece: IdeaPiece = {
      ...tee,
      colors: [
        { name: "Black", hex: "#111111" },
        { name: "White", hex: "#ffffff" },
        { name: "Grey", hex: "#9a9a9a" },
      ],
    };
    // A red mark alone is fine on black; with black words under it, only white keeps both.
    expect(logoCards([piece], "#e01e3c", true)[0]!.color.name).toBe("White");
    expect(logoCards([piece], ["#e01e3c", "#111111"], true)[0]!.color.name).toBe("White");
    expect(logoCards([piece], ["#f5f5f5"], true)[0]!.color.name).toBe("Black");
    expect(logoCards([piece], ["#f5f5f5", "#ffd400"], true)[0]!.color.name).toBe("Black");
  });
});

describe("the print area on a card", () => {
  it("comes from the piece when it knows its spot's size, so the card lays out as the studio will", () => {
    const sized: IdeaPiece = {
      ...tee,
      spots: [{ placement: "front", title: "Front", extraCents: 0, widthIn: 4.5, heightIn: 13 }],
    };
    expect(houseIdeas([sized])[0]!.area).toEqual({ widthIn: 4.5, heightIn: 13 });
    expect(logoCards([sized], "#111111", true)[0]!.area).toEqual({ widthIn: 4.5, heightIn: 13 });
    expect(houseIdeas([tee])[0]!.area).toBeUndefined();
  });
});

describe("landing a picked card", () => {
  it("clears the starter words, shows the card's spot, sets its colour, then puts its edits on", () => {
    const [card] = houseIdeas([tee], "NO SLEEP", 0);
    const ops = landingOps({ kind: "idea", card: card! });
    expect(ops.slice(0, 4)).toEqual([
      { op: "clear" },
      { op: "show_spot", spot: "front" },
      { op: "clear", spot: "front" },
      { op: "set_color", color: card!.color.name },
    ]);
    expect(ops.slice(4)).toEqual(card!.ops);
    expect(landedTitle({ kind: "idea", card: card! })).toBe(card!.title);
  });

  it("lands a logo card with no words of its own, named for the piece", () => {
    const [card] = logoCards([hoodie], "#111111", true);
    const start = { kind: "logo" as const, card: card!, src: "data:image/png;base64,AA" };
    expect(landingOps(start).map((op) => op.op)).toEqual([
      "clear",
      "show_spot",
      "clear",
      "set_color",
    ]);
    expect(landedTitle(start)).toBe("Logo hoodie");
  });
});
