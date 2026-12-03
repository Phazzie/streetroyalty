import { useCallback, useEffect, useRef, useState } from "react";
import type { DesignLayer } from "@/lib/pod/types";
import {
  canRedo,
  canUndo,
  createHistory,
  observeDesign,
  settleHistory,
  SETTLE_MS,
  stepBack,
  stepForward,
  type Snapshot,
} from "@/lib/studio/history";
import { patchLayers } from "@/lib/studio/layer-edits";

/** What a fresh piece opens with. */
export const STARTER_LAYER: DesignLayer = {
  id: "tagline",
  type: "text",
  text: "STREET ROYALTY",
  font: "Archivo Black",
  color: "#d6ff3c",
  x: 0.5,
  y: 0.3,
  scale: 1,
  rotation: -8,
};

/**
 * The design itself and its memory: the art on every spot, which layer is picked, and
 * undo and redo. No layout here, so any screen (desktop studio, a phone flow, an agent)
 * can hold a design through this one hook.
 */
export function useDesign() {
  const [placement, setPlacement] = useState("front");
  const [layers, setLayers] = useState<DesignLayer[]>([STARTER_LAYER]);
  // Art on the spots that are not on screen right now, by placement. A regular
  // piece prints every spot that has art.
  const [spotLayers, setSpotLayers] = useState<Record<string, DesignLayer[]>>({});
  const [selected, setSelected] = useState("tagline");
  // The untouched picture behind each image layer, so a print effect can always start over.
  const originals = useRef(new Map<string, string>());

  // Where a print effect starts over from, per layer and by the picture the layer shows,
  // so undo and redo bring back the right starting point along with the picture.
  const bases = useRef(new Map<string, Map<string, string>>());

  /** The picture a print effect on this layer starts from. */
  const baseFor = (layer: { id: string; src: string }) =>
    bases.current.get(layer.id)?.get(layer.src) ?? originals.current.get(layer.id) ?? layer.src;

  /** Notes that while `layer` shows `src`, print effects start from `base`. */
  const setBase = (id: string, src: string, base: string) => {
    const known = bases.current.get(id) ?? new Map<string, string>();
    known.set(src, base);
    bases.current.set(id, known);
  };

  useEffect(() => {
    for (const layer of layers) {
      if (layer.type === "image" && !originals.current.has(layer.id)) {
        originals.current.set(layer.id, layer.src);
      }
    }
  }, [layers]);

  /* ------------------------------------------------------------ history */

  const history = useRef(createHistory());
  const timer = useRef(0);
  const [, setHistoryTick] = useState(0);

  const settle = useCallback(() => {
    window.clearTimeout(timer.current);
    if (settleHistory(history.current)) setHistoryTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    const seen = observeDesign(history.current, { placement, layers, spotLayers });
    if (seen.opened) setHistoryTick((tick) => tick + 1);
    if (!seen.wait) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, SETTLE_MS);
  }, [layers, placement, settle, spotLayers]);

  function restore(target: Snapshot) {
    setPlacement(target.placement);
    setLayers(target.layers);
    setSpotLayers(target.spotLayers);
    if (!target.layers.some((layer) => layer.id === selected)) setSelected("");
    setHistoryTick((tick) => tick + 1);
  }

  function undo() {
    settle();
    const target = stepBack(history.current);
    if (target) restore(target);
  }

  function redo() {
    settle();
    const target = stepForward(history.current);
    if (target) restore(target);
  }

  /** Starts recording edits. Called on the designer's first touch, so loading a piece is not an edit. */
  const arm = () => {
    history.current.armed = true;
  };

  /* -------------------------------------------------------------- spots */

  /** Puts the art on screen away under its spot and brings up the art of the next one. */
  function switchSpot(next: string) {
    if (next === placement) return;
    const incoming = spotLayers[next] ?? [];
    setSpotLayers((current) => {
      const { [next]: _taken, ...rest } = current;
      return layers.length > 0 ? { ...rest, [placement]: layers } : rest;
    });
    setLayers(incoming);
    setSelected(incoming[incoming.length - 1]?.id ?? "");
    setPlacement(next);
  }

  /**
   * Changes a layer wherever it is, on screen or under another spot. For results that
   * arrive late, after the designer may have moved to another spot.
   */
  function patchAnywhere(id: string, patch: Partial<DesignLayer>) {
    setLayers((current) => (current.some((layer) => layer.id === id) ? patchLayers(current, id, patch) : current));
    setSpotLayers((current) => {
      const spot = Object.keys(current).find((key) => current[key].some((layer) => layer.id === id));
      return spot ? { ...current, [spot]: patchLayers(current[spot], id, patch) } : current;
    });
  }

  const active = layers.find((layer) => layer.id === selected) ?? null;

  return {
    placement,
    setPlacement,
    layers,
    setLayers,
    spotLayers,
    setSpotLayers,
    selected,
    setSelected,
    active,
    originals,
    bases,
    baseFor,
    setBase,
    patchAnywhere,
    switchSpot,
    undo,
    redo,
    canUndo: canUndo(history.current),
    canRedo: canRedo(history.current),
    arm,
    settle,
  };
}

export type DesignState = ReturnType<typeof useDesign>;
