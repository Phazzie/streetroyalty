/**
 * 04 Blanks: which blank colours the brand's pieces come in, as small tees. Picked first;
 * on a phone the rest wait behind "Show all", grouped by piece, dark to light.
 */
import { useState } from "react";
import type { BrandChoices } from "@/lib/brand/brand-choices";
import { GARMENTS_MAX, blanksByPiece, pickedGarments, toggle, type KitDraft } from "./brand-draft";
import { Group, Refusal, Swatch, SwatchGrid } from "./sheet-parts";

type Props = {
  draft: KitDraft;
  choices: BrandChoices;
  setDraft: (patch: Partial<KitDraft>) => void;
};

// Codes only the live catalog knew stay in the list when the choices can't show them.
function useFlip({ draft, setDraft }: Props) {
  const [refusal, setRefusal] = useState("");
  const flip = (code: string) => {
    const next = toggle(draft.garmentColors, code, GARMENTS_MAX);
    setRefusal(next ? "" : "Forty is the most. Drop one first.");
    if (next) setDraft({ garmentColors: next });
  };
  return { flip, refusal };
}

/** The colours picked, or "Every colour" when none are. */
export function PickedBlanks(props: Props) {
  const picked = pickedGarments(props.draft.garmentColors, props.choices);
  const { flip } = useFlip(props);
  return (
    <div>
      {picked.length === 0 ? (
        <p className="font-display text-2xl leading-none uppercase">Every colour</p>
      ) : (
        <SwatchGrid>
          {picked.map((g) => (
            <Swatch key={g.code} colour={g} kind="cloth" on onPick={() => flip(g.code)} />
          ))}
        </SwatchGrid>
      )}
    </div>
  );
}

/** Every colour not picked yet, by piece. */
export function BlankPickerRow(props: Props) {
  const [open, setOpen] = useState(false);
  const { flip, refusal } = useFlip(props);
  const { draft, choices } = props;
  const left = choices.garments.filter((g) => !draft.garmentColors.includes(g.code));
  const rest = blanksByPiece(left);
  return (
    <>
      {/* .chip sets its own display, so the laptop hides this through a wrapper. */}
      <div className="lg:hidden">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="chip">
          {open ? "Hide the colours" : `Show all ${left.length}`}
        </button>
      </div>
      <Refusal text={refusal} />
      <div
        role="group"
        aria-label="Every blank colour"
        className={open ? "grid gap-3" : "hidden gap-3 lg:grid"}
      >
        {rest.map((group) => (
          <Group key={group.piece} label={group.piece}>
            <SwatchGrid>
              {group.colours.map((g) => (
                <Swatch
                  key={g.code}
                  colour={g}
                  kind="cloth"
                  on={false}
                  onPick={() => flip(g.code)}
                />
              ))}
            </SwatchGrid>
          </Group>
        ))}
      </div>
    </>
  );
}
