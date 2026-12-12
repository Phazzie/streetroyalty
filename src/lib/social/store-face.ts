/**
 * What a store shows the world: the public part of its brand kit, for its store front.
 * Pure, and only a type from kit.ts, so the browser never loads zod for it. A brand's
 * garment list, hidden spots, banned words and house settings stay out: they are its own
 * business, not the page's.
 */
import type { BrandKit } from "../brand/kit.ts";
import { DEFAULT_FRONT, isStoreFront, type StoreFrontId } from "../brand/fronts.ts";
import { contrastRatio } from "../contrast.ts";
import { FONTS, GROUNDS, type Font, type StoreLook } from "../stores/look.ts";

export type StoreFace = {
  front: StoreFrontId;
  mark: string | null;
  ground: string;
  ink: string;
  accent: string;
  /** The accent as a line of type. */
  accentText: string;
  /** Type on an accent band: the ground or the ink, whichever reads better on it. */
  onAccent: string;
  extras: { name: string; hex: string }[];
  display: Font;
  body: Font;
  tagline: string;
};

/** Whichever of ground and ink reads better on the accent. */
function onAccentFor(ground: string, ink: string, accent: string): string {
  return contrastRatio(ink, accent) >= contrastRatio(ground, accent) ? ink : ground;
}

export function storeFace(kit: BrandKit): StoreFace {
  const { ground, ink, accent } = kit.palette;
  return {
    front: isStoreFront(kit.front) ? kit.front : DEFAULT_FRONT,
    mark: kit.marks.primary ?? null,
    ground,
    ink,
    accent,
    accentText: kit.palette.accentText ?? accent,
    onAccent: onAccentFor(ground, ink, accent),
    extras: kit.palette.extra.map(({ name, hex }) => ({ name, hex })),
    display: kit.type.display,
    body: kit.type.body,
    tagline: kit.voice.tagline,
  };
}

/**
 * A face with a store look's picks put in, for a preview of a look not saved yet: ground,
 * ink, accent, mark and headline face. A body face that matched the headline follows it, and
 * a text red that was just the accent follows the accent, the way the saved kit does.
 */
export function faceWithLook(face: StoreFace, look: StoreLook): StoreFace {
  const ground = GROUNDS[look.ground];
  return {
    ...face,
    ground: ground.hex,
    ink: ground.ink,
    accent: look.accent,
    accentText: face.accentText === face.accent ? look.accent : face.accentText,
    onAccent: onAccentFor(ground.hex, ground.ink, look.accent),
    mark: look.logo,
    display: look.font,
    body: face.body === face.display ? look.font : face.body,
  };
}

/** A poster headline in two parts: every word but the last, then the last. */
export function splitName(name: string): [string, string] {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return [words.join(""), ""];
  return [words.slice(0, -1).join(" "), words[words.length - 1]];
}

/**
 * The words on a store's tape: its name and made to order, each once. Its colour names
 * stay off until the kit has a field for tape words of its own.
 */
export function tapeWords(name: string): string[] {
  return [...new Set([name, "Made to order"])];
}

/** Each face at the weight it is drawn in: the narrow at 700, the typewriter in bold. */
const WEIGHT: Record<Font, string> = { loud: "900", serif: "400", narrow: "700", mono: "700" };

/**
 * About how wide a letter is in each face, in em: capitals (the shouted half) and mixed
 * case (the hushed half). Measured in Chromium on wide words (M, W, m) and rounded up, so
 * the first guess rarely needs the page's fit pass (fitName in poster.tsx).
 */
export const LETTER_EM: Record<Font, { upper: number; mixed: number }> = {
  loud: { upper: 0.7, mixed: 0.66 },
  serif: { upper: 0.66, mixed: 0.6 },
  narrow: { upper: 0.7, mixed: 0.62 },
  mono: { upper: 0.64, mixed: 0.64 },
};

/** The guess sizes for words up to this long; the page's fit pass shrinks a longer one. */
const NAME_WORD_MAX = 12;

function fit(words: string, em: number, capCqi: number, maxRem: number): string {
  if (!words) return "";
  const longest = Math.max(...words.split(/\s+/).map((word) => [...word].length));
  const letters = Math.min(Math.max(longest, 3), NAME_WORD_MAX);
  const cqi = Math.min(capCqi, 94 / (letters * em));
  return `min(${maxRem}rem, ${cqi.toFixed(2)}cqi)`;
}

/**
 * Font sizes for a store's name on the poster, from the longest word in each half and the
 * face it is set in. In cqi, so the name fits the column it stands in (the hero sets it as
 * an inline-size container), on a phone or in the editor's small preview alike.
 */
export function nameFit(
  [first, last]: [string, string],
  display: Font,
  body: Font,
): { first: string; last: string } {
  return {
    first: fit(first, LETTER_EM[display].upper, 34, 13),
    last: fit(last, LETTER_EM[body].mixed, 30, 11),
  };
}

/** The CSS variables the poster front draws with (fronts/poster.css). */
export function posterVars(face: StoreFace): Record<string, string> {
  return {
    "--pf-ground": face.ground,
    "--pf-ink": face.ink,
    "--pf-accent": face.accent,
    "--pf-accent-text": face.accentText,
    "--pf-on-accent": face.onAccent,
    "--pf-display": FONTS[face.display].stack,
    "--pf-body": FONTS[face.body].stack,
    "--pf-display-weight": WEIGHT[face.display],
    "--pf-body-weight": WEIGHT[face.body],
    // The last word leans only in the serif; in any other face it stands upright.
    "--pf-hush-style": face.body === "serif" ? "italic" : "normal",
  };
}
