/**
 * The brand sheet's working copy of a kit: the fields the editor changes, how each list is
 * named and sorted, and the kit a preview draws. Pure, and only types from kit.ts, so the
 * browser never loads zod for it.
 */
import { createContext } from "react";
import type { BrandChoices } from "@/lib/brand/brand-choices";
import { DEFAULT_FRONT, isStoreFront, type StoreFrontId } from "@/lib/brand/fronts";
import type { BrandKit } from "@/lib/brand/kit";
import { contrastRatio } from "@/lib/contrast";
import { HOUSE_BLANKS } from "@/lib/pod/house-blanks";
import { DEFAULT_LOOK, GROUNDS, type Font } from "@/lib/stores/look";

/** True inside the parts of a kit that ships with the site or that newer code saved. */
export const Locked = createContext(false);

export type Colour = { name: string; hex: string };
export type Garment = BrandChoices["garments"][number];
export type Spot = BrandChoices["spots"][number];

/** Exactly what saveMyKit takes beside the look. */
export type KitDraft = {
  extra: Colour[];
  garmentColors: string[];
  typeBody: Font;
  tagline: string;
  avoidWords: string[];
  markSpots: string[];
  front: StoreFrontId;
};

export const EXTRA_MAX = 5;
export const GARMENTS_MAX = 40;
export const WORDS_MAX = 20;
export const WORD_MAX = 40;
export const SPOTS_MAX = 10;
export const TAGLINE_MAX = 120;

/** The site's own red: every store's accent until its designer picks. */
export const HOUSE_RED = DEFAULT_LOOK.accent;

/** Every list starts from the kit, so picks the choices can't show right now are kept. */
export function draftFromKit(kit: BrandKit): KitDraft {
  return {
    extra: kit.palette.extra.map(({ name, hex }) => ({ name, hex })),
    garmentColors: [...kit.garmentColors],
    typeBody: kit.type.body,
    tagline: kit.voice.tagline,
    avoidWords: [...kit.voice.avoidWords],
    markSpots: [...kit.rules.markSpots],
    front: isStoreFront(kit.front) ? kit.front : DEFAULT_FRONT,
  };
}

/** The saved kit with the unsaved picks put in, for the preview. */
export function kitWithDraft(kit: BrandKit, draft: KitDraft): BrandKit {
  return {
    ...kit,
    palette: { ...kit.palette, extra: draft.extra },
    type: { ...kit.type, body: draft.typeBody },
    voice: { tagline: draft.tagline, avoidWords: draft.avoidWords },
    garmentColors: draft.garmentColors,
    rules: { markSpots: draft.markSpots },
    front: draft.front,
  };
}

/** A colour's name from the inks, then the blanks, then the kit's own extras. */
export function colourName(hex: string, choices: BrandChoices, extra: readonly Colour[] = []) {
  const key = hex.toLowerCase();
  return [...choices.inks, ...choices.garments, ...extra].find((c) => c.hex.toLowerCase() === key)
    ?.name;
}

/** What an accent is called on the sheet; one that isn't a real colour says so. */
export function accentName(hex: string, choices: BrandChoices): string {
  const name = colourName(hex, choices);
  if (name) return name;
  return hex.toLowerCase() === HOUSE_RED ? "House red (current)" : "Current (not an ink)";
}

/** The blank colours picked, in the kit's order, named from the choices. */
export function pickedGarments(codes: readonly string[], choices: BrandChoices): Garment[] {
  return codes.flatMap((code) => choices.garments.find((g) => g.code === code) ?? []);
}

/** Darkest first. */
export function darkToLight<T extends { hex: string }>(list: readonly T[]): T[] {
  const night = GROUNDS.night.hex;
  return [...list].sort((a, b) => contrastRatio(a.hex, night) - contrastRatio(b.hex, night));
}

/**
 * The blank colours grouped by the house piece that first comes in each, dark to light.
 * Colours only the live catalog knows go last, under "More colours".
 */
export function blanksByPiece(
  garments: readonly Garment[],
): { piece: string; colours: Garment[] }[] {
  const left = new Map(garments.map((g) => [g.code, g]));
  const groups = HOUSE_BLANKS.map((blank) => {
    const colours = blank.colors.flatMap(({ code }) => {
      const found = left.get(code);
      left.delete(code);
      return found ?? [];
    });
    return { piece: blank.name, colours: darkToLight(colours) };
  });
  groups.push({ piece: "More colours", colours: darkToLight([...left.values()]) });
  return groups.filter((group) => group.colours.length > 0);
}

/** The spots a mark shouts from (front and back of anything); the rest are quiet. */
export function isOutLoud(placement: string): boolean {
  return /^(?:embroidery_)?(?:front|back)$/.test(placement);
}

/** One word for the words-we-never-say list: one line, trimmed, at most WORD_MAX long. */
export function cleanWord(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, WORD_MAX);
}

/**
 * The draft with a word typed but not added yet put on the list, so Save keeps it. One
 * already listed, or past the cap, changes nothing.
 */
export function withTypedWord(draft: KitDraft, typed: string): KitDraft {
  const word = cleanWord(typed);
  if (!word || draft.avoidWords.length >= WORDS_MAX) return draft;
  if (draft.avoidWords.some((w) => w.toLowerCase() === word.toLowerCase())) return draft;
  return { ...draft, avoidWords: [...draft.avoidWords, word] };
}

/** Adds or removes one entry, refusing past a cap. Null means the cap refused it. */
export function toggle<T>(list: readonly T[], entry: T, max: number, same = Object.is): T[] | null {
  if (list.some((item) => same(item, entry))) return list.filter((item) => !same(item, entry));
  return list.length >= max ? null : [...list, entry];
}
