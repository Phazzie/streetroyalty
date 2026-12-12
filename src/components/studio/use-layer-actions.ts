import { useEffect, useRef } from "react";
import type { DesignLayer, PrintArea } from "@/lib/pod/types";
import { fitPng, loadPixels } from "@/lib/gfx/canvas";
import { compressDataUrl, readFileAsDataUrl } from "@/lib/images";
import {
  alignPatch,
  insertAfter,
  newId,
  newImageLayer,
  newShapeLayer,
  newTextLayer,
  nextShapeInk,
  nextTextInk,
  nudgePatch,
  patchLayers,
  restackLayers,
  twinOf,
  type AlignKind,
} from "@/lib/studio/layer-edits";
import { studioErrorText } from "@/lib/studio/notes";
import type { ImageFacts } from "@/lib/studio/preflight";
import type { ShapeKind } from "@/lib/studio/shapes";
import { MAX_LAYERS } from "@/lib/studio/validate";
import type { DesignState } from "@/components/studio/use-design";

/**
 * Everything the designer does to the layers of the spot on screen: add words, shapes or art,
 * change, copy, drop, restack and line up a layer. No layout here; the screen only
 * calls these.
 */
export function useLayerActions({
  design,
  area,
  factsFor,
  onNote,
  hasSpot = () => true,
}: {
  design: DesignState;
  area: PrintArea;
  factsFor: (id: string) => ImageFacts | undefined;
  onNote: (text: string) => void;
  /** Whether the blank on screen prints this spot. Art asked for on a spot the blank lost lands on screen instead. */
  hasSpot?: (spot: string) => boolean;
}) {
  const { layers, setLayers, setSelected, active, originals, arm } = design;
  // The words field of the picked layer, so a new line of words opens ready to type.
  const textRef = useRef<HTMLTextAreaElement>(null);
  const atLayerLimit = layers.length >= MAX_LAYERS;

  function patchLayer(id: string, patch: Partial<DesignLayer>) {
    setLayers((current) => patchLayers(current, id, patch));
  }

  function addText() {
    if (layers.length >= MAX_LAYERS) return;
    arm();
    const id = newId("text");
    const ink = nextTextInk(layers);
    setLayers((current) => (current.length >= MAX_LAYERS ? current : [...current, newTextLayer(id, ink, current.length)]));
    setSelected(id);
    window.setTimeout(() => {
      textRef.current?.focus();
      textRef.current?.select();
    }, 30);
  }

  /** Sticks a shape on top of the stack and picks it. One undo takes it off again. */
  function addShape(kind: ShapeKind) {
    if (layers.length >= MAX_LAYERS) return;
    arm();
    const id = newId("shape");
    const ink = nextShapeInk(layers);
    setLayers((current) => (current.length >= MAX_LAYERS ? current : [...current, newShapeLayer(id, kind, ink)]));
    setSelected(id);
  }

  /**
   * Puts a picture on a spot: the one on screen, or `spot` when the art was asked for
   * there. `original` is the untouched picture a print effect starts over from. Says
   * where it landed: "moved" when the blank changed and no longer has `spot`, so the art
   * went on the spot on screen instead; "full" when the target already holds eight layers.
   */
  function addArt(src: string, original: string, spot?: string): ArtLanding {
    arm();
    const id = newId("img");
    const lost = spot !== undefined && !hasSpot(spot);
    const landed = design.addLayer(newImageLayer(id, src), lost ? undefined : spot);
    if (landed === "full") return landed;
    originals.current.set(id, original);
    if (landed === "here") setSelected(id);
    return lost ? "moved" : landed;
  }

  async function onUpload(file: File | undefined) {
    if (!file) return;
    if (layers.length >= MAX_LAYERS) {
      onNote("Eight layers is the limit.");
      return;
    }
    if (!file.type.startsWith("image/")) {
      onNote("That is not a picture. Use a PNG, JPEG or WebP.");
      return;
    }
    try {
      onNote("Reading the picture.");
      const raw = await readFileAsDataUrl(file);
      // A PNG, WebP or GIF can carry a transparent backdrop. Keeping it as a PNG keeps that; a JPEG would fill it in.
      // Kept as large as the upload limit allows, so it prints sharp at a bigger size.
      const keepsAlpha = /^image\/(png|webp|gif)$/.test(file.type);
      const src = keepsAlpha ? fitPng(await loadPixels(raw, 2400)) : await compressDataUrl(raw, 2400, 0.9);
      onNote(addArt(src, src) === "full" ? "Eight layers is the limit." : "");
    } catch (error) {
      onNote(studioErrorText(error));
    }
  }

  function duplicate(id: string) {
    const layer = layers.find((item) => item.id === id);
    if (!layer || layers.length >= MAX_LAYERS) return;
    const copyId = newId(layer.type === "image" ? "img" : layer.type);
    if (layer.type === "image") {
      originals.current.set(copyId, originals.current.get(id) ?? layer.src);
      const known = design.bases.current.get(id);
      if (known) design.bases.current.set(copyId, new Map(known));
    }
    const twin = twinOf(layer, copyId);
    setLayers((current) => insertAfter(current, id, twin));
    setSelected(copyId);
  }

  function drop(id: string) {
    originals.current.delete(id);
    setLayers((current) => current.filter((layer) => layer.id !== id));
    setSelected("");
  }

  /** Moves a layer up (towards the front) or down the stack. */
  function restack(id: string, towardsFront: boolean) {
    setLayers((current) => restackLayers(current, id, towardsFront));
  }

  function align(kind: AlignKind) {
    // A locked layer stays put.
    if (!active || active.locked) return;
    patchLayer(active.id, alignPatch(kind, active, area, factsFor(active.id)));
  }

  return { textRef, atLayerLimit, patchLayer, addText, addShape, addArt, onUpload, duplicate, drop, restack, align };
}

export type LayerActions = ReturnType<typeof useLayerActions>;

/** Where a picture went: the spot on screen, a spot put away, the spot on screen because the asked-for one is gone, or nowhere. */
export type ArtLanding = "here" | "away" | "moved" | "full";

/**
 * The studio's keyboard: undo and redo, copy and drop the picked layer, Escape to let go
 * of it, arrows to nudge it. Arrows and Delete leave a locked layer alone. Ignored while
 * the designer is typing in a field.
 */
export function useStudioKeys({ design, actions }: { design: DesignState; actions: LayerActions }) {
  const { undo, redo, active, arm, setSelected } = design;
  const { duplicate, drop, patchLayer } = actions;
  const keys = useRef({ undo, redo, duplicate, drop, patchLayer, active, arm });
  keys.current = { undo, redo, duplicate, drop, patchLayer, active, arm };

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      // Already handled, such as Alt with an arrow in the layer list.
      if (event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)
      ) {
        return;
      }
      const k = keys.current;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (mod && key === "z") {
        event.preventDefault();
        k.arm();
        if (event.shiftKey) k.redo();
        else k.undo();
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        k.redo();
        return;
      }
      const layer = k.active;
      if (!layer) return;
      k.arm();
      if (mod && key === "d") {
        event.preventDefault();
        k.duplicate(layer.id);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        // A locked layer is deleted from its inspector, never by a stray key.
        if (!layer.locked) k.drop(layer.id);
        return;
      }
      if (event.key === "Escape") {
        setSelected("");
        return;
      }
      const move = nudgePatch(event.key, event.shiftKey, layer);
      if (!move) return;
      event.preventDefault();
      if (!layer.locked) k.patchLayer(layer.id, move);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setSelected]);
}
