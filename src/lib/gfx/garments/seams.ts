import { drawGarment, resolveShape, resolveView, type PrintWindow } from "./shapes.ts";
import { fitWindow } from "./window.ts";

/**
 * Where the garment's own seams and zips cross a print area. Ink laid over a sewn seam
 * or a pocket edge prints broken, and nothing prints on a zip. The lines come from the
 * same drawing the studio shows under the art, so what the check names is what the
 * designer sees.
 */

/** A line across the print area, as points in shares of its width (x) and height (y). */
export type AreaSeam = {
  /** "seam" is sewn into the cloth; "over" hangs in front of it, such as a zip. */
  kind: "seam" | "over";
  points: [number, number][];
};

type Pt = [number, number];

/** Points along an SVG path made of M, L, Q, C and Z. Null for any other command. */
export function samplePath(d: string, steps = 12): Pt[][] | null {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const runs: Pt[][] = [];
  let run: Pt[] = [];
  let at: Pt = [0, 0];
  let start: Pt = [0, 0];
  let index = 0;
  const read = (): number => Number(tokens[index++]);
  while (index < tokens.length) {
    const command = tokens[index++]!;
    if (command === "M") {
      if (run.length > 1) runs.push(run);
      at = [read(), read()];
      start = at;
      run = [at];
    } else if (command === "L") {
      at = [read(), read()];
      run.push(at);
    } else if (command === "Q") {
      const c: Pt = [read(), read()];
      const to: Pt = [read(), read()];
      const from = at;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const u = 1 - t;
        run.push([
          u * u * from[0] + 2 * u * t * c[0] + t * t * to[0],
          u * u * from[1] + 2 * u * t * c[1] + t * t * to[1],
        ]);
      }
      at = to;
    } else if (command === "C") {
      const c1: Pt = [read(), read()];
      const c2: Pt = [read(), read()];
      const to: Pt = [read(), read()];
      const from = at;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const u = 1 - t;
        run.push([
          u * u * u * from[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * to[0],
          u * u * u * from[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * to[1],
        ]);
      }
      at = to;
    } else if (command === "Z") {
      run.push(start);
      at = start;
    } else {
      return null;
    }
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

/** Fills in straight stretches so no two points sit more than `gap` apart. */
function densify(run: Pt[], gap: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < run.length; i += 1) {
    const point = run[i]!;
    const next = run[i + 1];
    out.push(point);
    if (!next) continue;
    const length = Math.hypot(next[0] - point[0], next[1] - point[1]);
    const pieces = Math.ceil(length / gap);
    for (let step = 1; step < pieces; step += 1) {
      const t = step / pieces;
      out.push([point[0] + (next[0] - point[0]) * t, point[1] + (next[1] - point[1]) * t]);
    }
  }
  return out;
}

/** A drawing point as shares of the print window, turned back by the window's own turn. */
function toArea(point: Pt, window: PrintWindow): Pt {
  const cx = window.x + window.w / 2;
  const cy = window.y + window.h / 2;
  const turn = (-window.rot * Math.PI) / 180;
  const dx = point[0] - cx;
  const dy = point[1] - cy;
  const x = cx + dx * Math.cos(turn) - dy * Math.sin(turn);
  const y = cy + dx * Math.sin(turn) + dy * Math.cos(turn);
  return [(x - window.x) / window.w, (y - window.y) / window.h];
}

const inside = (point: Pt) => point[0] >= 0 && point[0] <= 1 && point[1] >= 0 && point[1] <= 1;

const memo = new Map<string, AreaSeam[]>();

/** Every seam and zip inside one spot's print area. Most spots have none. */
export function areaSeams(input: {
  shape: string;
  placement: string;
  printArea?: { widthIn: number; heightIn: number };
}): AreaSeam[] {
  const key = `${input.shape}|${input.placement}|${input.printArea?.widthIn ?? ""}|${input.printArea?.heightIn ?? ""}`;
  const known = memo.get(key);
  if (known) return known;
  const found = findSeams(input);
  if (memo.size > 200) memo.clear();
  memo.set(key, found);
  return found;
}

function findSeams(input: {
  shape: string;
  placement: string;
  printArea?: { widthIn: number; heightIn: number };
}): AreaSeam[] {
  const shape = resolveShape(input.shape);
  // A cap is embroidered across its front seam on purpose, so a cap has none to warn about.
  // A beanie is stitched through its folded cuff on purpose too.
  // A snapback, a trucker and a bucket hat are embroidered across the front seam the same way.
  if (shape === "hat" || shape === "beanie" || shape === "snapback" || shape === "trucker" || shape === "bucket") return [];
  // Printful prints a neck label flat, so the collar lines beside it are no seam to warn about.
  if (/^label_/.test(input.placement)) return [];
  const view = resolveView(shape, input.placement);
  const drawing = drawGarment(shape, view, input.placement);
  const window = fitWindow(drawing.window, input.printArea, drawing.windowInches);
  const lines = [
    ...drawing.under.flatMap((part) => (part.kind === "seam" ? [{ kind: "seam" as const, d: part.d }] : [])),
    // A zip blocks the print. A cord only hangs over it, so it is left out.
    ...drawing.over.flatMap((part) =>
      part.kind === "band" && part.tone !== "cord" ? [{ kind: "over" as const, d: part.d }] : [],
    ),
  ];
  const seams: AreaSeam[] = [];
  // About a hundredth of the window between points, so a thin layer can't slip between two.
  const gap = Math.min(window.w, window.h) / 100;
  for (const line of lines) {
    for (const run of samplePath(line.d) ?? []) {
      let kept: Pt[] = [];
      for (const point of densify(run, gap).map((p) => toArea(p, window))) {
        if (inside(point)) {
          kept.push([Math.round(point[0] * 1000) / 1000, Math.round(point[1] * 1000) / 1000]);
        } else if (kept.length > 0) {
          seams.push({ kind: line.kind, points: kept });
          kept = [];
        }
      }
      if (kept.length > 0) seams.push({ kind: line.kind, points: kept });
    }
  }
  return seams;
}
