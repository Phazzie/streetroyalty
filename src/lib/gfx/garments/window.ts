import type { PrintWindow } from "./shapes.ts";

function size(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.min(1000, Math.max(0, parsed)) : 0;
}

/**
 * Reshapes the drawn print area to a blank's real one. A chest or back area keeps its
 * top edge and its centre line, so the print still rides high. A sleeve area keeps its
 * centre. It never grows more than a quarter taller than the drawn one.
 */
export function fitWindow(
  window: PrintWindow,
  area: { widthIn: number; heightIn: number } | undefined,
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
  return {
    x: window.x + (window.w - w) / 2,
    y: window.rot === 0 ? window.y : window.y + (window.h - h) / 2,
    w,
    h,
    rot: window.rot,
  };
}
