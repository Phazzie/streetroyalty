import { useCallback, useEffect, useRef, useState } from "react";
import type { DesignLayer } from "@/lib/pod/types";
import {
  canRedo,
  canUndo,
  createHistory,
  NO_PICK,
  observeDesign,
  settleHistory,
  SETTLE_MS,
  stepBack,
  stepForward,
  type BlankPick,
  type Snapshot,
} from "@/lib/studio/history";
import { patchLayers } from "@/lib/studio/layer-edits";
import { STARTER_WORDS } from "@/lib/studio/studio-kit";
import { MAX_LAYERS } from "@/lib/studio/validate";

/** What a fresh piece opens with. The designer's own name replaces the words once it is known. */
export const STARTER_LAYER: Extract<DesignLayer, { type: "text" }> = {
  id: "tagline",
  type: "text",
  text: STARTER_WORDS,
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
  // The blank under the design. Held here, with the art, so undo brings back a piece,
  // colour or size change in the same steps as the art.
  const [pick, setPick] = useState<BlankPick>(NO_PICK);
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
    const seen = observeDesign(history.current, { placement, layers, spotLayers, pick });
    if (seen.opened) setHistoryTick((tick) => tick + 1);
    if (!seen.wait) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, SETTLE_MS);
  }, [layers, pick, placement, settle, spotLayers]);

  function restore(target: Snapshot) {
    setPlacement(target.placement);
    setLayers(target.layers);
    setSpotLayers(target.spotLayers);
    if (target.pick) setPick(target.pick);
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

  // The design as it stands right now, for results that arrive after an await.
  const live = useRef({ placement, layers, spotLayers });
  live.current = { placement, layers, spotLayers };

  /**
   * Adds a layer to a spot, on screen or put away under another spot. For results that
   * arrive late: art lands on the spot it was asked for, even if the designer moved on.
   * Says where it went, or "full" when that spot already holds the most layers.
   */
  function addLayer(layer: DesignLayer, spot: string = live.current.placement): "here" | "away" | "full" {
    const now = live.current;
    if (spot === now.placement) {
      if (now.layers.length >= MAX_LAYERS) return "full";
      setLayers((current) => (current.length >= MAX_LAYERS ? current : [...current, layer]));
      return "here";
    }
    if ((now.spotLayers[spot]?.length ?? 0) >= MAX_LAYERS) return "full";
    setSpotLayers((current) => {
      const list = current[spot] ?? [];
      return list.length >= MAX_LAYERS ? current : { ...current, [spot]: [...list, layer] };
    });
    return "away";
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

  /**
   * Puts the designer's own words on the starter, once, while the piece is untouched: the
   * designer hasn't touched it and the only art anywhere is the starter as it opened. Not
   * an undo step. A landed look, a loaded design or any edit wins. True when it changed.
   */
  function nameStarter(text: string): boolean {
    const untouched = (list: DesignLayer[]) =>
      !history.current.armed &&
      list.length === 1 &&
      JSON.stringify(list[0]) === JSON.stringify(STARTER_LAYER) &&
      !Object.values(live.current.spotLayers).some((spot) => spot.length > 0);
    if (text === STARTER_LAYER.text || !untouched(live.current.layers)) return false;
    // Checked again against the layers as they are when the update lands.
    setLayers((current) => (untouched(current) ? [{ ...STARTER_LAYER, text }] : current));
    return true;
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
    pick,
    setPick,
    active,
    originals,
    bases,
    baseFor,
    setBase,
    patchAnywhere,
    addLayer,
    switchSpot,
    nameStarter,
    undo,
    redo,
    canUndo: canUndo(history.current),
    canRedo: canRedo(history.current),
    arm,
    settle,
  };
}

export type DesignState = ReturnType<typeof useDesign>;
