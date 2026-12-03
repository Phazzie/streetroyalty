import type { Pixels } from "./effects.ts";

/**
 * What the start screen needs to know about an uploaded logo to pick garment colours
 * for it: its main ink colour, and whether it sits on a see-through backdrop. Pure.
 */
export type LogoFacts = {
  /** The busiest ink colour. */
  ink: string;
  /** Every ink colour that makes up a real share of the logo, busiest first (at most three). */
  inks: string[];
  clear: boolean;
};

/** A colour must cover this share of the ink to count as one of the logo's inks. */
const INK_SHARE = 0.12;

const SOLID = 128;
/** How far a pixel must be from the backdrop to count as ink (0 to 441). */
const INK_GAP = 60;

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

export function logoFacts({ data, width, height }: Pixels): LogoFacts {
  if (width === 0 || height === 0) return { ink: "#111111", inks: ["#111111"], clear: false };
  // The border tells the backdrop: see-through, or the colour most of it is.
  let edge = 0;
  let edgeClear = 0;
  const sum = [0, 0, 0];
  let solid = 0;
  const visit = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    edge++;
    if (data[at + 3]! < SOLID) {
      edgeClear++;
      return;
    }
    solid++;
    sum[0]! += data[at]!;
    sum[1]! += data[at + 1]!;
    sum[2]! += data[at + 2]!;
  };
  for (let x = 0; x < width; x++) {
    visit(x, 0);
    if (height > 1) visit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    visit(0, y);
    if (width > 1) visit(width - 1, y);
  }
  const clear = edgeClear / edge > 0.5;
  const back = solid > 0 ? sum.map((value) => value / solid) : [255, 255, 255];

  // The ink is the busiest colour among the pixels that aren't backdrop.
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3]! < SOLID) continue;
    const r = data[at]!;
    const g = data[at + 1]!;
    const b = data[at + 2]!;
    if (!clear && Math.hypot(r - back[0]!, g - back[1]!, b - back[2]!) < INK_GAP) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bucket.n++;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    buckets.set(key, bucket);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.n - a.n);
  const total = ranked.reduce((sum, bucket) => sum + bucket.n, 0);
  const inks = ranked
    .filter((bucket, index) => index === 0 || bucket.n / total >= INK_SHARE)
    .slice(0, 3)
    .map((bucket) => hex(bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n));
  if (inks.length === 0) return { ink: "#111111", inks: ["#111111"], clear };
  return { ink: inks[0]!, inks, clear };
}
