import type { PrintWindow } from "./shapes.ts";

function size(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(1000, Math.max(0, parsed)) : 0;
}

/**
 * Reshapes the drawn print area to a blank's real one. A chest or back area keeps its
 * top edge and its centre line, so the print still rides high. A sleeve area keeps its
 * centre. It never grows more than a quarter taller than the drawn one.
 *
 * `inches`, when the drawing gives one, is how wide the drawn window is in real inches:
 * a smaller real area is then drawn at its real size on the same scale. It is never drawn
 * bigger than the window it would get without it.
 */
export function fitWindow(
  window: PrintWindow,
  area: { widthIn: number; heightIn: number } | undefined,
  inches?: number,
): PrintWindow {
  const wide = size(area?.widthIn);
  const tall = size(area?.heightIn);
  if (!(wide > 0 && tall > 0)) return window;
  const ratio = Math.min(8, Math.max(0.125, wide / tall));
  let w = window.w;
  let h = w / ratio;
  const most = window.h * 1.25;
  if (h > most) {
    h = most;
    w = h * ratio;
  }
  const scale = inches !== undefined && inches > 0 ? window.w / inches : 0;
  if (scale > 0) {
    const real = Math.min(1, (wide * scale) / w, (tall * scale) / h);
    w *= real;
    h *= real;
  }
  return {
    x: window.x + (window.w - w) / 2,
    y: window.rot === 0 ? window.y : window.y + (window.h - h) / 2,
    w,
    h,
    rot: window.rot,
  };
}
