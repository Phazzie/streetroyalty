import type { Pixels } from "./effects.ts";

/**
 * Pure pixel work for drawings and crops, so it can be tested without a browser.
 */

/** A part of the picture as shares of its width and height: left, top, right, bottom. */
export type ShareBox = readonly [number, number, number, number];

/** The pixels inside a box given as shares of the picture. */
export function cropPixels(source: Pixels, box: ShareBox): Pixels {
  const { data, width, height } = source;
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(box[0] * width)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(box[1] * height)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil(box[2] * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil(box[3] * height)));
  const out = new Uint8ClampedArray((x1 - x0) * (y1 - y0) * 4);
  for (let y = y0; y < y1; y += 1) {
    out.set(data.subarray((y * width + x0) * 4, (y * width + x1) * 4), (y - y0) * (x1 - x0) * 4);
  }
  return { data: out, width: x1 - x0, height: y1 - y0 };
}

/** How much darker than the paper beside it a cell's bright end may be and still be paper. */
const INK_CELL = 0.72;

/**
 * A cell filled with ink (a solid letter, a shaded area) has no paper in it, so its bright
 * end is the ink's. Such a cell is far darker than the paper beside it, where a shadow only
 * shades off slowly; it takes the paper of its brightest neighbour instead, and the fill
 * works inward until every cell inside a filled area has paper to compare with.
 */
function fillInkCells(paper: Float32Array, cols: number, rows: number) {
  for (let pass = 0; pass < cols + rows; pass += 1) {
    let changed = false;
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        let brightest = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const y = row + dy;
            const x = col + dx;
            if ((dx || dy) && y >= 0 && y < rows && x >= 0 && x < cols) brightest = Math.max(brightest, paper[y * cols + x]);
          }
        }
        if (paper[row * cols + col] < brightest * INK_CELL) {
          paper[row * cols + col] = brightest;
          changed = true;
        }
      }
    }
    if (!changed) return;
  }
}

/**
 * The picture made at least `side` pixels on its short side by adding a border of its own
 * edge colour, centred. Used when enlarging alone would make the long side too big to send.
 */
export function padPixels(source: Pixels, side: number): Pixels {
  const { data, width, height } = source;
  const outWidth = Math.max(width, side);
  const outHeight = Math.max(height, side);
  if (outWidth === width && outHeight === height) return source;
  const sum = [0, 0, 0, 0];
  let count = 0;
  const add = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    for (let channel = 0; channel < 4; channel += 1) sum[channel] += data[at + channel];
    count += 1;
  };
  for (let x = 0; x < width; x += 1) {
    add(x, 0);
    add(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    add(0, y);
    add(width - 1, y);
  }
  const edge = sum.map((value) => Math.round(value / Math.max(1, count)));
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  for (let at = 0; at < out.length; at += 4) out.set(edge, at);
  const left = Math.floor((outWidth - width) / 2);
  const top = Math.floor((outHeight - height) / 2);
  for (let y = 0; y < height; y += 1) {
    out.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + top) * outWidth + left) * 4);
  }
  return { data: out, width: outWidth, height: outHeight };
}

const smooth = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * Lifts ink off a photographed sheet of paper. The paper's brightness is read cell by cell
 * (the bright end of each cell), so shadows and uneven light stay paper. A pixel clearly
 * darker than the paper around it becomes ink, softly at its edges; the rest goes clear.
 * Marks touching the picture's edge (the desk, the sheet's border) are dropped.
 */
export function liftInk(source: Pixels): Pixels {
  const { data, width, height } = source;
  const total = width * height;
  const lum = new Float32Array(total);
  for (let index = 0; index < total; index += 1) {
    const at = index * 4;
    lum[index] = 0.299 * data[at] + 0.587 * data[at + 1] + 0.114 * data[at + 2];
  }

  // The paper's brightness on a coarse grid: the 85th percentile of each cell.
  const cell = Math.max(6, Math.round(Math.min(width, height) / 14));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const paper = new Float32Array(cols * rows);
  const step = Math.max(1, Math.floor(cell / 12));
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const seen: number[] = [];
      for (let y = row * cell; y < Math.min(height, (row + 1) * cell); y += step) {
        for (let x = col * cell; x < Math.min(width, (col + 1) * cell); x += step) seen.push(lum[y * width + x]);
      }
      seen.sort((a, b) => a - b);
      paper[row * cols + col] = seen[Math.floor((seen.length - 1) * 0.85)] ?? 255;
    }
  }
  fillInkCells(paper, cols, rows);
  const paperAt = (x: number, y: number) => {
    const gx = Math.min(cols - 1, Math.max(0, x / cell - 0.5));
    const gy = Math.min(rows - 1, Math.max(0, y / cell - 0.5));
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const nx = Math.min(cols - 1, cx + 1);
    const ny = Math.min(rows - 1, cy + 1);
    const fx = gx - cx;
    const fy = gy - cy;
    const top = paper[cy * cols + cx] * (1 - fx) + paper[cy * cols + nx] * fx;
    const bottom = paper[ny * cols + cx] * (1 - fx) + paper[ny * cols + nx] * fx;
    return top * (1 - fy) + bottom * fy;
  };

  const out = new Uint8ClampedArray(data.length);
  const ink = new Uint8Array(total);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const at = index * 4;
      const ground = paperAt(x, y);
      const dark = (ground - lum[index]) / Math.max(ground, 1);
      const alpha = Math.round(smooth(0.14, 0.32, dark) * (data[at + 3] / 255) * 255);
      if (alpha === 0) continue;
      out[at] = data[at];
      out[at + 1] = data[at + 1];
      out[at + 2] = data[at + 2];
      out[at + 3] = alpha;
      ink[index] = 1;
    }
  }

  // Anything joined to the picture's edge is the desk or the sheet's border, not the drawing.
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  const push = (index: number) => {
    if (!ink[index]) return;
    ink[index] = 0;
    out[index * 4 + 3] = 0;
    queue[tail] = index;
    tail += 1;
  };
  for (let x = 0; x < width; x += 1) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    if (x > 0) push(index - 1);
    if (x < width - 1) push(index + 1);
    if (index >= width) push(index - width);
    if (index < total - width) push(index + width);
  }
  return { data: out, width, height };
}

/** Share of pixels with any ink left. */
export function inkShare({ data }: Pixels): number {
  let inked = 0;
  for (let at = 3; at < data.length; at += 4) if (data[at] > 0) inked += 1;
  return inked / Math.max(1, data.length / 4);
}

/**
 * The box around everything not see-through, as shares of the picture, with a margin of
 * `margin` of the long side. Null when the picture is all see-through.
 */
export function clearBounds({ data, width, height }: Pixels, margin = 0.02): ShareBox | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] <= 16) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const pad = margin * Math.max(width, height);
  return [
    Math.max(0, (left - pad) / width),
    Math.max(0, (top - pad) / height),
    Math.min(1, (right + 1 + pad) / width),
    Math.min(1, (bottom + 1 + pad) / height),
  ];
}
