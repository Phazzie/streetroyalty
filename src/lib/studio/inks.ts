/** Inks that read on cloth and that DTG prints true. The one list every ink picker starts from. */
export const INKS = [
  { name: "Lime", hex: "#d6ff3c" },
  { name: "Hot pink", hex: "#ff2d95" },
  { name: "White", hex: "#ffffff" },
  { name: "Black", hex: "#111111" },
  { name: "Cream", hex: "#f5ebdd" },
  { name: "Lilac", hex: "#b9a3ee" },
  { name: "Mint", hex: "#a5dccb" },
  { name: "Cyan", hex: "#3df0ff" },
  { name: "Orange", hex: "#ff6a00" },
  { name: "Red", hex: "#e3262f" },
  { name: "Gold", hex: "#d4a017" },
  { name: "Royal", hex: "#2b3fd6" },
] as const;

export type Ink = (typeof INKS)[number];

/** One ink from the list, by name. */
export function ink(name: Ink["name"]): Ink["hex"] {
  return INKS.find((item) => item.name === name)!.hex;
}

/**
 * The six the art tools' one-ink and halftone effects offer. Cream and Night are those
 * effects' own softer paper and night tones, kept so a recoloured picture looks as it did.
 */
export const ART_INKS = [
  { name: "Lime", hex: ink("Lime") },
  { name: "Pink", hex: ink("Hot pink") },
  { name: "Cream", hex: "#f6f1ff" },
  { name: "Night", hex: "#141018" },
  { name: "Lilac", hex: ink("Lilac") },
  { name: "Mint", hex: ink("Mint") },
] as const;
