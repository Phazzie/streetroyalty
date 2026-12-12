/** 07 Where the mark goes: the spots the house pieces really print, out loud or quiet. */
import { useState } from "react";
import type { BrandChoices } from "@/lib/brand/brand-choices";
import { SPOTS_MAX, isOutLoud, toggle, type KitDraft, type Spot } from "./brand-draft";
import { Group, Refusal, Toggle } from "./sheet-parts";

export function SpotPicker({
  draft,
  choices,
  setDraft,
}: {
  draft: KitDraft;
  choices: BrandChoices;
  setDraft: (patch: Partial<KitDraft>) => void;
}) {
  const [refusal, setRefusal] = useState("");
  // A spot the kit holds that the choices can't show right now stays, so it can be dropped.
  const spots: Spot[] = [
    // A hat's stitched front reads "Front" too; say which is which.
    ...choices.spots.map((s) =>
      s.placement.startsWith("embroidery_") && !/stitched/i.test(s.title)
        ? { ...s, title: `${s.title} (stitched)` }
        : s,
    ),
    ...draft.markSpots
      .filter((code) => !choices.spots.some((s) => s.placement === code))
      .map((code) => ({ placement: code, title: code.replace(/_/g, " ") })),
  ];
  const row = (label: string, list: Spot[]) =>
    list.length > 0 ? (
      <Group label={label}>
        <div className="flex flex-wrap gap-2">
          {list.map((spot) => (
            <Toggle
              key={spot.placement}
              on={draft.markSpots.includes(spot.placement)}
              onClick={() => {
                const next = toggle(draft.markSpots, spot.placement, SPOTS_MAX);
                setRefusal(next ? "" : "Ten is the most. Drop one first.");
                if (next) setDraft({ markSpots: next });
              }}
            >
              {spot.title}
            </Toggle>
          ))}
        </div>
      </Group>
    ) : null;

  return (
    <div className="grid gap-4">
      <p>Where your mark is allowed to go.</p>
      {row(
        "Out loud",
        spots.filter((s) => isOutLoud(s.placement)),
      )}
      {row(
        "Quiet",
        spots.filter((s) => !isOutLoud(s.placement)),
      )}
      <Refusal text={refusal} />
    </div>
  );
}
