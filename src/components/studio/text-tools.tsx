import type { Ref } from "react";
import type { DesignLayer } from "@/lib/pod/types";
import { Label, Slider } from "@/components/studio/layer-inspector";
import {
  DEFAULT_LEADING,
  MAX_LEADING,
  MAX_LINES,
  MAX_TEXT_LETTERS,
  MIN_LEADING,
  TEXT_PRESETS,
  clampLeading,
  cleanWords,
  textLines,
  typedWords,
} from "@/lib/studio/textfx";

type TextLayer = Extract<DesignLayer, { type: "text" }>;
type Patch = (patch: Partial<DesignLayer>) => void;

/** Line breaks the field can hold on top of the letters. */
const BREAKS = MAX_LINES - 1;
/** The letter count shows once the words get this close to the limit. */
const COUNT_FROM = 150;

const letters = (text: string) => [...text.replace(/\r?\n|\r/g, "")].length;

/**
 * The words, over as many as six lines: Enter starts a new one. What is typed is kept as
 * typed, spaces and all, and tidied when the field is left.
 */
export function WordsField({ layer, onPatch, ref }: { layer: TextLayer; onPatch: Patch; ref?: Ref<HTMLTextAreaElement> }) {
  const typed = layer.text.split(/\r?\n|\r/).length;
  const count = letters(layer.text);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor="layer-text">Words</Label>
        {count > COUNT_FROM ? (
          <span className="text-[0.65rem] text-subtle tabular-nums" aria-live="polite">
            {count}/{MAX_TEXT_LETTERS}
          </span>
        ) : null}
      </div>
      <textarea
        id="layer-text"
        ref={ref}
        aria-label="Layer text"
        value={layer.text}
        rows={Math.min(MAX_LINES, Math.max(2, typed))}
        maxLength={MAX_TEXT_LETTERS + BREAKS}
        onKeyDown={(event) => {
          // A seventh line is one too many.
          if (event.key === "Enter" && typed >= MAX_LINES) event.preventDefault();
        }}
        onChange={(event) => {
          const next = event.target.value;
          // Past the limit a change that adds is refused whole, so nothing is cut off the end.
          if (typedWords(next) !== next && letters(next) >= letters(layer.text)) return;
          onPatch({ text: typedWords(next) });
        }}
        onBlur={() => {
          const clean = cleanWords(layer.text);
          if (clean && clean !== layer.text) onPatch({ text: clean });
        }}
        className="w-full resize-none rounded-md border-2 border-ink bg-sunk px-3 py-2.5 text-base leading-snug text-fg outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-ink"
      />
    </div>
  );
}

/** Three ragged bars, set the way the button sets the lines. */
const ALIGN: { value: TextLayer["align"]; name: string; bars: [number, number][] }[] = [
  { value: "left", name: "Align lines left", bars: [[2, 14], [2, 10], [2, 12]] },
  { value: undefined, name: "Align lines centre", bars: [[2, 14], [4, 12], [3, 13]] },
  { value: "right", name: "Align lines right", bars: [[2, 14], [6, 14], [4, 14]] },
];

/** How the lines sit, shown once the words run to two lines or more. */
export function LineTools({ layer, onPatch }: { layer: TextLayer; onPatch: Patch }) {
  if (textLines(layer.text).length < 2) return null;
  const leading = clampLeading(layer.leading);
  return (
    <div className="flex flex-col gap-2">
      <Label>Lines</Label>
      <div className="grid grid-cols-3 gap-1 border-2 border-line bg-night p-1" role="group" aria-label="Line align">
        {ALIGN.map((item) => {
          const on = layer.align === item.value;
          return (
            <button
              key={item.name}
              type="button"
              aria-label={item.name}
              title={item.name}
              aria-pressed={on}
              onClick={() => onPatch({ align: item.value })}
              className={`flex h-11 items-center justify-center border-2 text-paper ${on ? "border-accent bg-surface" : "border-transparent hover:border-line"}`}
            >
              <svg viewBox="0 0 16 16" className="size-5" aria-hidden="true">
                {item.bars.map(([from, to], index) => (
                  <path key={index} d={`M${from} ${4 + index * 4}H${to}`} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                ))}
              </svg>
            </button>
          );
        })}
      </div>
      <Slider
        id="layer-leading"
        label="Line spacing"
        value={leading}
        min={MIN_LEADING}
        max={MAX_LEADING}
        step={0.05}
        unit=""
        // The default comes off the layer, so it saves as a fresh one does.
        onChange={(next) => onPatch({ leading: next === DEFAULT_LEADING ? undefined : next })}
      />
    </div>
  );
}

/** Bend, letter spacing and outline. A bend works on one line only; the rest on any number. */
export function BendTools({ layer, onPatch }: { layer: TextLayer; onPatch: Patch }) {
  const lines = textLines(layer.text).length > 1;
  return (
    <div className="flex flex-col gap-2">
      <Label>Bend</Label>
      <div className="flex flex-wrap gap-1.5">
        {TEXT_PRESETS.map((preset) => (
          <button
            key={preset.name}
            type="button"
            className="chip disabled:opacity-40"
            title={preset.note}
            disabled={lines && preset.fx.arc !== 0}
            // On several lines a flat preset leaves the stored bend for when it is one line again.
            onClick={() => onPatch(lines ? { outline: preset.fx.outline, tracking: preset.fx.tracking } : preset.fx)}
          >
            {preset.name}
          </button>
        ))}
      </div>
      <div className={lines ? "opacity-40" : undefined}>
        <Slider
          id="layer-arc"
          label="Arc"
          value={layer.arc ?? 0}
          min={-120}
          max={120}
          step={1}
          unit="°"
          disabled={lines}
          onChange={(arc) => onPatch({ arc })}
        />
      </div>
      {lines ? <p className="text-xs text-muted">Bend works on one line.</p> : null}
      <Slider
        id="layer-tracking"
        label="Letter spacing"
        value={layer.tracking ?? 0}
        min={-0.05}
        max={0.6}
        step={0.01}
        unit=""
        onChange={(tracking) => onPatch({ tracking })}
      />
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-5"
          checked={Boolean(layer.outline)}
          onChange={(event) => onPatch({ outline: event.target.checked, ...(event.target.checked ? { stroke: undefined } : {}) })}
        />
        Outline only (no fill)
      </label>
    </div>
  );
}
