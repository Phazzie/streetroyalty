import { alignmentPatterns, KIND, type QrMatrix } from "./encode.ts";

/**
 * Where the brand's mark sits in the middle of a code: a square tile, so a mark of any
 * shape fits it whole.
 *
 * The mark only ever hides data modules, which level H can rebuild. It never hides a
 * finder, a timing line or an alignment eye. Many versions (7 to 13 among them) have an
 * alignment eye in the middle, so there the tile sits on top of the eye and the eye
 * stays drawn.
 */

export type Rect = { x: number; y: number; width: number; height: number };

export type MarkZone = {
  /** The block of modules cleared for the mark, in whole modules, without the quiet zone. */
  zone: Rect;
  /** The square tile the mark is drawn on, inside that block, in modules. */
  mark: Rect;
  /** The centre alignment eye the tile sits on, when this version has one. */
  eye: { x: number; y: number } | null;
  /** How many data modules the mark hides. */
  covered: number;
  /** That count as a share of the whole code, 0 to 1. */
  share: number;
};

/** An alignment eye this close to the middle, in modules, is the one the tile sits on. */
const EYE_REACH = 4;

/** The mark is never allowed to hide more of the code than this. */
export const MAX_MARK_SHARE = 0.15;

function inEye(eye: { x: number; y: number } | null, x: number, y: number): boolean {
  return eye !== null && Math.abs(x - eye.x) <= 2 && Math.abs(y - eye.y) <= 2;
}

/** True when the mark hides this module. Function modules are never hidden. */
export function isCovered(matrix: QrMatrix, mark: MarkZone | null, x: number, y: number): boolean {
  if (!mark) return false;
  const { zone } = mark;
  if (x < zone.x || y < zone.y || x >= zone.x + zone.width || y >= zone.y + zone.height) {
    return false;
  }
  return matrix.kinds[y * matrix.size + x] === KIND.data;
}

function clean(matrix: QrMatrix, zone: Rect, eye: { x: number; y: number } | null): boolean {
  for (let y = zone.y; y < zone.y + zone.height; y += 1) {
    for (let x = zone.x; x < zone.x + zone.width; x += 1) {
      if (x < 0 || y < 0 || x >= matrix.size || y >= matrix.size) return false;
      if (matrix.kinds[y * matrix.size + x] !== KIND.data && !inEye(eye, x, y)) return false;
    }
  }
  return true;
}

function largestOdd(value: number): number {
  const whole = Math.floor(value);
  return whole % 2 === 1 ? whole : whole - 1;
}

/** Work out the mark for a code, or null when the code is too small to carry one. */
export function markZone(matrix: QrMatrix): MarkZone | null {
  const { size, version } = matrix;
  const middle = (size - 1) / 2;
  // The eye nearest the middle. In big codes it can sit a few modules off dead centre.
  const eye =
    alignmentPatterns(version).find(
      (p) => Math.abs(p.x - middle) <= EYE_REACH && Math.abs(p.y - middle) <= EYE_REACH,
    ) ?? null;
  const centre = eye ? eye.x : middle;

  for (let width = largestOdd(size * (eye ? 0.27 : 0.31)); width >= 3; width -= 2) {
    const half = (width - 1) / 2;
    let zone: Rect;
    let mark: Rect;
    if (eye) {
      // The tile, a breath of light, then the eye with a light row under it.
      const side = width - 1.6;
      const rows = Math.ceil(side + 1.3);
      zone = { x: centre - half, y: centre - 2 - rows, width, height: rows + 6 };
      mark = { x: zone.x + 0.8, y: zone.y + rows - 0.6 - side, width: side, height: side };
    } else {
      zone = { x: centre - half, y: centre - half, width, height: width };
      const pad = width > 3 ? 0.8 : 0.3;
      const side = width - pad * 2;
      mark = { x: zone.x + pad, y: zone.y + pad, width: side, height: side };
    }
    if (!clean(matrix, zone, eye)) continue;
    const covered = zone.width * zone.height - (eye ? 25 : 0);
    const share = covered / (size * size);
    if (share > MAX_MARK_SHARE) continue;
    return { zone, mark, eye, covered, share };
  }
  return null;
}
