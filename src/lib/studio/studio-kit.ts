/**
 * The slice of a designer's brand kit the studio needs: whose stamps and worked example
 * they get, and the words a fresh piece opens with. Pure and safe in the browser, so it
 * names Chey Society's kit by its id rather than importing the kit file (that pulls in
 * the label's art). studio-kit.test.ts pins the id to the kit.
 */

/** The brand's inks and garment colour codes, first in the studio's pickers (my-colours.ts). */
export type KitColours = { inks: { name: string; hex: string }[]; garments: string[] };

/**
 * `id` is a house kit's id, or "" for everyone else. `name` is the brand name, or "".
 * `colours` is left out when the brand picked none.
 */
export type StudioKit = { id: string; name: string; colours?: KitColours };

export const CHEY_KIT_ID = "chey-society";

export const NO_KIT: StudioKit = { id: "", name: "" };

/** What a fresh piece says when the designer has no brand name yet. */
export const STARTER_WORDS = "YOUR NAME";

const STARTER_MAX = 20;

/** The starter words for a kit: its name in capitals, short enough for one line. */
export function starterText(kit: { name: string } | null): string {
  const name = (kit?.name ?? "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!name) return STARTER_WORDS;
  if (name.length <= STARTER_MAX) return name;
  const cut = name.lastIndexOf(" ", STARTER_MAX);
  return (cut > 0 ? name.slice(0, cut) : name.slice(0, STARTER_MAX)).trim();
}
