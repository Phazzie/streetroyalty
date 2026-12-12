/**
 * 03 Palette's colours: one accent, up to five more the brand prints in, and the strip that
 * names them. Real inks first, then the blanks picked in 04; no colour wheel.
 */
import { useState } from "react";
import type { BrandChoices } from "@/lib/brand/brand-choices";
import { GROUNDS, accentReads, type StoreLook } from "@/lib/stores/look";
import {
  EXTRA_MAX,
  HOUSE_RED,
  accentName,
  colourName,
  pickedGarments,
  toggle,
  type Colour,
  type KitDraft,
} from "./brand-draft";
import { Refusal, Swatch, SwatchGrid, SwatchStrip } from "./sheet-parts";

const sameHex = (a: { hex: string }, b: { hex: string }) =>
  a.hex.toLowerCase() === b.hex.toLowerCase();

export function AccentSwatches({
  look,
  draft,
  choices,
  set,
}: {
  look: StoreLook;
  draft: KitDraft;
  choices: BrandChoices;
  set: (patch: Partial<StoreLook>) => void;
}) {
  const cloth = pickedGarments(draft.garmentColors, choices);
  const faint = `Too faint on ${GROUNDS[look.ground].label}`;
  const swatch = (colour: Colour, kind: "ink" | "cloth") => (
    <Swatch
      key={`${kind}-${colour.hex}`}
      colour={colour}
      kind={kind}
      on={sameHex(colour, { hex: look.accent })}
      reason={accentReads(colour.hex, look.ground) ? undefined : faint}
      onPick={() => set({ accent: colour.hex.toLowerCase() })}
    />
  );
  const listed = [...choices.inks, ...cloth].some((c) => sameHex(c, { hex: look.accent }));
  const name = colourName(look.accent, choices);
  return (
    <SwatchGrid>
      {choices.inks.map((ink) => swatch(ink, "ink"))}
      {cloth.map((garment) => swatch(garment, "cloth"))}
      {listed ? null : (
        <Swatch
          colour={{
            name: name ? `${name} (current)` : accentName(look.accent, choices),
            hex: look.accent,
          }}
          kind="ink"
          on
          onPick={() => undefined}
        />
      )}
    </SwatchGrid>
  );
}

export function ExtraSwatches({
  draft,
  choices,
  setDraft,
}: {
  draft: KitDraft;
  choices: BrandChoices;
  setDraft: (patch: Partial<KitDraft>) => void;
}) {
  const [refusal, setRefusal] = useState("");
  const cloth = pickedGarments(draft.garmentColors, choices);
  const offered = [...choices.inks, ...cloth];
  const kindOf = (c: Colour) => (choices.garments.some((g) => sameHex(g, c)) ? "cloth" : "ink");
  // The kit's own extras stay, to drop, even when the choices can't show them now.
  const all: (readonly [Colour, "ink" | "cloth"])[] = [
    ...choices.inks.map((c) => [c, "ink"] as const),
    ...cloth.map((c) => [c, "cloth"] as const),
    ...draft.extra
      .filter((e) => !offered.some((c) => sameHex(c, e)))
      .map((e) => [e, kindOf(e)] as const),
  ];
  return (
    <>
      <SwatchGrid>
        {all.map(([colour, kind]) => (
          <Swatch
            key={`${kind}-${colour.hex}`}
            colour={colour}
            kind={kind}
            on={draft.extra.some((e) => sameHex(e, colour))}
            onPick={() => {
              const entry = { name: colour.name, hex: colour.hex.toLowerCase() };
              const next = toggle(draft.extra, entry, EXTRA_MAX, sameHex);
              setRefusal(next ? "" : "Five is the most. Drop one first.");
              if (next) setDraft({ extra: next });
            }}
          />
        ))}
      </SwatchGrid>
      <Refusal text={refusal} />
    </>
  );
}

export function PaletteStrip({
  look,
  draft,
  choices,
}: {
  look: StoreLook;
  draft: KitDraft;
  choices: BrandChoices;
}) {
  const ground = GROUNDS[look.ground];
  const accent =
    colourName(look.accent, choices) ??
    (look.accent.toLowerCase() === HOUSE_RED ? "House red" : "Not an ink");
  return (
    <SwatchStrip
      items={[
        { role: "Ground", name: ground.label, hex: ground.hex },
        { role: "Ink", name: look.ground === "bone" ? "Black" : "Bone", hex: ground.ink },
        { role: "Accent", name: accent, hex: look.accent },
        ...draft.extra,
      ]}
    />
  );
}
