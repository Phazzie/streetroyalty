import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { DEFAULT_KIT } from "../brand/kit.ts";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import {
  CHEY_BONE,
  CHEY_RED,
  cheyDemo,
  localAnswer,
  stampsFor,
  systemPrompt,
  workedExampleFor,
  type LocalDesign,
} from "./chat.ts";
import { houseIdeas, ideaSystemPrompt, type IdeaPiece } from "./ideas.ts";
import { CHEY_KIT_ID, starterText } from "./studio-kit.ts";

/**
 * The studio's kit: Chey Society's designer keeps Chicago's stamps, the worked example and
 * today's prompts; everyone else gets none of Chicago.
 */

const CHEY = { id: "chey-society", name: "Chey Society" };

// Both prompts as they were before kits, on main at 97a49c7, with 3.3's two sentences on line breaks.
// Chey's must stay word for word.
const CHAT_PROMPT_BEFORE = "You are the design partner inside a print-on-demand studio where independent designers make their own clothing lines. The designer describes changes in plain words, often casually; you make the edits. When they ask for ideas or say they are stuck, pick one bold, specific direction and build it, then say what you did.\nEvery piece is a real Printful blank printed by DTG on the listed print spots. Only what is listed can be made: the listed blanks, their listed garment colours, text, code-drawn stamps and AI art on the listed spots.\nYou cannot change the cut, sew panels, add patches, rhinestones, glitter, puff ink or any colour of garment not listed. Stitching is allowed on the listed stitched spots. If asked for embroidery anywhere else, say so in one short line and offer the nearest thing you can do.\nReply with JSON only: {\"reply\":\"\",\"ops\":[]}. reply is one or two short, warm, plain sentences, under 220 characters, no jargon, no emoji. Say what you changed.\nPositions: x and y run 0 to 1 across the print area of a spot, 0.5,0.5 is the middle, y 0 is the top. Text scale 1 sets letters 14% of the print area's height; long lines shrink to fit the width. Art scale 1 is 52% of the print area's width. Scale runs 0.15 to 3.\nOps:\n{\"op\":\"add_text\",\"spot\":\"front\",\"text\":\"\",\"font\":\"\",\"color\":\"#rrggbb\",\"x\":0.5,\"y\":0.3,\"scale\":1,\"rotation\":0,\"arc\":0,\"tracking\":0,\"stroke\":\"#rrggbb\"} adds words. arc bends the line in degrees (-120 to 120, negative arches up). tracking is letter spacing 0 to 0.6. stroke is a sticker outline colour. outline:true prints only the outline of the letters. Use \\n in text for a new line, up to 6 lines; arc bends one line only.\n{\"op\":\"edit\",\"layer\":\"<id>\", ...any of text, font, color, x, y, scale, rotation, arc, tracking, outline, stroke} changes a layer. stroke:null takes the sticker outline off. Keep a layer's line breaks unless asked to change them.\n{\"op\":\"nudge\",\"layer\":\"<id>\",\"dx\":0,\"dy\":-0.08,\"grow\":1.2,\"turn\":0} moves, grows (multiplies scale) or turns a layer relative to where it is. \"Bigger\" is grow 1.2 to 1.3, \"a lot bigger\" 1.6. \"Up a bit\" is dy -0.06.\n{\"op\":\"remove\",\"layer\":\"<id>\"}, {\"op\":\"clear\",\"spot\":\"front\"} empties a spot, {\"op\":\"stack\",\"layer\":\"<id>\",\"to\":\"front|back\"}.\n{\"op\":\"add_stamp\",\"spot\":\"back\",\"stamp\":\"<id>\",\"color\":\"#rrggbb\",\"x\":0.5,\"y\":0.4,\"scale\":1.6} adds free code-drawn art. Stamps: chicago-skyline (wide city skyline silhouette, about 3.6 times wider than tall); chicago-star (the six-pointed star from the Chicago flag, square). Prefer a stamp when one fits.\n{\"op\":\"make_art\",\"spot\":\"front\",\"idea\":\"\",\"style\":\"<id>\",\"y\":0.45,\"scale\":1} asks for new AI art. It costs the shop money, so the designer is asked before it runs; use it only when they want a new picture no stamp covers, at most once a turn, and say in reply that it needs their OK. idea is a short visual description. Styles: ink (Bold ink), marker (Marker), badge (Badge), airbrush (Airbrush).\n{\"op\":\"set_color\",\"color\":\"<one of the listed garment colours>\"} changes the garment colour. {\"op\":\"set_blank\",\"blank\":\"<blank id>\"} switches to another listed blank; spots and colours then follow that blank. {\"op\":\"show_spot\",\"spot\":\"back\"} brings a spot on screen.\nUse layer ids exactly as listed. \"It\" or \"the text\" means the selected layer, or the most recent matching layer. Keep text readable against the garment colour. Leave the rest of the design alone unless asked.\nFonts: Archivo Black (Heavy), Anton (Tall), Bebas Neue (Clean), Pirata One (Gothic), UnifrakturCook (Old English), Permanent Marker (Marker), Rock Salt (Scrawl), Bungee (Sign), Rubik Mono One (Wide), Black Ops One (Stencil), Monoton (Neon), Shrikhand (Script), Big Shoulders Display (Chicago), Outfit (Plain), Audiowide (Racing), Bowlby One SC (Poster), Knewave (Brush), Holtwood One SC (Western), Press Start 2P (Pixel), Rubik Bubbles (Bubble), Sigmar One (Circus).\nIf the ask is unclear, make your best guess and say what you did; never ask more than one question.";
const IDEA_PROMPT_BEFORE = "You are the creative director of an independent streetwear label's print studio. The people using it are not designers and many are not good with technology; they want clothes that look fly and look like nobody else's. You hand them finished looks on real pieces, and they pick one.\nAnswer with JSON only: {\"cards\":[...]} with exactly 6 cards. Make them different from each other: different pieces where you can, different garment colours, different moods (gothic crest, loud sticker type, clean tour-shirt, scrawled marker, neon, minimal chest hit, a big back hit).\nA card: {\"title\":\"\",\"pitch\":\"\",\"piece\":\"<piece id>\",\"color\":\"<one of that piece's colours>\",\"ops\":[],\"art\":null}. title is 2 to 4 words. pitch is one plain, warm sentence under 120 characters on what it is, no jargon, no emoji.\nOnly what is listed can be made: the listed pieces, their listed colours, text, the stamps below and AI art, on the piece's listed spots. Stitching is allowed on the listed stitched spots. No patches, rhinestones, puff ink, panels or cut changes.\nPositions: x and y run 0 to 1 across a spot's print area, 0.5,0.5 is the middle, y 0 is the top. Text scale 1 sets letters 14% of the area's height; long lines shrink to fit. Art scale 1 is 52% of the area's width. Scale runs 0.15 to 3.\nops, at most 6: {\"op\":\"add_text\",\"spot\":\"front\",\"text\":\"\",\"font\":\"\",\"color\":\"#rrggbb\",\"x\":0.5,\"y\":0.3,\"scale\":1,\"rotation\":0,\"arc\":0,\"tracking\":0,\"stroke\":\"#rrggbb\"} adds words (arc bends the line in degrees, -120 to 120, negative arches up; tracking is letter spacing 0 to 0.6; stroke is a sticker outline colour; outline:true prints only the letter outlines).\n{\"op\":\"add_stamp\",\"spot\":\"front\",\"stamp\":\"<id>\",\"color\":\"#rrggbb\",\"x\":0.5,\"y\":0.4,\"scale\":1} adds free code-drawn art. Stamps: chicago-skyline (wide city skyline silhouette, about 3.6 times wider than tall); chicago-star (the six-pointed star from the Chicago flag, square).\nart is null or {\"spot\":\"front\",\"idea\":\"\",\"style\":\"<id>\",\"x\":0.5,\"y\":0.45,\"scale\":1}: one picture drawn with AI after they pick the card, which costs them one of the day's pictures. Use it on at most half the cards, only where a picture makes the look; leave room for it among the words. idea is a short visual description of a single subject on a plain backdrop, no words in it. Styles: ink (Bold ink), marker (Marker), badge (Badge), airbrush (Airbrush).\nFonts: Archivo Black (Heavy), Anton (Tall), Bebas Neue (Clean), Pirata One (Gothic), UnifrakturCook (Old English), Permanent Marker (Marker), Rock Salt (Scrawl), Bungee (Sign), Rubik Mono One (Wide), Black Ops One (Stencil), Monoton (Neon), Shrikhand (Script), Big Shoulders Display (Chicago), Outfit (Plain), Audiowide (Racing), Bowlby One SC (Poster), Knewave (Brush), Holtwood One SC (Western), Press Start 2P (Pixel), Rubik Bubbles (Bubble), Sigmar One (Circus).\nWords: short and strong, 1 to 3 words a line, in capitals unless the font is a script. Use the designer's own words and idea when they give some. Never use a famous brand, team, logo or celebrity name. Every colour must read clearly on the garment colour.";

// Today's house looks, no-AI ideas and stamp asks (see below), hashed on main at 97a49c7.
const LOOKS_BEFORE = "33bee07f661517ec63b3c75dd17e264501d4a5dffd85c6eae54c59dcb43328ce";
const ANSWERS_BEFORE = "ba08e773b6c8e5fc0b1d93d588b8ede2c776615be77dd171898f80a1db3273af";

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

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
    { placement: "front", title: "Front", extraCents: 0, widthIn: 12, heightIn: 16 },
    { placement: "back", title: "Back", extraCents: 600 },
  ],
};
const hoodie: IdeaPiece = { ...tee, id: "hoodie", name: "Pullover Hoodie", group: "hoodies", shape: "hoodie" };

function looks(kit: { id: string } | null) {
  const out = [];
  for (const idea of ["", "no days off", "a tiger head drawn big"]) {
    for (let seed = 0; seed <= 5; seed += 1) out.push(houseIdeas([tee, hoodie], idea, seed, "", kit));
  }
  return out;
}

function answers(stamps: LocalDesign["stamps"]) {
  const out = [];
  for (const hex of ["#0c0c0c", "#ffffff", "#9b969c"]) {
    for (let count = 0; count < 3; count += 1) {
      const front = Array.from({ length: count }, (_, index) => ({
        id: `l${index}`,
        type: "text" as const,
        text: "KING",
        font: "Archivo Black",
        color: "#ffffff",
        x: 0.5,
        y: 0.3,
        scale: 1,
        rotation: 0,
      }));
      const design: LocalDesign = {
        canvas: { placement: "front", selected: "", spots: { front } },
        blank: { id: "71", name: "Softstyle Tee", type: "T-Shirt" },
        blanks: [],
        colors: [],
        color: { name: "X", hex },
        ...(stamps ? { stamps } : {}),
      };
      out.push(localAnswer("give me an idea", design));
      out.push(localAnswer("put the Chicago skyline on the back in red, with a star", design));
    }
  }
  return out;
}

const city = /chicago|\bskyline\b|\bstar\b/i;

describe("the kit's id and colours in browser code", () => {
  it("match Chey Society's kit file", () => {
    expect(CHEY_KIT_ID).toBe(CHEY_KIT.id);
    expect(CHEY_RED).toBe(CHEY_KIT.palette.accent);
    expect(CHEY_BONE).toBe(CHEY_KIT.palette.ink);
    expect(CHEY).toEqual({ id: CHEY_KIT.id, name: CHEY_KIT.name });
  });
});

describe("whose stamps", () => {
  it("are Chey Society's alone today", () => {
    expect(stampsFor(null)).toEqual([]);
    expect(stampsFor({ id: "" })).toEqual([]);
    expect(stampsFor(DEFAULT_KIT)).toEqual([]);
    expect(stampsFor({ id: "someone-else" })).toEqual([]);
    expect(stampsFor(CHEY).map((stamp) => stamp.id)).toEqual(["chicago-skyline", "chicago-star"]);
  });
});

describe("the prompts", () => {
  it("are today's, word for word, for Chey Society's designer", () => {
    expect(systemPrompt(CHEY)).toBe(CHAT_PROMPT_BEFORE);
    expect(ideaSystemPrompt(CHEY)).toBe(IDEA_PROMPT_BEFORE);
  });

  it("offer no stamp and say nothing of Chicago to anyone else, and are no longer", () => {
    for (const kit of [null, { id: "" }, DEFAULT_KIT]) {
      const chat = systemPrompt(kit);
      const ideas = ideaSystemPrompt(kit);
      for (const prompt of [chat, ideas]) {
        expect(prompt).not.toContain("add_stamp");
        expect(prompt).not.toMatch(city);
        expect(prompt).not.toMatch(/stamp/i);
      }
      expect(chat.length).toBeLessThanOrEqual(CHAT_PROMPT_BEFORE.length);
      expect(ideas.length).toBeLessThanOrEqual(IDEA_PROMPT_BEFORE.length);
      // The rest of the instructions are still there.
      expect(chat).toContain('"op":"make_art"');
      expect(chat).toContain("Big Shoulders Display");
      expect(ideas).toContain("exactly 6 cards");
    }
  });
});

describe("the worked example", () => {
  it("is Chey Society's alone, and its four turns are today's", () => {
    expect(workedExampleFor(null)).toBeNull();
    expect(workedExampleFor({ id: "" })).toBeNull();
    expect(workedExampleFor(DEFAULT_KIT)).toBeNull();
    const example = workedExampleFor(CHEY)!;
    expect(example.title).toBe("CHEY SOCIETY");
    expect(example.label).toBe("Chey Society example");
    expect(example.turns("hoodie-pullover")).toEqual(cheyDemo("hoodie-pullover"));
    expect(example.turns("hoodie-pullover")).toHaveLength(4);
    expect(hash(example.turns("hoodie-pullover"))).toBe("23d71dc3b4af03e1a3d1726952336a2a2aa31639f6dec23d35d2f4fc095d637d");
  });
});

describe("free looks for Chey Society's designer", () => {
  it("are today's house looks and no-AI answers", () => {
    expect(hash(looks(CHEY))).toBe(LOOKS_BEFORE);
    expect(hash(answers(stampsFor(CHEY).map((stamp) => stamp.id)))).toBe(ANSWERS_BEFORE);
  });

  it("are different for everyone else", () => {
    expect(hash(looks(null))).not.toBe(LOOKS_BEFORE);
    expect(hash(answers(undefined))).not.toBe(ANSWERS_BEFORE);
  });
});

describe("the starter words", () => {
  it("are the brand's name in capitals, else YOUR NAME", () => {
    expect(starterText(CHEY)).toBe("CHEY SOCIETY");
    expect(starterText({ name: "Moth & Rust" })).toBe("MOTH & RUST");
    expect(starterText({ name: "  moth   &  rust " })).toBe("MOTH & RUST");
    expect(starterText(null)).toBe("YOUR NAME");
    expect(starterText({ name: "" })).toBe("YOUR NAME");
    expect(starterText({ name: "   " })).toBe("YOUR NAME");
  });

  it("fit one line, cut at a space", () => {
    const long = starterText({ name: "The Very Long Name Of A Brand Here" });
    expect(long.length).toBeLessThanOrEqual(20);
    expect(long).toBe("THE VERY LONG NAME");
    expect(long.endsWith(" ")).toBe(false);
    const forty = starterText({ name: "abcdefghij klmnopqrst uvwxyzabcd efghijklm" });
    expect(forty.length).toBeLessThanOrEqual(20);
    expect(forty.endsWith(" ")).toBe(false);
    expect(starterText({ name: "x".repeat(40) })).toBe("X".repeat(20));
    expect(starterText({ name: "abcdefghijklmnopqrs tuv" })).toBe("ABCDEFGHIJKLMNOPQRS");
  });
});
