import type { DesignLayer } from "@/lib/pod/types";
import { Label, Slider, Swatches } from "@/components/studio/layer-inspector";
import {
  isShapeKind,
  SHAPE_KINDS,
  SHAPE_NAMES,
  SHAPE_STRETCH,
  shapeCommands,
  shapeStretch,
  toSvgPath,
  type ShapeKind,
  type ShapeLayer,
} from "@/lib/studio/shapes";

/**
 * A shape drawn small, in its ink, with a bone kiss-cut edge round it so a Black or Royal
 * shape still shows on the night backing. Same geometry as the print file.
 */
export function ShapeGlyph({
  layer,
  className = "size-full",
}: {
  layer: Pick<ShapeLayer, "shape" | "color" | "stretch" | "outline">;
  className?: string;
}) {
  const kind = isShapeKind(layer.shape) ? layer.shape : "rect";
  // Its own proportions, the long side 76 of the 100 view so the edge has room.
  const stretch = shapeStretch(kind, layer.stretch);
  const w = stretch >= 1 ? 76 : 76 * stretch;
  const d = toSvgPath(shapeCommands(kind, w, w / stretch), 50, 50);
  const solid = layer.outline !== true || kind === "line";
  return (
    <svg viewBox="0 0 100 100" className={className} style={{ color: layer.color }} aria-hidden="true" focusable="false">
      <path d={d} className="fill-none stroke-paper" strokeWidth={10} strokeLinejoin="round" />
      <path
        d={d}
        fill={solid ? "currentColor" : "none"}
        stroke={solid ? "none" : "currentColor"}
        strokeWidth={solid ? 0 : 9}
        strokeLinejoin="round"
      />
    </svg>
  );
}

// Each sticker sits a little crooked on the sheet, the way they come off a die-cut run.
const TILT: Record<ShapeKind, string> = {
  rect: "-rotate-3",
  circle: "rotate-2",
  line: "-rotate-2",
  star: "rotate-3",
  badge: "-rotate-1",
};

/**
 * One die-cut sticker with the studio's hard red shadow. Pressing it peels it: it
 * straightens, drops onto its shadow and the shadow closes. A mouse straightens it on hover.
 */
function Sticker({ kind, color, outline }: { kind: ShapeKind; color: string; outline?: boolean }) {
  return (
    <span
      className={`block size-10 ${TILT[kind]} drop-shadow-[3px_3px_0_var(--color-accent)] transition-[rotate,translate,filter] duration-150 ease-out group-hover:rotate-0 group-hover:-translate-px group-focus-visible:rotate-0 group-active:translate-x-[3px] group-active:translate-y-[3px] group-active:rotate-0 group-active:drop-shadow-none group-disabled:rotate-0 group-disabled:drop-shadow-none motion-reduce:transition-none`}
    >
      <ShapeGlyph layer={{ shape: kind, color, outline }} />
    </span>
  );
}

const TILE =
  "group flex min-h-11 min-w-0 flex-col items-center gap-1 px-0.5 pt-1.5 pb-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper disabled:pointer-events-none disabled:opacity-40";

/**
 * The Shapes row under Add text: one backing sheet of five stickers, each in the ink a new
 * shape would get. One tap sticks it on the piece.
 */
export function ShapeSheet({
  ink,
  disabled,
  onAdd,
}: {
  ink: string;
  disabled: boolean;
  onAdd: (kind: ShapeKind) => void;
}) {
  return (
    <div className="relative mb-3 border-2 border-line bg-night px-1.5 pt-2 pb-1">
      {/* The backing's corner, peeled up off the panel. */}
      <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-4 bg-surface [clip-path:polygon(0_0,100%_0,100%_100%)]" />
      <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-4 bg-paper [clip-path:polygon(0_0,100%_100%,0_100%)]" />
      <div className="flex items-baseline justify-between gap-2 px-1 pr-4">
        <Label>Shapes</Label>
        <span className="text-[0.65rem] text-subtle">Tap one to stick it on</span>
      </div>
      <div className="mt-1 grid grid-cols-5 gap-1" role="group" aria-label="Add a shape">
        {SHAPE_KINDS.map((kind) => (
          <button key={kind} type="button" disabled={disabled} onClick={() => onAdd(kind)} className={TILE}>
            <Sticker kind={kind} color={ink} />
            <span className="text-[0.65rem] leading-tight whitespace-nowrap text-paper">{SHAPE_NAMES[kind]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** The shape part of the inspector: which shape, its ink, solid or outline, its border and its stretch. */
export function ShapeInspector({
  layer,
  onPatch,
}: {
  layer: ShapeLayer;
  onPatch: (patch: Partial<DesignLayer>) => void;
}) {
  const kind = isShapeKind(layer.shape) ? layer.shape : "rect";
  const line = kind === "line";
  const outline = layer.outline === true && !line;
  const limits = SHAPE_STRETCH[kind];
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label>Shape</Label>
        <div className="grid grid-cols-5 gap-1 border-2 border-line bg-night p-1" role="radiogroup" aria-label="Shape">
          {SHAPE_KINDS.map((option) => {
            const on = option === kind;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => {
                  if (on) return;
                  // A new kind starts at its own proportions; a line is never outline only.
                  onPatch({ shape: option, stretch: undefined, ...(option === "line" ? { outline: undefined } : {}) });
                }}
                className={`${TILE} border-2 ${on ? "border-accent" : "border-transparent"}`}
              >
                <Sticker kind={option} color={layer.color} outline={outline && option !== "line"} />
                <span className="text-[0.65rem] leading-tight whitespace-nowrap text-paper">{SHAPE_NAMES[option]}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <Label>Ink</Label>
        <Swatches value={layer.color} label="Ink" free={false} onPick={(hex) => hex && onPatch({ color: hex })} />
      </div>
      {line ? null : (
        <div className="flex flex-col gap-2">
          <Label>Fill</Label>
          <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Fill">
            <button
              type="button"
              aria-pressed={!outline}
              className={`chip ${outline ? "" : "chip-on"}`}
              onClick={() => onPatch({ outline: undefined })}
            >
              Solid
            </button>
            <button
              type="button"
              aria-pressed={outline}
              className={`chip ${outline ? "chip-on" : ""}`}
              // An outline has no sticker border.
              onClick={() => onPatch({ outline: true, stroke: undefined })}
            >
              Outline
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <Label>Sticker border</Label>
        <Swatches
          value={outline ? undefined : layer.stroke}
          none
          noneLabel="No border"
          free={false}
          label="Sticker border"
          onPick={(hex) => onPatch({ stroke: hex, ...(hex ? { outline: undefined } : {}) })}
        />
      </div>
      {limits ? (
        <Slider
          id="shape-stretch"
          label="Stretch"
          value={shapeStretch(kind, layer.stretch)}
          min={limits.min}
          max={limits.max}
          step={line ? 1 : 0.05}
          unit=""
          // Its own proportions come off the layer, so it saves as a fresh one does.
          onChange={(stretch) => onPatch({ stretch: stretch === limits.fallback ? undefined : stretch })}
        />
      ) : null}
    </div>
  );
}
