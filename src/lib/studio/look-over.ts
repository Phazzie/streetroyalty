/**
 * Claude's look over a finished piece, and its store listing. Claude sees a picture of
 * each printed spot on the garment, the facts the studio measured, and what the free
 * checks already said; it answers with what an eye catches that rules can't, each with
 * at most one fix in the chat's edit list, plus the piece's name, a short description
 * and tags. Pure: the prompt, the parser, and a plain listing that needs no AI.
 */
import { parseOp, type ChatOp } from "./chat.ts";
import type { DesignIssue } from "./design-check.ts";

export type Listing = { name: string; description: string; tags: string[] };

/** What the studio tells Claude about one layer. */
export type LayerFact = {
  id: string;
  kind: "words" | "picture";
  text?: string;
  color?: string;
  font?: string;
  /** Where its middle is, as shares of the area: 0 left or top, 1 right or bottom. */
  x: number;
  y: number;
  widthIn: number;
  heightIn: number;
  /** For a picture: dots per inch at its printed size. */
  dpi?: number;
};

export type SpotFact = {
  placement: string;
  title: string;
  widthIn: number;
  heightIn: number;
  layers: LayerFact[];
};

export type LookFacts = {
  piece: string;
  color: string;
  title: string;
  spots: SpotFact[];
  /** What the free checks already said, so Claude doesn't repeat it. */
  found: string[];
};

export const MAX_EYE_ISSUES = 4;
export const MAX_TAGS = 8;
export const NAME_MAX = 60;
export const DESCRIPTION_MAX = 280;

/**
 * The edits a fix may make: only ones Undo puts back in one step. Nothing that costs
 * money, and nothing that changes the garment (its colour isn't part of Undo yet).
 */
const FIX_OPS = new Set<ChatOp["op"]>(["edit", "nudge", "remove", "stack", "add_text"]);

const clip = (value: unknown, max: number) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

export function lookOverSystemPrompt(): string {
  return [
    "You are the print-shop friend who checks a streetwear piece before it goes on sale.",
    "You see one picture for each printed spot: the garment drawn in its real colour with the art where it will print. The facts give each layer's id, its words or that it is a picture, where it sits, its printed size in inches, and a picture's dots per inch.",
    "Free checks have already looked for: words that vanish on the garment, words too small, blurry pictures, art over seams or zips, art past the edge, and art off centre. Do not repeat those. Look for what an eye catches: a picture that disappears on the garment colour, a white box behind a logo, art sitting too low or crowding the collar, things that clash or fight each other, spelling mistakes in the words, a famous brand's logo or name, anything that would embarrass the maker.",
    `Name at most ${MAX_EYE_ISSUES} real problems, worst first. If it looks good, name none. Be kind and plain, like a friend who knows printing. No jargon such as DPI, kerning, or vector.`,
    'A fix is optional and is a list of edits on layers by id: {"op":"edit","layer":"id","x":0-1,"y":0-1,"scale":0.15-3,"rotation":-180-180,"color":"#rrggbb","text":"..."}, {"op":"nudge","layer":"id","dx":-1-1,"dy":-1-1,"grow":0.2-5}, {"op":"remove","layer":"id"}, {"op":"stack","layer":"id","to":"front"|"back"}. Never change the garment colour in a fix; say it in words instead. Only give a fix you are sure improves it.',
    "Then write the store listing: a name of at most 40 characters in the maker's voice (keep their name if it already works), a description of one or two sentences under 220 characters that says what is on it and how it feels, never inventing materials or promises, and 3 to 8 lowercase tags a shopper would search, such as the piece type, colour, mood and words on it.",
    'Answer with JSON only: {"verdict":"one short line on how it looks","issues":[{"layer":"id or empty","title":"at most 6 words","say":"one sentence, at most 25 words","fix":{"label":"2 to 5 words, such as Move it up","ops":[...]}}],"listing":{"name":"...","description":"...","tags":["..."]}}',
  ].join("\n\n");
}

export function lookOverPrompt(facts: LookFacts): string {
  return JSON.stringify({
    piece: facts.piece,
    garment_colour: facts.color,
    maker_name_for_it: facts.title,
    spots: facts.spots,
    already_found: facts.found,
  });
}

/** Trims a listing to what the shop stores. Null when there is no name. */
export function cleanListing(input: unknown): Listing | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const name = clip(row.name, NAME_MAX);
  if (name.length < 2) return null;
  const description = clip(row.description, DESCRIPTION_MAX);
  return { name, description, tags: cleanTags(row.tags) };
}

/** Lowercase tags, each a word or two, no repeats. */
export function cleanTags(input: unknown): string[] {
  const list = Array.isArray(input) ? input : typeof input === "string" ? input.split(",") : [];
  const tags: string[] = [];
  for (const entry of list) {
    const tag = clip(entry, 24)
      .toLowerCase()
      .replace(/^#/, "")
      .replace(/[^\p{L}\p{N}' -]/gu, "")
      .trim();
    if (tag && !tags.includes(tag)) tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

export type LookOver = { verdict: string; issues: DesignIssue[]; listing: Listing | null };

/**
 * Reads Claude's answer. Issues must name a layer the piece has (or none); fixes keep
 * only the allowed edits, on known layers. Null when there is no usable JSON.
 */
export function parseLookOver(raw: string, known: { layers: Map<string, string>; firstSpot: string }): LookOver | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let body: unknown;
  try {
    body = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!body || typeof body !== "object") return null;
  const record = body as { verdict?: unknown; issues?: unknown; listing?: unknown };
  const issues: DesignIssue[] = [];
  for (const entry of Array.isArray(record.issues) ? record.issues : []) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const title = clip(row.title, 48);
    const say = clip(row.say, 240);
    if (!title || !say) continue;
    const layer = clip(row.layer, 40);
    const spot = layer ? known.layers.get(layer) : known.firstSpot;
    if (layer && !spot) continue;
    const fix = parseFix(row.fix, known.layers);
    issues.push({
      id: `eye:${issues.length}:${layer}`,
      kind: "eye",
      level: "warn",
      spot: spot ?? known.firstSpot,
      ...(layer ? { layer } : {}),
      title,
      say,
      ...(fix ? { fix } : {}),
      by: "claude",
    });
    if (issues.length >= MAX_EYE_ISSUES) break;
  }
  const verdict = clip(record.verdict, 160);
  const listing = cleanListing(record.listing);
  if (!verdict && issues.length === 0 && !listing) return null;
  return { verdict, issues, listing };
}

function parseFix(input: unknown, layers: Map<string, string>): DesignIssue["fix"] {
  if (!input || typeof input !== "object") return undefined;
  const row = input as Record<string, unknown>;
  const label = clip(row.label, 32);
  const ops: ChatOp[] = [];
  for (const entry of Array.isArray(row.ops) ? row.ops.slice(0, 8) : []) {
    const op = parseOp(entry);
    if (!op || !FIX_OPS.has(op.op)) continue;
    if ("layer" in op && !layers.has(op.layer)) continue;
    ops.push(op);
  }
  return label && ops.length > 0 ? { label, ops } : undefined;
}

/* ------------------------------------------------------- the free listing */

const TYPE_WORDS: [RegExp, string][] = [
  [/hood/i, "hoodie"],
  [/crew|sweat(?!pant)/i, "sweatshirt"],
  [/long ?sleeve/i, "long sleeve"],
  [/jogger|sweatpant|pants/i, "joggers"],
  [/tote|bag/i, "tote"],
  [/hat|cap|beanie/i, "hat"],
  [/tank/i, "tank"],
  [/tee|t-shirt|shirt/i, "tee"],
];

/** What kind of piece it is, in a shopper's word. */
export function pieceWord(piece: string): string {
  return TYPE_WORDS.find(([pattern]) => pattern.test(piece))?.[1] ?? "piece";
}

/** A plain listing from what is on the piece, for when there's no AI or no ask left. */
export function localListing(input: { title: string; piece: string; color: string; words: string[]; spots: string[] }): Listing {
  const kind = pieceWord(input.piece);
  const words = input.words.map((word) => clip(word, 40)).filter(Boolean);
  const color = clip(input.color, 30).toLowerCase();
  const where = input.spots.length > 1 ? `on the ${input.spots.slice(0, -1).join(", ").toLowerCase()} and ${input.spots.at(-1)!.toLowerCase()}` : `on the ${(input.spots[0] ?? "front").toLowerCase()}`;
  const what = words.length > 0 ? `"${words.slice(0, 2).join(" / ")}"` : "An original design";
  const name = clip(input.title, NAME_MAX) || clip(words[0] ? `${words[0]} ${kind}` : `Original ${kind}`, NAME_MAX);
  const description = clip(`${what} printed ${where} of a ${color ? `${color} ` : ""}${kind}. Made to order, just for you.`, DESCRIPTION_MAX);
  const tags = cleanTags([
    kind,
    color,
    ...words.flatMap((word) => word.toLowerCase().split(/\s+/)).filter((word) => word.length > 2),
    "streetwear",
  ]);
  return { name, description, tags };
}
