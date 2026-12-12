/**
 * Every typeface the studio sets, on four shelves. Archivo Black and Outfit come with the
 * site's own type (src/styles.css); the rest are served from this site through
 * src/components/studio/studio-fonts.css. All are on npm as @fontsource packages, and
 * every licence lets us print the letters on clothes we sell (we never sell the files).
 *
 * `width` is how wide a line sets against Archivo Black, measured in Chromium over a few
 * sample lines: the first 14 on 2026-11-26, the 11 after them on 2026-12-12. The print
 * check and the drawn mockups use it to guess a line's width without a browser; the print
 * file and the studio canvas measure the real thing.
 */
export type FontShelf = "Block" | "Hand" | "Old school" | "Loud";

export type StudioFont = {
  name: string;
  /** Short word for the picker. */
  vibe: string;
  weight: number;
  width: number;
  shelf: FontShelf;
  licence: "OFL-1.1" | "Apache-2.0";
};

export const SHELVES: readonly FontShelf[] = ["Block", "Hand", "Old school", "Loud"];

// Keep the first 14 first and in this order: the chat prompt and the default font lean on it.
export const FONTS: readonly StudioFont[] = [
  { name: "Archivo Black", vibe: "Heavy", weight: 400, width: 1, shelf: "Block", licence: "OFL-1.1" },
  { name: "Anton", vibe: "Tall", weight: 400, width: 0.67, shelf: "Block", licence: "OFL-1.1" },
  { name: "Bebas Neue", vibe: "Clean", weight: 400, width: 0.57, shelf: "Block", licence: "OFL-1.1" },
  { name: "Pirata One", vibe: "Gothic", weight: 400, width: 0.59, shelf: "Old school", licence: "OFL-1.1" },
  { name: "UnifrakturCook", vibe: "Old English", weight: 700, width: 0.77, shelf: "Old school", licence: "OFL-1.1" },
  { name: "Permanent Marker", vibe: "Marker", weight: 400, width: 0.89, shelf: "Hand", licence: "Apache-2.0" },
  { name: "Rock Salt", vibe: "Scrawl", weight: 400, width: 1.15, shelf: "Hand", licence: "Apache-2.0" },
  { name: "Bungee", vibe: "Sign", weight: 400, width: 1.04, shelf: "Loud", licence: "OFL-1.1" },
  { name: "Rubik Mono One", vibe: "Wide", weight: 400, width: 1.39, shelf: "Block", licence: "OFL-1.1" },
  { name: "Black Ops One", vibe: "Stencil", weight: 400, width: 0.96, shelf: "Loud", licence: "OFL-1.1" },
  { name: "Monoton", vibe: "Neon", weight: 400, width: 1.07, shelf: "Loud", licence: "OFL-1.1" },
  { name: "Shrikhand", vibe: "Script", weight: 400, width: 0.96, shelf: "Hand", licence: "OFL-1.1" },
  { name: "Big Shoulders Display", vibe: "Chicago", weight: 900, width: 0.65, shelf: "Block", licence: "OFL-1.1" },
  { name: "Outfit", vibe: "Plain", weight: 400, width: 0.8, shelf: "Block", licence: "OFL-1.1" },
  { name: "Graduate", vibe: "Varsity", weight: 400, width: 0.92, shelf: "Block", licence: "OFL-1.1" },
  { name: "Audiowide", vibe: "Racing", weight: 400, width: 1.05, shelf: "Block", licence: "OFL-1.1" },
  { name: "Sedgwick Ave Display", vibe: "Graffiti", weight: 400, width: 0.75, shelf: "Hand", licence: "OFL-1.1" },
  { name: "Mr Dafoe", vibe: "Brush", weight: 400, width: 0.69, shelf: "Hand", licence: "OFL-1.1" },
  { name: "New Rocker", vibe: "Metal", weight: 400, width: 0.84, shelf: "Old school", licence: "OFL-1.1" },
  { name: "Rye", vibe: "Western", weight: 400, width: 0.96, shelf: "Old school", licence: "OFL-1.1" },
  { name: "Abril Fatface", vibe: "Editorial", weight: 400, width: 0.85, shelf: "Old school", licence: "OFL-1.1" },
  { name: "Special Elite", vibe: "Typewriter", weight: 400, width: 0.84, shelf: "Old school", licence: "Apache-2.0" },
  { name: "Rubik Wet Paint", vibe: "Drip", weight: 400, width: 0.93, shelf: "Loud", licence: "OFL-1.1" },
  { name: "Press Start 2P", vibe: "Pixel", weight: 400, width: 1.51, shelf: "Loud", licence: "OFL-1.1" },
  { name: "Rubik Bubbles", vibe: "Bubble", weight: 400, width: 0.93, shelf: "Loud", licence: "OFL-1.1" },
];

export const FONT_NAMES = FONTS.map((font) => font.name);

export function studioFont(name: string): StudioFont {
  return FONTS.find((font) => font.name === name) ?? FONTS[0]!;
}

/** The fonts on one shelf, in FONTS order. */
export function shelfFonts(shelf: FontShelf): StudioFont[] {
  return FONTS.filter((font) => font.shelf === shelf);
}

/** The CSS font shorthand for a size in pixels. */
export function fontShorthand(name: string, px: number): string {
  const font = studioFont(name);
  return `${font.weight} ${px}px "${font.name}", "Archivo Black", sans-serif`;
}
