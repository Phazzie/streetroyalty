/**
 * What a store shows the world: the public part of its brand kit, for its store front.
 * Pure, and only a type from kit.ts, so the browser never loads zod for it. A brand's
 * garment list, hidden spots, banned words and house settings stay out: they are its own
 * business, not the page's.
 */
import type { BrandKit } from "../brand/kit.ts";
import { DEFAULT_FRONT, isStoreFront, type StoreFrontId } from "../brand/fronts.ts";
import { contrastRatio } from "../contrast.ts";
import { FONTS, type Font } from "../stores/look.ts";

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

export function storeFace(kit: BrandKit): StoreFace {
  const { ground, ink, accent } = kit.palette;
  return {
    front: isStoreFront(kit.front) ? kit.front : DEFAULT_FRONT,
    mark: kit.marks.primary ?? null,
    ground,
    ink,
    accent,
    accentText: kit.palette.accentText ?? accent,
    onAccent: contrastRatio(ink, accent) >= contrastRatio(ground, accent) ? ink : ground,
    extras: kit.palette.extra.map(({ name, hex }) => ({ name, hex })),
    display: kit.type.display,
    body: kit.type.body,
    tagline: kit.voice.tagline,
  };
}

/** A poster headline in two parts: every word but the last, then the last. */
export function splitName(name: string): [string, string] {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return [words.join(""), ""];
  return [words.slice(0, -1).join(" "), words[words.length - 1]];
}

/** The words on a store's tape: its name, its extra colours, made to order. Each once. */
export function tapeWords(name: string, extras: readonly { name: string }[]): string[] {
  return [...new Set([name, ...extras.map((extra) => extra.name), "Made to order"])];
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
  };
}
