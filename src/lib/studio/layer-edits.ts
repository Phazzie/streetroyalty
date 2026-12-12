import type { DesignLayer } from "@/lib/pod/types";
import { ink } from "@/lib/studio/inks";
import { clampOpacity, shownLayers, type LayerLook } from "@/lib/studio/layers";
import type { ShapeKind } from "@/lib/studio/shapes";
import type { ImageFacts } from "@/lib/studio/preflight";
import { layerReach } from "@/lib/studio/preflight";
import type { PrintArea } from "@/lib/pod/types";

/**
 * Edits to the layers of one spot, as plain functions: each takes the layers and gives
 * back new ones. The studio's buttons, its keyboard and the design partner all land here.
 */

export type AlignKind = "left" | "centre" | "right" | "top" | "middle" | "bottom" | "fit";

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function newId(kind: string): string {
  return `${kind}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Changes one layer. A key set to undefined comes off, so the saved layer does not carry an empty key. */
export function patchLayers(layers: DesignLayer[], id: string, patch: Partial<DesignLayer>): DesignLayer[] {
  return layers.map((layer) => {
    if (layer.id !== id) return layer;
    const next = { ...layer, ...patch } as DesignLayer;
    for (const key of Object.keys(patch) as (keyof DesignLayer)[]) {
      if (patch[key] === undefined) delete (next as Record<string, unknown>)[key];
    }
    return next;
  });
}

/** New words take the house pink, or lime when the piece already has pink words, so they stand apart. */
export function nextTextInk(layers: DesignLayer[]): string {
  const pink = ink("Hot pink");
  return layers.find((layer) => layer.type === "text")?.color === pink ? ink("Lime") : pink;
}

/** A new line of words: high on a bare spot, lower down when the spot already has art. */
export function newTextLayer(id: string, ink: string, existing: number): DesignLayer {
  return {
    id,
    type: "text",
    text: "NEW",
    font: "Archivo Black",
    color: ink,
    x: 0.5,
    y: existing === 0 ? 0.3 : 0.62,
    scale: 0.8,
    rotation: 0,
  };
}

/** A new shape takes the house pink, or lime when the top shown layer is already pink, so it stands apart. */
export function nextShapeInk(layers: DesignLayer[]): string {
  const pink = ink("Hot pink");
  const top = shownLayers(layers).at(-1);
  return top && top.type !== "image" && top.color.toLowerCase() === pink ? ink("Lime") : pink;
}

/** A shape in the middle of the spot, at its own size. */
export function newShapeLayer(id: string, shape: ShapeKind, color: string): DesignLayer {
  return { id, type: "shape", shape, color, x: 0.5, y: 0.5, scale: 1, rotation: 0 };
}

/** A picture layer, a little above the middle of the spot. */
export function newImageLayer(id: string, src: string): DesignLayer {
  return { id, type: "image" as const, src, x: 0.5, y: 0.45, scale: 1, rotation: 0 };
}

/** A copy of a layer, nudged down and right so both show. */
export function twinOf(layer: DesignLayer, copyId: string): DesignLayer {
  return { ...layer, id: copyId, x: clamp(layer.x + 0.05, 0, 1), y: clamp(layer.y + 0.05, 0, 1) };
}

/** Puts `layer` just above the layer `afterId` in the stack. */
export function insertAfter(layers: DesignLayer[], afterId: string, layer: DesignLayer): DesignLayer[] {
  const at = layers.findIndex((item) => item.id === afterId);
  return [...layers.slice(0, at + 1), layer, ...layers.slice(at + 1)];
}

/** Moves a layer up (towards the front) or down the stack. The same list when it cannot move. */
export function restackLayers(layers: DesignLayer[], id: string, towardsFront: boolean): DesignLayer[] {
  const at = layers.findIndex((layer) => layer.id === id);
  const to = towardsFront ? at + 1 : at - 1;
  if (at < 0 || to < 0 || to >= layers.length) return layers;
  const next = [...layers];
  [next[at], next[to]] = [next[to]!, next[at]!];
  return next;
}

/** Alt with the up or down arrow in the layer list: true moves towards the front. Null for any other key. */
export function restackFromKey(key: string, alt: boolean): boolean | null {
  if (!alt) return null;
  if (key === "ArrowUp") return true;
  if (key === "ArrowDown") return false;
  return null;
}

/** Turns a flip, the lock or hide on or off. Off takes the key away, as older layers had none. */
export function togglePatch(
  layer: LayerLook,
  key: "flipX" | "flipY" | "locked" | "hidden",
): Partial<DesignLayer> {
  return { [key]: layer[key] === true ? undefined : true };
}

/** Opacity held at a quarter or more. Full comes off the layer, so it saves as it did before. */
export function opacityPatch(value: number): Partial<DesignLayer> {
  const opacity = clampOpacity(value);
  return { opacity: opacity >= 1 ? undefined : opacity };
}

/** The change that lines a layer up against the print area's edges or middle, or fits it across. */
export function alignPatch(
  kind: AlignKind,
  layer: DesignLayer,
  area: PrintArea,
  facts?: ImageFacts,
): Partial<DesignLayer> {
  const reach = layerReach(layer, area, facts);
  if (kind === "left") return { x: clamp(reach.x, 0, 1) };
  if (kind === "right") return { x: clamp(1 - reach.x, 0, 1) };
  if (kind === "centre") return { x: 0.5 };
  if (kind === "top") return { y: clamp(reach.y, 0, 1) };
  if (kind === "bottom") return { y: clamp(1 - reach.y, 0, 1) };
  if (kind === "middle") return { y: 0.5 };
  // Grow or shrink until the layer spans the area, then centre it.
  const grow = 0.96 / Math.max(0.02, reach.x * 2);
  const scale = clamp(layer.scale * grow, 0.15, 3);
  return { scale: Math.round(scale * 100) / 100, x: 0.5 };
}

/** The move an arrow key makes: a fine step, or a big one with Shift. Null for any other key. */
export function nudgePatch(key: string, shift: boolean, layer: DesignLayer): Partial<DesignLayer> | null {
  const step = shift ? 0.03 : 0.005;
  if (key === "ArrowLeft") return { x: clamp(layer.x - step, 0, 1) };
  if (key === "ArrowRight") return { x: clamp(layer.x + step, 0, 1) };
  if (key === "ArrowUp") return { y: clamp(layer.y - step, 0, 1) };
  if (key === "ArrowDown") return { y: clamp(layer.y + step, 0, 1) };
  return null;
}
