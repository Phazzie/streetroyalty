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

/** A colour on the grid: an ink, a picked blank (by its code) or one of the kit's own. */
type Chip = { id: string; colour: Colour; kind: "ink" | "cloth" };

/**
 * An ink and a blank, or two blanks, can share a hex. A colour saved by hex lights one chip
 * only: the one tapped this visit, else the one with its name, else the first.
 */
function litChips(chips: readonly Chip[], picked: readonly Colour[], tapped: ReadonlySet<string>) {
  const lit = new Set<string>();
  for (const colour of picked) {
    const twins = chips.filter((chip) => sameHex(chip.colour, colour));
    const chip =
      twins.find((t) => tapped.has(t.id)) ??
      twins.find((t) => t.colour.name === colour.name) ??
      twins[0];
    if (chip) lit.add(chip.id);
  }
  return lit;
}

/** The chips tapped this visit; tapping one forgets its twins. */
function useTapped(chips: readonly Chip[]) {
  const [tapped, setTapped] = useState<ReadonlySet<string>>(new Set());
  const tap = (chip: Chip) =>
    setTapped((current) => {
      const twins = chips.filter((c) => sameHex(c.colour, chip.colour)).map((c) => c.id);
      return new Set([...[...current].filter((id) => !twins.includes(id)), chip.id]);
    });
  return { tapped, tap };
}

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
  const chips: Chip[] = [
    ...choices.inks.map((c) => ({ id: `ink-${c.hex}`, colour: c, kind: "ink" as const })),
    ...cloth.map((g) => ({ id: `cloth-${g.code}`, colour: g, kind: "cloth" as const })),
  ];
  const { tapped, tap } = useTapped(chips);
  const lit = litChips(chips, [{ name: "", hex: look.accent }], tapped);
  const name = colourName(look.accent, choices);
  return (
    <SwatchGrid>
      {chips.map((chip) => (
        <Swatch
          key={chip.id}
          colour={chip.colour}
          kind={chip.kind}
          on={lit.has(chip.id)}
          reason={accentReads(chip.colour.hex, look.ground) ? undefined : faint}
          onPick={() => {
            tap(chip);
            set({ accent: chip.colour.hex.toLowerCase() });
          }}
        />
      ))}
      {lit.size > 0 ? null : (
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
  const kindOf = (c: Colour): Chip["kind"] =>
    choices.garments.some((g) => sameHex(g, c)) ? "cloth" : "ink";
  // The kit's own extras stay, to drop, even when the choices can't show them now.
  const chips: Chip[] = [
    ...choices.inks.map((c) => ({ id: `ink-${c.hex}`, colour: c, kind: "ink" as const })),
    ...cloth.map((g) => ({ id: `cloth-${g.code}`, colour: g, kind: "cloth" as const })),
    ...draft.extra
      .filter((e) => !offered.some((c) => sameHex(c, e)))
      .map((e) => ({ id: `extra-${e.hex}`, colour: e, kind: kindOf(e) })),
  ];
  const { tapped, tap } = useTapped(chips);
  const lit = litChips(chips, draft.extra, tapped);
  return (
    <>
      <SwatchGrid>
        {chips.map((chip) => (
          <Swatch
            key={chip.id}
            colour={chip.colour}
            kind={chip.kind}
            on={lit.has(chip.id)}
            onPick={() => {
              const entry = { name: chip.colour.name, hex: chip.colour.hex.toLowerCase() };
              const twinLit = !lit.has(chip.id) && draft.extra.some((e) => sameHex(e, entry));
              tap(chip);
              // The same colour by another name: the light moves here, nothing is added.
              const next = twinLit
                ? draft.extra.map((e) => (sameHex(e, entry) ? entry : e))
                : toggle(draft.extra, entry, EXTRA_MAX, sameHex);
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
