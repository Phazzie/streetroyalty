/**
 * The brand sheet's working copy of a kit: the fields the editor changes, what a colour is
 * called, and the kit a preview draws. Pure, and only types from kit.ts, so the
 * browser never loads zod for it.
 */
import { createContext } from "react";
import type { BrandChoices } from "@/lib/brand/brand-choices";
import { DEFAULT_FRONT, isStoreFront, type StoreFrontId } from "@/lib/brand/fronts";
import type { BrandKit } from "@/lib/brand/kit";
import { DEFAULT_LOOK, type Font } from "@/lib/stores/look";

/** True inside the parts of a kit that ships with the site or that newer code saved. */
export const Locked = createContext(false);

export type Colour = { name: string; hex: string };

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
