/**
 * The Wheatpaste front's sums: the paper a store's bills are printed on, which colours read
 * on it, and how each bill hangs. Pure, so the server and the browser draw the same wall.
 */
import { contrastRatio } from "@/lib/contrast";
import type { StoreFace } from "@/lib/social/store-face";

/** How much of the paper is the store's ink; the rest is its ground, so it stands off the wall. */
const PAPER_INK = 0.92;
/** The least an accent needs against the paper to print on it (big type, strips). */
export const PAPER_MIN_CONTRAST = 3;

function channels(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  return [0, 2, 4].map((at) => Number.parseInt(raw.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ];
}

/** `a` mixed with `b`, `share` of it `a`, as a six-digit hex. */
export function mixHex(a: string, b: string, share: number): string {
  const [left, right] = [channels(a), channels(b)];
  return `#${left
    .map((value, index) => Math.round(value * share + right[index] * (1 - share)))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** The paper a store's bills are printed on: mostly its ink, a little of its wall. */
export function paperFor(face: StoreFace): string {
  return mixHex(face.ink, face.ground, PAPER_INK);
}

/** Small type on paper (what a piece is) reads at this against it. */
export const PAPER_TEXT_CONTRAST = 4.5;

/**
 * The quiet line on paper: the wall's colour softened toward the paper, as far as it can go
 * and still read at 4.5:1. Pure ground when nothing softer reads.
 */
export function paperMuted(ground: string, paper: string): string {
  for (let share = 0.7; share < 1; share += 0.05) {
    const muted = mixHex(ground, paper, share);
    if (contrastRatio(muted, paper) >= PAPER_TEXT_CONTRAST) return muted;
  }
  return ground;
}

/**
 * The colours that go on paper. The price takes the accent (its text red first) only where
 * it reads at 3:1 on the paper, else the ground. The tagline strip and the tape are the
 * accent on the same terms, else the ground, and type on an accent strip is onAccent.
 */
export function paperColours(face: StoreFace) {
  const paper = paperFor(face);
  const reads = (hex: string) => contrastRatio(hex, paper) >= PAPER_MIN_CONTRAST;
  const price = [face.accentText, face.accent].find(reads) ?? face.ground;
  const accentStrip = reads(face.accent);
  return {
    paper,
    price,
    strip: accentStrip ? face.accent : face.ground,
    onStrip: accentStrip ? face.onAccent : face.ink,
    muted: paperMuted(face.ground, paper),
  };
}

/** The CSS variables the Wheatpaste front draws with, on top of the poster's (posterVars). */
export function wheatpasteVars(face: StoreFace): Record<string, string> {
  const { paper, price, strip, onStrip, muted } = paperColours(face);
  return {
    "--wp-paper": paper,
    "--wp-muted": muted,
    "--wp-price": price,
    "--wp-strip": strip,
    "--wp-on-strip": onStrip,
  };
}

/** A small, steady hash (FNV-1a), so a piece hangs the same on every render. */
export function hashId(id: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index++) {
    hash ^= id.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The torn-edge shapes (.wp-edge-0 to -3 in wheatpaste.css). */
export const EDGES = 4;

/** The pairs of corners a bill is taped at. */
export const TAPE_CORNERS = [
  ["tl", "tr"],
  ["tl", "br"],
  ["tr", "bl"],
  ["bl", "br"],
] as const;

export type Corner = (typeof TAPE_CORNERS)[number][number];

/** How a bill hangs: its turn in degrees (-2 to 2), its torn edge, its taped corners. */
export function billFor(id: string): {
  turn: number;
  edge: number;
  tape: readonly [Corner, Corner];
  /** An older sheet showing under it. */
  under: boolean;
} {
  const hash = hashId(id);
  // Steps of a fifth of a degree from -2 to 2, never quite square.
  const step = hash % 21;
  const turn = step === 10 ? 0.6 : (step - 10) / 5;
  return {
    turn,
    edge: (hash >>> 8) % EDGES,
    tape: TAPE_CORNERS[(hash >>> 12) % TAPE_CORNERS.length],
    under: ((hash >>> 16) & 3) === 0,
  };
}

/** Past this many words a name's short words share strips, and the strips get smaller. */
export const NAME_STRIPS_MAX = 4;

/**
 * A store's name as the strips it is pasted up in: a word to a strip, or for a long name the
 * words packed onto strips of about a dozen letters, so the header stays about a screen tall.
 */
export function nameStrips(name: string): string[] {
  const words = name.trim().split(/\s+/);
  if (words.length <= NAME_STRIPS_MAX) return words;
  const room = Math.max(12, ...words.map((word) => [...word].length));
  const strips: string[] = [];
  for (const word of words) {
    const last = strips.at(-1);
    if (last !== undefined && [...last].length + 1 + [...word].length <= room) {
      strips[strips.length - 1] = `${last} ${word}`;
    } else strips.push(word);
  }
  return strips;
}

/** How much smaller the strips are set when there are more of them than NAME_STRIPS_MAX. */
export function stripScale(count: number): number {
  return count <= NAME_STRIPS_MAX ? 1 : Math.max(0.6, NAME_STRIPS_MAX / count);
}

/** Each word of a store's name on its own strip, turned a little the other way from the last. */
export function stripTurns(count: number): number[] {
  return Array.from({ length: count }, (_, index) => (index % 2 === 0 ? -1.6 : 1.3) + index * 0.1);
}

/** A steady stream of numbers from 0 to 1 from a seed, so a torn edge is the same everywhere. */
function stream(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x6d2b79f5;
    state ^= state >>> 13;
    return ((state >>> 0) % 1000) / 1000;
  };
}

const pc = (value: number) => `${Number(value.toFixed(1))}%`;

type Tear = { top?: number; bottom?: number; sides?: number; teeth?: number; ends?: number };

/**
 * A torn sheet as a clip-path polygon: `top`, `bottom` and `sides` are how deep (in %) each
 * edge is torn, with `teeth` points along the top and bottom and `ends` down each side.
 */
export function tornShape(seed: number, tear: Tear): string {
  const { top = 0, bottom = 0, sides = 0, teeth = 14, ends = 4 } = tear;
  const next = stream(seed);
  const points: string[] = [];
  const edge = (count: number, at: (t: number, bite: number) => [number, number]) => {
    for (let step = 0; step <= count; step++) {
      const [x, y] = at(step / count, next());
      points.push(`${pc(x)} ${pc(y)}`);
    }
  };
  edge(teeth, (t, bite) => [t * 100, bite * top]);
  edge(ends, (t, bite) => [100 - bite * sides, t * 100]);
  edge(teeth, (t, bite) => [100 - t * 100, 100 - bite * bottom]);
  edge(ends, (t, bite) => [bite * sides, 100 - t * 100]);
  return `polygon(${points.join(", ")})`;
}

/**
 * The wall's torn shapes, as CSS variables on the front's root: four edges for the bills, two
 * ragged ends for the name's strips, and the scrap, the tape and the heading strip.
 */
export const WALL_SHAPES: Record<string, string> = {
  "--wp-edge-0": tornShape(11, { top: 2.6, bottom: 3, sides: 0.6, teeth: 16 }),
  "--wp-edge-1": tornShape(23, { top: 1.6, bottom: 4.6, sides: 0.5 }),
  "--wp-edge-2": tornShape(37, { top: 4.6, bottom: 1.8, sides: 1.2 }),
  "--wp-edge-3": tornShape(41, { top: 0.6, bottom: 5, sides: 0.4, teeth: 20 }),
  "--wp-rag-0": tornShape(53, { top: 4, bottom: 4, sides: 1.8, teeth: 3, ends: 6 }),
  "--wp-rag-1": tornShape(67, { top: 4, bottom: 4, sides: 1.8, teeth: 3, ends: 6 }),
  "--wp-scrap": tornShape(71, { top: 7, bottom: 9, sides: 4, teeth: 6 }),
  "--wp-tape-shape": tornShape(83, { top: 8, bottom: 8, sides: 4, teeth: 2, ends: 4 }),
  "--wp-heading-shape": tornShape(97, { top: 3, bottom: 3, sides: 1.2, teeth: 4, ends: 3 }),
};
