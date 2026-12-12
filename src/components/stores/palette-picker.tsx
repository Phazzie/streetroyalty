/** 03 Palette's accent: one real ink that reads on the ground. No colour wheel. */
import type { BrandChoices } from "@/lib/brand/brand-choices";
import { GROUNDS, accentReads, type StoreLook } from "@/lib/stores/look";
import { accentName, colourName, type Colour } from "./brand-draft";
import { Swatch, SwatchGrid } from "./sheet-parts";

const sameHex = (a: { hex: string }, b: { hex: string }) =>
  a.hex.toLowerCase() === b.hex.toLowerCase();

export function AccentSwatches({
  look,
  choices,
  set,
}: {
  look: StoreLook;
  choices: BrandChoices;
  set: (patch: Partial<StoreLook>) => void;
}) {
  const faint = `Too faint on ${GROUNDS[look.ground].label}`;
  const swatch = (colour: Colour) => (
    <Swatch
      key={colour.hex}
      colour={colour}
      on={sameHex(colour, { hex: look.accent })}
      reason={accentReads(colour.hex, look.ground) ? undefined : faint}
      onPick={() => set({ accent: colour.hex.toLowerCase() })}
    />
  );
  const listed = choices.inks.some((c) => sameHex(c, { hex: look.accent }));
  const name = colourName(look.accent, choices);
  return (
    <SwatchGrid>
      {choices.inks.map(swatch)}
      {listed ? null : (
        <Swatch
          colour={{
            name: name ? `${name} (current)` : accentName(look.accent, choices),
            hex: look.accent,
          }}
          on
          onPick={() => undefined}
        />
      )}
    </SwatchGrid>
  );
}
