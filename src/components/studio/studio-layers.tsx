import { useState } from "react";
import type { useAiPrompt } from "@/components/ai/use-paid-ai";
import { ArtEffects, ArtMaker } from "@/components/studio/art-tools";
import { CleanUpCard } from "@/components/studio/clean-up-card";
import { LayerInspector } from "@/components/studio/layer-inspector";
import { Panel } from "@/components/studio/shell";
import type { Studio } from "@/components/studio/use-studio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { suggestLines } from "@/lib/ai/api";
import { copy } from "@/lib/copy";
import { fontShorthand } from "@/lib/studio/fonts";
import { studioErrorText } from "@/lib/studio/notes";

/**
 * The layers of the spot on screen: add words or art, the stack, the picked layer's
 * inspector, and AI art.
 */
export function LayersPanel({ studio, ai }: { studio: Studio; ai: ReturnType<typeof useAiPrompt> }) {
  const { design, blank, status, check, actions, keep } = studio;
  const { layers, selected, setSelected, active, baseFor, setBase, patchAnywhere, arm, placement } = design;
  const { area, aop, placementTitle } = blank;
  const { setNote, busy } = status;
  const { softIds, activeDpi, sharpUpTo } = check;
  const { textRef, atLayerLimit, patchLayer, addText, addArt, onUpload, duplicate, drop, restack, align } = actions;
  const [lines, setLines] = useState<string[]>([]);
  const signedOut = ai.signedOut;

  return (
    <Panel title={aop ? "Logo layers" : `Layers · ${placementTitle}`}>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <Button variant="primary" disabled={atLayerLimit} onClick={addText}>
          Add text
        </Button>
        <label
          className={`inline-flex h-12 items-center justify-center rounded-md border-2 border-ink bg-surface px-4 font-bold ${atLayerLimit ? "pointer-events-none opacity-50" : "cursor-pointer hover:bg-cream"}`}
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
      {layers.length === 0 ? (
        <p className="mb-3 text-sm text-muted">
          Nothing on the {placementTitle.toLowerCase()} yet. Add text or art, or leave it bare.
        </p>
      ) : (
        <ul className="mb-3 flex flex-col gap-1.5" aria-label="Layers, top first">
          {[...layers].reverse().map((layer, index) => {
            const on = selected === layer.id;
            const top = index === 0;
            const bottom = index === layers.length - 1;
            return (
              <li key={layer.id} className={`flex items-stretch border-2 ${on ? "border-accent" : "border-line"}`}>
                <button
                  type="button"
                  onClick={() => {
                    arm();
                    setSelected(layer.id);
                  }}
                  aria-pressed={on}
                  className="flex min-h-12 min-w-0 flex-1 items-center gap-2 px-2 text-left"
                >
                  <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden bg-night">
                    {layer.type === "text" ? (
                      <span style={{ font: fontShorthand(layer.font, 16), color: layer.color }} aria-hidden="true">
                        Aa
                      </span>
                    ) : (
                      <img src={layer.src} alt="" className="size-full object-contain" />
                    )}
                  </span>
                  <span className="truncate text-sm">{layer.type === "text" ? layer.text : "Artwork"}</span>
                  {softIds.has(layer.id) ? (
                    <span className="ml-auto shrink-0 bg-pink px-1 text-[0.6rem] font-bold text-white uppercase">Soft</span>
                  ) : null}
                </button>
                <div className="flex shrink-0 flex-col border-l-2 border-line">
                  <button
                    type="button"
                    aria-label="Bring forward"
                    title="Bring forward"
                    disabled={top}
                    onClick={() => {
                      arm();
                      restack(layer.id, true);
                    }}
                    className="flex h-6 w-9 items-center justify-center disabled:opacity-30"
                  >
                    <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                      <path d="M2 8l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="2" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    aria-label="Send back"
                    title="Send back"
                    disabled={bottom}
                    onClick={() => {
                      arm();
                      restack(layer.id, false);
                    }}
                    className="flex h-6 w-9 items-center justify-center border-t-2 border-line disabled:opacity-30"
                  >
                    <svg viewBox="0 0 12 12" className="size-3" aria-hidden="true">
                      <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2" />
                    </svg>
                  </button>
                </div>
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
                <div className="flex flex-col gap-1">
                  <label className="font-display text-[0.68rem] tracking-[0.14em] text-muted uppercase" htmlFor="layer-text">
                    Words
                  </label>
                  <Input
                    id="layer-text"
                    ref={textRef}
                    aria-label="Layer text"
                    value={active.text}
                    maxLength={80}
                    onChange={(event) => patchLayer(active.id, { text: event.target.value.slice(0, 80) })}
                  />
                </div>
              ) : undefined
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
                          setNote(result.source === "ai" ? "Lines from the crown." : "Lines from the house, no key needed.");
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
        <summary className="cursor-pointer font-display text-xs tracking-wide uppercase">Make art with AI</summary>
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
