/**
 * How a layer looks besides where it sits. Every field is optional and absent means the
 * default (fully solid, not flipped, not locked, shown), which is how older layers were
 * saved, so they parse and draw exactly as before.
 */
import type { ShapeKind } from "./shapes.ts";

export type LayerLook = {
  /** 0.25 to 1. DTG prints faint, see-through ink badly, so a quarter is the floor. */
  opacity?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** The studio will not move a locked layer. It draws as usual. */
  locked?: boolean;
  /** Kept in the design but left off the print and every picture of it. */
  hidden?: boolean;
};

export type DesignLayer =
  | ({
      id: string;
      type: "image";
      src: string;
      x: number;
      y: number;
      scale: number;
      rotation: number;
    } & LayerLook)
  | ({
      id: string;
      type: "text";
      text: string;
      font: string;
      color: string;
      x: number;
      y: number;
      scale: number;
      rotation: number;
      /** Bend in degrees. Absent means flat, which is how older layers were saved. */
      arc?: number;
      outline?: boolean;
      /** Letter spacing as a fraction of the font size. */
      tracking?: number;
      /** A sticker outline round the letters, in this colour. Absent means none. */
      stroke?: string;
      /** How lines sit in the block. Absent means centred, how every older layer reads. */
      align?: "left" | "right";
      /** Line spacing as a share of the letter size. Absent means DEFAULT_LEADING. */
      leading?: number;
    } & LayerLook)
  | ({
      id: string;
      type: "shape";
      shape: ShapeKind;
      color: string;
      x: number;
      y: number;
      scale: number;
      rotation: number;
      /** Width over height. Rectangle, circle and line only; absent means the kind's own. */
      stretch?: number;
      /** Outline only, no fill. Never on a line. */
      outline?: boolean;
      /** A sticker border in a second ink. Never with an outline. */
      stroke?: string;
    } & LayerLook);

export const MIN_OPACITY = 0.25;

/** Opacity held between the floor and full. Anything that is not a number counts as full. */
export function clampOpacity(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  return Math.min(1, Math.max(MIN_OPACITY, value));
}

/** The opacity to draw a layer at. Renderers read stored rows, so this trusts nothing. */
export function layerOpacity(layer: LayerLook): number {
  return clampOpacity(layer.opacity);
}

export function isShown(layer: LayerLook): boolean {
  return layer.hidden !== true;
}

/** The layers that print, from a spot or a plain list. Hidden ones count nowhere a layer means "this prints". */
export function shownLayers<T extends LayerLook>(from: { layers: readonly T[] } | readonly T[]): T[] {
  const list: readonly T[] = "layers" in from ? from.layers : from;
  return list.filter(isShown);
}

/** The scale that mirrors a layer about its own centre: -1 on a flipped axis. */
export function flipScale(layer: LayerLook): { x: number; y: number } {
  return { x: layer.flipX === true ? -1 : 1, y: layer.flipY === true ? -1 : 1 };
}
