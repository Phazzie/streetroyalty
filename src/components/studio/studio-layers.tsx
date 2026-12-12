import { useRef, useState } from "react";
import type { useAiPrompt } from "@/components/ai/use-paid-ai";
import { ArtEffects, ArtMaker } from "@/components/studio/art-tools";
import { CleanUpCard } from "@/components/studio/clean-up-card";
import { LayerInspector } from "@/components/studio/layer-inspector";
import { LookIcon } from "@/components/studio/look-icons";
import { ShapeGlyph, ShapeInspector, ShapeSheet } from "@/components/studio/shape-tools";
import { Panel } from "@/components/studio/shell";
import { BendTools, LineTools, TypeShelf, WordsField } from "@/components/studio/text-tools";
import type { Studio } from "@/components/studio/use-studio";
import { Button } from "@/components/ui/button";
import { suggestLines } from "@/lib/ai/api";
import { copy } from "@/lib/copy";
import { fontShorthand } from "@/lib/studio/fonts";
import { nextShapeInk, restackFromKey, togglePatch } from "@/lib/studio/layer-edits";
import { studioErrorText } from "@/lib/studio/notes";
import { layerName } from "@/lib/studio/shapes";

/**
 * The layers of the spot on screen: add words, shapes or art, the stack, the picked layer's
 * inspector, and AI art.
 */
export function LayersPanel({ studio, ai }: { studio: Studio; ai: ReturnType<typeof useAiPrompt> }) {
  const { design, blank, status, check, actions, keep } = studio;
  const { layers, selected, setSelected, active, baseFor, setBase, patchAnywhere, arm, placement } = design;
  const { area, placementTitle } = blank;
  const { setNote, busy } = status;
  const { softIds, activeDpi, sharpUpTo } = check;
  const { textRef, atLayerLimit, patchLayer, addText, addShape, addArt, onUpload, duplicate, drop, restack, align } = actions;
  const [lines, setLines] = useState<string[]>([]);
  const signedOut = ai.signedOut;
  const listRef = useRef<HTMLUListElement>(null);

  /** Alt with up or down moves the row's layer, and keeps the keyboard on that row. */
  function onRowKey(event: React.KeyboardEvent, id: string) {
    const towardsFront = restackFromKey(event.key, event.altKey);
    if (towardsFront === null) return;
    // The studio's own arrow keys would nudge the picked layer too.
    event.preventDefault();
    event.stopPropagation();
    arm();
    restack(id, towardsFront);
    window.setTimeout(() => listRef.current?.querySelector<HTMLElement>(`[data-layer-row="${id}"]`)?.focus(), 0);
  }

  return (
    <Panel title={`Layers · ${placementTitle}`}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <Button variant="primary" disabled={atLayerLimit} onClick={addText}>
          Add text
        </Button>
        <label
          className={`inline-flex h-12 items-center justify-center rounded-md border-2 border-ink bg-surface px-4 font-bold ${atLayerLimit ? "pointer-events-none opacity-50" : "cursor-pointer hover:bg-sunk"}`}
        >
          Upload art
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="sr-only"
            disabled={atLayerLimit}
            onChange={(event) => {
              arm();
              void onUpload(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
        </label>
      </div>
      <ShapeSheet ink={nextShapeInk(layers)} disabled={atLayerLimit} onAdd={addShape} />
      {layers.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          Nothing on the {placementTitle.toLowerCase()} yet. Add text, a shape or art, or leave it bare.
        </p>
      ) : (
        <ul ref={listRef} className="mb-3 flex flex-col gap-1.5" aria-label="Layers, top first">
          {[...layers].reverse().map((layer, index) => {
            const on = selected === layer.id;
            const top = index === 0;
            const bottom = index === layers.length - 1;
            const name = layerName(layer);
            const hidden = layer.hidden === true;
            const locked = layer.locked === true;
            return (
              <li
                key={layer.id}
                className={`flex items-stretch border-2 ${on ? "border-accent" : "border-line"}`}
                onKeyDown={(event) => onRowKey(event, layer.id)}
              >
                <button
                  type="button"
                  data-layer-row={layer.id}
                  onClick={() => {
                    arm();
                    setSelected(layer.id);
                  }}
                  aria-pressed={on}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  title="Alt with the up or down arrow moves it"
                  className={`flex min-h-12 min-w-0 flex-1 items-center gap-2 px-2 text-left ${hidden ? "opacity-45" : ""}`}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden bg-night">
                    {layer.type === "text" ? (
                      <span style={{ font: fontShorthand(layer.font, 16), color: layer.color }} aria-hidden="true">
                        Aa
                      </span>
                    ) : layer.type === "shape" ? (
                      <ShapeGlyph layer={layer} />
                    ) : (
                      <img src={layer.src} alt="" className="size-full object-contain" />
                    )}
                  </span>
                  <span className={`truncate text-sm ${hidden ? "line-through" : ""}`}>{name}</span>
                  {hidden ? <span className="sr-only">, hidden</span> : null}
                  {softIds.has(layer.id) ? (
                    <span className="ml-auto shrink-0 bg-accent-deco px-1 text-[0.6rem] font-bold text-white uppercase">Soft</span>
                  ) : null}
                </button>
                <RowButton
                  label={`Hide ${name}`}
                  pressed={hidden}
                  onClick={() => {
                    arm();
                    patchLayer(layer.id, togglePatch(layer, "hidden"));
                  }}
                >
                  <LookIcon name={hidden ? "hidden" : "shown"} />
                </RowButton>
                <RowButton
                  label={`Lock ${name}`}
                  pressed={locked}
                  onClick={() => {
                    arm();
                    patchLayer(layer.id, togglePatch(layer, "locked"));
                  }}
                >
                  <LookIcon name={locked ? "locked" : "unlocked"} />
                </RowButton>
                <RowButton
                  label="Bring forward"
                  disabled={top}
                  onClick={() => {
                    arm();
                    restack(layer.id, true);
                  }}
                >
                  <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                    <path d="M2 8l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="2" />
                  </svg>
                </RowButton>
                <RowButton
                  label="Send back"
                  disabled={bottom}
                  onClick={() => {
                    arm();
                    restack(layer.id, false);
                  }}
                >
                  <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                    <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" />
                  </svg>
                </RowButton>
              </li>
            );
          })}
        </ul>
      )}
      {active ? (
        <div className="border-t-2 border-line pt-3" onInputCapture={arm} onClickCapture={arm}>
          <LayerInspector
            key={active.id}
            layer={active}
            area={area}
            dpi={activeDpi}
            sharpUpTo={sharpUpTo}
            full={atLayerLimit}
            onPatch={(patch) => patchLayer(active.id, patch)}
            onAlign={align}
            onDuplicate={() => duplicate(active.id)}
            onDrop={() => drop(active.id)}
            textField={
              active.type === "text" ? (
                <>
                  <WordsField ref={textRef} layer={active} onPatch={(patch) => patchLayer(active.id, patch)} />
                  <LineTools layer={active} onPatch={(patch) => patchLayer(active.id, patch)} />
                </>
              ) : undefined
            }
            fontTools={
              active.type === "text" ? <TypeShelf layer={active} onPatch={(patch) => patchLayer(active.id, patch)} /> : undefined
            }
            textTools={
              active.type === "text" ? <BendTools layer={active} onPatch={(patch) => patchLayer(active.id, patch)} /> : undefined
            }
            lineHelper={
              active.type === "text" ? (
                <div className="flex flex-col gap-2">
                  <Button
                    variant="ghost"
                    className="w-full"
                    disabled={busy || ai.blocked}
                    onClick={() => {
                      if (ai.blocked) return;
                      void suggestLines({ data: { seed: `${keep.title} ${active.text}` } })
                        .then((result) => {
                          setLines(result.lines);
                          setNote(result.source === "ai" ? "Lines from Claude." : "Lines from the house, no key needed.");
                        })
                        .catch((error) => {
                          if (ai.refused(error)) setNote(copy.signInToDraw);
                          else setNote(studioErrorText(error));
                        });
                    }}
                  >
                    {signedOut ? "Write a line (sign in)" : copy.writeLine}
                  </Button>
                  {lines.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {lines.map((line) => (
                        <button
                          key={line}
                          type="button"
                          className="chip"
                          onClick={() => patchLayer(active.id, { text: line.slice(0, 80) })}
                        >
                          {line}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : undefined
            }
            shapeTools={
              active.type === "shape" ? (
                <ShapeInspector layer={active} onPatch={(patch) => patchLayer(active.id, patch)} />
              ) : undefined
            }
            imageTools={
              active.type === "image" ? (
                <div className="flex flex-col gap-3">
                  <CleanUpCard
                    key={`clean-${active.id}`}
                    layerId={active.id}
                    src={active.src}
                    original={baseFor(active)}
                    ai={ai}
                    onClean={(src) => {
                      arm();
                      // The cleaned picture is where print effects start from now. It can
                      // land after the designer moved to another spot, so it is put on the
                      // layer wherever it is.
                      setBase(active.id, src, src);
                      patchAnywhere(active.id, { src });
                    }}
                    onRestore={(src) => {
                      arm();
                      patchAnywhere(active.id, { src });
                    }}
                    onNote={setNote}
                  />
                  <ArtEffects
                    key={`${active.id}-${baseFor(active).length}`}
                    original={baseFor(active)}
                    onResult={(src) => {
                      setBase(active.id, src, baseFor(active));
                      patchLayer(active.id, { src });
                    }}
                    onNote={setNote}
                  />
                </div>
              ) : undefined
            }
          />
        </div>
      ) : layers.length > 0 ? (
        <p className="text-sm text-muted">Tap a layer on the piece or in the list to change it.</p>
      ) : null}
      <details className="mt-4 border-t-2 border-line pt-3">
        <summary className="cursor-pointer font-display text-xs tracking-wide uppercase max-sm:py-3.5">Make art with AI</summary>
        <div className="mt-3">
          <ArtMaker
            full={atLayerLimit}
            spot={{ placement, title: placementTitle }}
            onArt={addArt}
            onNote={setNote}
          />
        </div>
      </details>
    </Panel>
  );
}

/** One of the square taps at the end of a layer row: 40px wide and the row's full height, so a thumb finds it. */
function RowButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`flex w-11 shrink-0 items-center sm:w-10 justify-center border-l-2 border-line disabled:opacity-30 ${pressed ? "bg-raised text-fg" : "text-muted hover:text-fg"}`}
    >
      {children}
    </button>
  );
}
