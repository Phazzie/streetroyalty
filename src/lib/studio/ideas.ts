/**
 * Idea cards for the phone start screen. Each card is a whole look on a real piece: the
 * piece, its garment colour, and the edits that put words and stamps on it, in the same
 * edit list the design chat uses, so the studio lands a picked card through the same
 * path. A card may also carry one picture to draw with AI, which waits for the
 * designer's yes. Pure: the prompt, the parser, and the free cards the studio offers
 * with no model behind it.
 */
import { areaSeams } from "../gfx/garments/seams.ts";
import type { PieceCard } from "../pod/piece-cards.ts";
import { isStitched } from "../pod/embroidery.ts";
import { ART_STYLES, isArtStyle, type ArtStyleId } from "../ai/art-styles.ts";
import { luminance } from "../color.ts";
import { contrastRatio } from "../contrast.ts";
import { fontList, inksFor, matchGarmentColor, parseOp, stampsFor, type ChatOp, type StampId } from "./chat.ts";
import { FAIL_CONTRAST, WARN_CONTRAST, textFit } from "./preflight.ts";

export type IdeaPiece = Pick<
  PieceCard,
  "id" | "name" | "group" | "shape" | "colors" | "spots" | "house"
> & {
  imageUrl?: string;
};

export type SpotArea = { widthIn: number; heightIn: number };

/** A spot's print area from the piece card, when it has one. */
export function spotArea(piece: Pick<IdeaPiece, "spots">, placement: string): { area?: SpotArea } {
  const spot = piece.spots.find((item) => item.placement === placement);
  return spot?.widthIn && spot.heightIn
    ? { area: { widthIn: spot.widthIn, heightIn: spot.heightIn } }
    : {};
}

export type IdeaArt = {
  op: "make_art";
  spot: string;
  idea: string;
  style: ArtStyleId;
  x?: number;
  y?: number;
  scale?: number;
};

export type IdeaCard = {
  id: string;
  /** A short name for the look. It becomes the piece's title. */
  title: string;
  /** One line on what it is and why it works. */
  pitch: string;
  piece: { id: string; name: string; shape: string };
  color: { name: string; hex: string };
  /** The spot the card shows, the one most of the look is on. */
  placement: string;
  /** That spot's print area, when the piece card knows it, so the card lays out as the studio will. */
  area?: SpotArea;
  /** Words and stamps, as design chat edits. Free to put on. */
  ops: ChatOp[];
  /** A picture to draw with AI after the card is picked. Costs one of the day's pictures. */
  art: IdeaArt | null;
  by: "claude" | "house";
};

export const MAX_CARDS = 6;
const MAX_CARD_OPS = 6;
/** How many pieces Claude is shown to choose from when the designer hasn't picked one. */
const PROMPT_PIECES = 30;

const clip = (value: unknown, max: number) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/**
 * Pieces the studio can design on: at least one print spot and one colour. Stitched spots
 * stay, so a look can stitch them.
 */
export function designable(pieces: readonly IdeaPiece[]): IdeaPiece[] {
  return pieces.filter((piece) => piece.spots.length > 0 && piece.colors.length > 0);
}

/**
 * The pieces offered to Claude: the picked one alone, else the house pieces and then a
 * spread across kinds, so ideas aren't all tees.
 */
export function promptPieces(pieces: readonly IdeaPiece[], pieceId = ""): IdeaPiece[] {
  const usable = designable(pieces);
  const picked = usable.find((piece) => piece.id === pieceId);
  if (picked) return [picked];
  const house = usable.filter((piece) => piece.house);
  const byGroup = new Map<string, IdeaPiece[]>();
  for (const piece of usable) {
    if (piece.house) continue;
    byGroup.set(piece.group, [...(byGroup.get(piece.group) ?? []), piece]);
  }
  const spread: IdeaPiece[] = [];
  for (let round = 0; spread.length + house.length < PROMPT_PIECES; round += 1) {
    let added = false;
    for (const list of byGroup.values()) {
      const piece = list[round];
      if (!piece) continue;
      spread.push(piece);
      added = true;
      if (spread.length + house.length >= PROMPT_PIECES) break;
    }
    if (!added) break;
  }
  return [...house, ...spread].slice(0, PROMPT_PIECES);
}

/* ------------------------------------------------------------ the prompt */

/** The standing instructions. Stamps are offered only when the designer's kit has some. */
export function ideaSystemPrompt(kit: { id: string } | null = null): string {
  const stamps = stampsFor(kit);
  return [
    "You are the creative director of an independent streetwear label's print studio. The people using it are not designers and many are not good with technology; they want clothes that look fly and look like nobody else's. You hand them finished looks on real pieces, and they pick one.",
    `Answer with JSON only: {"cards":[...]} with exactly ${MAX_CARDS} cards. Make them different from each other: different pieces where you can, different garment colours, different moods (gothic crest, loud sticker type, clean tour-shirt, scrawled marker, neon, minimal chest hit, a big back hit).`,
    'A card: {"title":"","pitch":"","piece":"<piece id>","color":"<one of that piece\'s colours>","ops":[],"art":null}. title is 2 to 4 words. pitch is one plain, warm sentence under 120 characters on what it is, no jargon, no emoji.',
    `Only what is listed can be made: the listed pieces, their listed colours, ${stamps.length > 0 ? "text, the stamps below and AI art" : "text and AI art"}, on the piece's listed spots. Stitching is allowed on the listed stitched spots. No patches, rhinestones, puff ink, panels or cut changes.`,
    "Positions: x and y run 0 to 1 across a spot's print area, 0.5,0.5 is the middle, y 0 is the top. Text scale 1 sets letters 14% of the area's height; long lines shrink to fit. Art scale 1 is 52% of the area's width. Scale runs 0.15 to 3.",
    'ops, at most 6: {"op":"add_text","spot":"front","text":"","font":"","color":"#rrggbb","x":0.5,"y":0.3,"scale":1,"rotation":0,"arc":0,"tracking":0,"stroke":"#rrggbb"} adds words (arc bends the line in degrees, -120 to 120, negative arches up; tracking is letter spacing 0 to 0.6; stroke is a sticker outline colour; outline:true prints only the letter outlines).',
    ...(stamps.length > 0
      ? [
          `{"op":"add_stamp","spot":"front","stamp":"<id>","color":"#rrggbb","x":0.5,"y":0.4,"scale":1} adds free code-drawn art. Stamps: ${stamps.map((stamp) => `${stamp.id} (${stamp.note})`).join("; ")}.`,
        ]
      : []),
    `art is null or {"spot":"front","idea":"","style":"<id>","x":0.5,"y":0.45,"scale":1}: one picture drawn with AI after they pick the card, which costs them one of the day's pictures. Use it on at most half the cards, only where a picture makes the look; leave room for it among the words. idea is a short visual description of a single subject on a plain backdrop, no words in it. Styles: ${ART_STYLES.map((style) => `${style.id} (${style.label})`).join(", ")}.`,
    `Fonts: ${fontList(stamps)}.`,
    "Words: short and strong, 1 to 3 words a line, in capitals unless the font is a script. Use the designer's own words and idea when they give some. Never use a famous brand, team, logo or celebrity name. Every colour must read clearly on the garment colour.",
  ].join("\n");
}

/** The pieces to choose from and the designer's idea, as the user message. */
export function ideaPrompt(pieces: readonly IdeaPiece[], words: string, seed = 0): string {
  const lines = pieces.map(
    (piece) =>
      `- ${piece.id} | ${piece.name} | colours: ${piece.colors
        .slice(0, 10)
        .map((color) => color.name)
        .join(", ")} | spots: ${piece.spots
        .slice(0, 4)
        .map((spot) => `${spot.placement} (${spot.title})`)
        .join(", ")}`,
  );
  const idea = clip(words, 300);
  return [
    pieces.length === 1 ? "The piece they picked:" : "Pieces to choose from:",
    ...lines,
    idea
      ? `Their idea, in their words: ${idea}`
      : "They have no idea yet and asked you to surprise them.",
    seed > 0
      ? `They have seen ${seed} set${seed === 1 ? "" : "s"} of cards already; go somewhere new.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/* ------------------------------------------------------------ the parser */

/** Text that would vanish on the garment is put in an ink that reads on it. */
function readable(op: ChatOp, garment: string): ChatOp {
  if (op.op !== "add_text" && op.op !== "add_stamp") return op;
  const ink = inksFor(garment);
  const least = op.op === "add_text" ? WARN_CONTRAST : FAIL_CONTRAST;
  const color = op.color && contrastRatio(op.color, garment) >= least ? op.color : ink.main;
  return { ...op, color };
}

function cardArt(raw: unknown, spots: string[]): IdeaArt | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const idea = clip(row.idea, 240);
  if (!idea) return null;
  const parsed = parseOp({ ...row, op: "make_art" });
  if (!parsed || parsed.op !== "make_art") return null;
  const spot = parsed.spot && spots.includes(parsed.spot) ? parsed.spot : spots[0]!;
  return {
    op: "make_art",
    spot,
    idea,
    style: isArtStyle(row.style) ? row.style : "ink",
    ...(parsed.x !== undefined ? { x: parsed.x } : {}),
    ...(parsed.y !== undefined ? { y: parsed.y } : {}),
    ...(parsed.scale !== undefined ? { scale: parsed.scale } : {}),
  };
}

/** The spot with most of the look on it. */
function mainSpot(ops: ChatOp[], art: IdeaArt | null, spots: string[]): string {
  const count = new Map<string, number>();
  for (const op of ops)
    if ("spot" in op && op.spot) count.set(op.spot, (count.get(op.spot) ?? 0) + 1);
  if (art) count.set(art.spot, (count.get(art.spot) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? spots[0] ?? "front";
}

/**
 * One card from the model, checked: the piece must be one offered, the colour one it
 * comes in, the edits only words and the kit's stamps on its own spots, in ink that reads.
 */
export function parseCard(
  raw: unknown,
  pieces: readonly IdeaPiece[],
  index: number,
  kit: { id: string } | null = null,
): IdeaCard | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const piece =
    pieces.find((item) => item.id === clip(row.piece, 60)) ??
    (pieces.length === 1 ? pieces[0] : undefined);
  if (!piece) return null;
  const color = matchGarmentColor(clip(row.color, 40), piece.colors) ?? piece.colors[0]!;
  const spots = piece.spots.map((spot) => spot.placement);
  const offered = new Set<string>(stampsFor(kit).map((stamp) => stamp.id));
  const ops: ChatOp[] = [];
  for (const entry of Array.isArray(row.ops) ? row.ops : []) {
    const op = parseOp(entry);
    if (!op || (op.op !== "add_text" && op.op !== "add_stamp")) continue;
    if (op.op === "add_stamp" && !offered.has(op.stamp)) continue;
    const spot = op.spot && spots.includes(op.spot) ? op.spot : spots[0];
    ops.push(readable({ ...op, spot }, color.hex));
    if (ops.length >= MAX_CARD_OPS) break;
  }
  const art = cardArt(row.art, spots);
  if (ops.length === 0 && !art) return null;
  const title = clip(row.title, 40) || "Fresh look";
  return {
    id: `claude-${index}-${piece.id}`,
    title,
    pitch: clip(row.pitch, 140),
    piece: { id: piece.id, name: piece.name, shape: piece.shape },
    color,
    placement: mainSpot(ops, art, spots),
    ...spotArea(piece, mainSpot(ops, art, spots)),
    ops,
    art,
    by: "claude",
  };
}

/** The model's whole answer. Empty when there is nothing usable in it. */
export function parseIdeas(
  raw: string,
  pieces: readonly IdeaPiece[],
  kit: { id: string } | null = null,
): IdeaCard[] {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  let body: unknown;
  try {
    body = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = body && typeof body === "object" ? (body as { cards?: unknown }).cards : null;
  if (!Array.isArray(list)) return [];
  const cards: IdeaCard[] = [];
  for (const entry of list) {
    const card = parseCard(entry, pieces, cards.length, kit);
    if (card) cards.push(card);
    if (cards.length >= MAX_CARDS) break;
  }
  return cards;
}

/* ------------------------------------------------------- free house cards */

type Ink = ReturnType<typeof inksFor>;

type HouseLook = {
  title: (words: string) => string;
  pitch: string;
  words: string;
  ops: (spot: string, words: string, ink: Ink) => ChatOp[];
  /** The stamps the look is built on, and its words-only version for a kit without them. */
  stamps?: StampId[];
  plain?: HouseLook;
};

/** Splits a phrase into two lines for a stacked look. */
function twoLines(words: string): [string, string] {
  const parts = words.split(" ");
  if (parts.length < 2) return [words, ""];
  const half = Math.ceil(parts.length / 2);
  return [parts.slice(0, half).join(" "), parts.slice(half).join(" ")];
}

const HOUSE_LOOKS: HouseLook[] = [
  {
    title: (words) => `${words} crest`,
    pitch: "Your words arched in Old English over a star, like a crest.",
    words: "NO DAYS OFF",
    ops: (spot, words, ink) => [
      {
        op: "add_text",
        spot,
        text: words,
        font: "UnifrakturCook",
        color: ink.main,
        y: 0.3,
        scale: 1.4,
        arc: -40,
      },
      { op: "add_stamp", spot, stamp: "chicago-star", color: ink.pop, y: 0.58, scale: 0.4 },
    ],
    stamps: ["chicago-star"],
    plain: {
      title: (words) => `${words} crest`,
      pitch: "Your words arched in Old English with a short line under them, like a crest.",
      words: "NO DAYS OFF",
      ops: (spot, words, ink) => [
        {
          op: "add_text",
          spot,
          text: words,
          font: "UnifrakturCook",
          color: ink.main,
          y: 0.3,
          scale: 1.4,
          arc: -40,
        },
        {
          op: "add_text",
          spot,
          text: "SINCE DAY ONE",
          font: "UnifrakturCook",
          color: ink.pop,
          y: 0.56,
          scale: 0.55,
        },
      ],
    },
  },
  {
    title: () => "Sticker word",
    pitch: "One tall word with a sticker outline, tilted like a sign.",
    words: "UNBOTHERED",
    ops: (spot, words, ink) => [
      {
        op: "add_text",
        spot,
        text: words,
        font: "Anton",
        color: ink.pop,
        y: 0.4,
        scale: 1.6,
        rotation: -8,
        stroke: ink.edge,
      },
    ],
  },
  {
    title: () => "Tour shirt",
    pitch: "A skyline across the chest with spaced-out words under it.",
    words: "WORLD TOUR",
    ops: (spot, words, ink) => [
      { op: "add_stamp", spot, stamp: "chicago-skyline", color: ink.main, y: 0.34, scale: 1.7 },
      {
        op: "add_text",
        spot,
        text: words,
        font: "Bebas Neue",
        color: ink.main,
        y: 0.56,
        scale: 0.8,
        tracking: 0.4,
      },
    ],
    stamps: ["chicago-skyline"],
    plain: {
      title: () => "Tour shirt",
      pitch: "Your words stacked in spaced-out letters, like a tour shirt.",
      words: "WORLD TOUR",
      ops: (spot, words, ink) =>
        twoLines(words)
          .filter(Boolean)
          .map((line, row) => ({
            op: "add_text" as const,
            spot,
            text: line,
            font: "Bebas Neue",
            color: ink.main,
            y: 0.34 + row * 0.18,
            scale: 1.3,
            tracking: 0.4,
          })),
    },
  },
  {
    title: () => "Stacked block",
    pitch: "Two heavy lines stacked tight, loud from across the street.",
    words: "SELF MADE",
    ops: (spot, words, ink) => {
      const [top, bottom] = twoLines(words);
      return [
        {
          op: "add_text",
          spot,
          text: top,
          font: "Big Shoulders Display",
          color: ink.main,
          y: 0.3,
          scale: 1.7,
        },
        ...(bottom
          ? [
              {
                op: "add_text" as const,
                spot,
                text: bottom,
                font: "Big Shoulders Display",
                color: ink.pop,
                y: 0.5,
                scale: 1.7,
              },
            ]
          : []),
      ];
    },
  },
  {
    title: () => "Neon sign",
    pitch: "Glowing neon letters with a small line underneath.",
    words: "AFTER HOURS",
    ops: (spot, words, ink) => [
      { op: "add_text", spot, text: words, font: "Monoton", color: ink.pop, y: 0.36, scale: 1.1 },
      {
        op: "add_text",
        spot,
        text: "EST. 2026",
        font: "Outfit",
        color: ink.main,
        y: 0.52,
        scale: 0.45,
        tracking: 0.5,
      },
    ],
  },
  {
    title: () => "Marker scrawl",
    pitch: "Your words scrawled big in marker, like you wrote it yourself.",
    words: "STILL HERE",
    ops: (spot, words, ink) => [
      {
        op: "add_text",
        spot,
        text: words,
        font: "Permanent Marker",
        color: ink.pop,
        y: 0.4,
        scale: 1.4,
        rotation: -6,
      },
    ],
  },
];

/** The designer's idea as words to print: short enough for a line, else nothing. */
export function printWords(idea: string): string {
  const words = clip(idea, 60)
    .replace(/[^\p{L}\p{N}'&!?.\- ]/gu, "")
    .trim();
  if (!words) return "";
  const count = words.split(" ").length;
  return count <= 3 && words.length <= 18 ? words.toUpperCase() : "";
}

/** A colour for a piece: the n-th of its darkest, lightest and boldest, for variety. */
function pickColor(piece: IdeaPiece, turn: number): { name: string; hex: string } {
  const colors = piece.colors;
  const dark = [...colors].sort((a, b) => luminance(a.hex) - luminance(b.hex))[0]!;
  const light = [...colors].sort((a, b) => luminance(b.hex) - luminance(a.hex))[0]!;
  const bold =
    [...colors]
      .sort((a, b) => saturation(b.hex) - saturation(a.hex))
      .find((color) => color !== dark && color !== light) ?? dark;
  return [dark, light, bold][turn % 3]!;
}

function saturation(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const max = Math.max(r, g, b);
  return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
}

/**
 * A house look's words sized for the spot: on a narrow spot, such as a jogger leg, a
 * line set for a chest would be squeezed thin, so it comes down to a size that fits.
 */
function fitToSpot(op: ChatOp, spot: string, area: SpotArea | undefined): ChatOp {
  if (op.op !== "add_text" || !area) return op;
  const scale = op.scale ?? 1;
  const fit = textFit(
    {
      id: "fit",
      type: "text",
      text: op.text,
      font: op.font ?? "Anton",
      color: op.color ?? "#ffffff",
      x: 0.5,
      y: op.y ?? 0.5,
      scale,
      rotation: 0,
      ...(op.arc ? { arc: op.arc } : {}),
      ...(op.tracking ? { tracking: op.tracking } : {}),
      ...(op.outline ? { outline: op.outline } : {}),
    },
    { placement: spot, widthIn: area.widthIn, heightIn: area.heightIn, dpi: 150 },
  );
  const fits = 0.85;
  // Flat lines only, as before shrink-to-fit: spaced, outlined and curved lines keep their size.
  const flat = !op.arc && !op.tracking && !op.outline;
  return !flat || fit.shrink >= fits ? op : { ...op, scale: Math.max(0.15, Math.round(scale * (fit.shrink / fits) * 100) / 100) };
}

/** Words on a small stitched spot grow until they read, then shrink back if they run wide. */
function liftStitched(op: ChatOp, spot: string, area: SpotArea | undefined): ChatOp {
  if (op.op !== "add_text" || !area || !isStitched({ placement: spot })) return op;
  const scale = op.scale ?? 1;
  const letter = area.heightIn * 0.14 * scale * 0.8;
  if (letter >= 0.35) return fitToSpot(op, spot, area);
  const grown = Math.min(3, Math.round(((scale * 0.35) / Math.max(0.01, letter)) * 100) / 100);
  return fitToSpot({ ...op, scale: grown }, spot, area);
}

/** Pieces for free cards: the picked one, else house pieces first and then any others. */
function housePieces(pieces: readonly IdeaPiece[], pieceId: string): IdeaPiece[] {
  const usable = designable(pieces);
  const picked = usable.find((piece) => piece.id === pieceId);
  if (picked) return [picked];
  const house = usable.filter((piece) => piece.house);
  return house.length > 0 ? house : usable.slice(0, 6);
}

/** Where a house look lands: the piece's first spot, unless a zip runs down it; then the first clear one. */
function lookSpot(piece: IdeaPiece): string {
  const clear = piece.spots.find((item) => {
    const printArea =
      item.widthIn && item.heightIn
        ? { widthIn: item.widthIn, heightIn: item.heightIn }
        : undefined;
    return !areaSeams({ shape: piece.shape, placement: item.placement, printArea }).some(
      (seam) => seam.kind === "over",
    );
  });
  return (clear ?? piece.spots[0]!).placement;
}

/**
 * Cards the studio offers with no model behind it, so a signed-out visitor, or anyone
 * when the AI is down, still gets finished looks. Words the designer typed go on them;
 * a longer idea becomes the card's picture to draw. Looks built on stamps come words-only
 * unless the designer's kit offers those stamps.
 */
export function houseIdeas(
  pieces: readonly IdeaPiece[],
  idea = "",
  seed = 0,
  pieceId = "",
  kit: { id: string } | null = null,
): IdeaCard[] {
  const offered = new Set<string>(stampsFor(kit).map((stamp) => stamp.id));
  const shelf = housePieces(pieces, pieceId);
  if (shelf.length === 0) return [];
  const own = printWords(idea);
  const picture = !own && clip(idea, 240) ? clip(idea, 240) : "";
  const cards: IdeaCard[] = [];
  for (let index = 0; index < MAX_CARDS; index += 1) {
    const turn = seed * MAX_CARDS + index;
    const house = HOUSE_LOOKS[turn % HOUSE_LOOKS.length]!;
    const look =
      house.plain && !(house.stamps ?? []).every((id) => offered.has(id)) ? house.plain : house;
    const piece = shelf[turn % shelf.length]!;
    const color = pickColor(piece, Math.floor(turn / shelf.length) + index);
    const spot = lookSpot(piece);
    const { area } = spotArea(piece, spot);
    const words = own || look.words;
    // With a picture to draw, the words move down to make room for it.
    const ops = look
      .ops(spot, words, inksFor(color.hex))
      .map((op) =>
        picture && op.op === "add_text"
          ? { ...op, y: Math.min(0.85, (op.y ?? 0.4) + 0.35), scale: (op.scale ?? 1) * 0.7 }
          : op,
      )
      .filter((op) => !(picture && op.op === "add_stamp"))
      .map((op) => liftStitched(fitToSpot(op, spot, area), spot, area));
    cards.push({
      id: `house-${turn}-${piece.id}`,
      title: clip(look.title(words), 40),
      pitch: picture ? `${look.pitch} Your picture goes above it.` : look.pitch,
      piece: { id: piece.id, name: piece.name, shape: piece.shape },
      color,
      placement: spot,
      ...(area ? { area } : {}),
      ops,
      art: picture
        ? { op: "make_art", spot, idea: picture, style: "ink", y: 0.36, scale: 1.1 }
        : null,
      by: "house",
    });
  }
  return cards;
}

/* ------------------------------------------------------------- logo cards */

export type LogoCard = {
  id: string;
  piece: { id: string; name: string; shape: string };
  color: { name: string; hex: string };
  placement: string;
  area?: SpotArea;
};

/**
 * Where an uploaded logo could go: one card per piece, each on the garment colour every
 * ink of the logo stands out on best (so black words in a red logo don't vanish on a
 * black hoodie). `inks` are the logo's colours, `clear` whether it has a see-through
 * backdrop: a logo on a solid backdrop keeps to the lightest colour, where a white box
 * shows least.
 */
export function logoCards(
  pieces: readonly IdeaPiece[],
  inks: string | readonly string[],
  clear: boolean,
  pieceId = "",
): LogoCard[] {
  const shelf = housePieces(pieces, pieceId);
  const list = (typeof inks === "string" ? [inks] : [...inks]).filter((ink) =>
    /^#[0-9a-f]{6}$/i.test(ink),
  );
  const colours = list.length > 0 ? list : ["#111111"];
  const worst = (hex: string) => Math.min(...colours.map((ink) => contrastRatio(ink, hex)));
  return shelf.slice(0, MAX_CARDS).map((piece) => {
    const ranked = [...piece.colors].sort((a, b) => worst(b.hex) - worst(a.hex));
    const light = [...piece.colors].sort((a, b) => luminance(b.hex) - luminance(a.hex))[0]!;
    const color = clear ? ranked[0]! : light;
    return {
      id: `logo-${piece.id}`,
      piece: { id: piece.id, name: piece.name, shape: piece.shape },
      color,
      placement: piece.spots[0]!.placement,
      ...spotArea(piece, piece.spots[0]!.placement),
    };
  });
}

/* ------------------------------------------------------------- landing */

/** What the start screen hands the editor: a picked look, or a logo on a picked piece. */
export type StudioStart =
  { kind: "idea"; card: IdeaCard } | { kind: "logo"; card: LogoCard; src: string };

/**
 * The edits that put a picked card on a fresh piece, as one undo step: the starter words
 * come off, the card's spot comes on screen, the garment takes the card's colour, and the
 * card's words and stamps go on. A logo is added after these, as a picture.
 */
export function landingOps(start: StudioStart): ChatOp[] {
  const { card } = start;
  const ops: ChatOp[] = [
    { op: "clear" },
    { op: "show_spot", spot: card.placement },
    { op: "clear", spot: card.placement },
    { op: "set_color", color: card.color.name },
  ];
  return start.kind === "idea" ? [...ops, ...start.card.ops] : ops;
}

/** The piece's name once landed: the look's own title, or the logo and the kind of piece. */
export function landedTitle(start: StudioStart): string {
  if (start.kind === "idea") return start.card.title || "New piece";
  const kind = start.card.piece.name.split(/\s+/).filter(Boolean).at(-1) ?? "piece";
  return clip(`Logo ${kind.toLowerCase()}`, 40);
}
