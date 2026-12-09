import type { Pixels } from "../gfx/effects.ts";

/**
 * The rules behind "Clean it up": what a picture looks like, which of the three
 * clean-up paths suits it, and what each path costs. Pure, so it can be tested
 * without a browser, a key or a request, and shared by the studio and the server.
 */

/**
 * - flat: a logo or lettering with few colours and hard edges. Cut the backdrop, then
 *   trace it into a vector, which prints sharp at any size. A small one is enlarged
 *   first, because the cut and the trace refuse pictures under 256 pixels a side.
 * - drawing: ink on paper, photographed. The paper is lifted off in the browser, free
 *   (the paid cut keeps the whole sheet as the subject), then the ink is traced.
 * - photo: a photo, painting or anything with soft shading. Sharpen and enlarge it, and
 *   cut the backdrop only if it is a plain one.
 * - keep: already a big picture with a see-through backdrop. Nothing to do.
 */
export type CleanPath = "flat" | "drawing" | "photo" | "keep";

/** Recraft's cut and trace refuse a picture shorter than this on either side. */
export const MIN_STEP_SIDE = 256;

/** A part of the picture to keep, as shares of its width and height: left, top, right, bottom. */
export type CropBox = [number, number, number, number];

/** One paid Recraft step. */
export type CleanStep = "removeBackground" | "vectorize" | "crispUpscale";

/** What a picture looks like, measured in the browser before anything is sent. */
export type PictureFacts = {
  width: number;
  height: number;
  /** Share of the border that is see-through, 0 to 1. */
  clearEdge: number;
  /** Share of the border close to the corner colour, 0 to 1. A plain backdrop is near 1. */
  plainEdge: number;
  /** Colours that each cover a real share of the picture, after rounding similar ones together. */
  colors: number;
  /**
   * How much the picture looks like a photographed sheet of paper, 0 to 1: a light, grey
   * or cream backdrop over most of it whose brightness drifts, as a camera sees paper.
   * A flat digital white box scores 0.
   */
  paper: number;
};

export type CleanPlan = {
  path: CleanPath;
  /** Whether to cut the backdrop away. */
  cut: boolean;
  /** One plain sentence to the designer about what the picture is and what will happen. */
  say: string;
  /** A famous brand Claude recognised in the picture, or "". */
  famous: string;
  /** Who chose the path. */
  by: "claude" | "rules";
  /** The part to keep, when the picture has more around the art (a phone's status bar, a caption). */
  crop?: CropBox | null;
};

/** Recraft's list prices, in millionths of a dollar (Dec 2026). */
export const STEP_COST: Record<CleanStep, number> = {
  removeBackground: 10_000,
  vectorize: 10_000,
  crispUpscale: 4_000,
};

/** Long side, in pixels, at which a picture already prints a full 12-inch-wide front sharp. */
export const SHARP_LONG_SIDE = 1800;

/** A picture can't be cleaned up for less than this many pixels on its long side. */
export const MIN_LONG_SIDE = 64;

const clamp01 = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/** Reads the facts from a picture's pixels. Work on a copy no bigger than about 600 pixels a side. */
export function readFacts(pixels: Pixels, size?: { width: number; height: number }): PictureFacts {
  const { data, width, height } = pixels;
  const corner = cornerAverage(pixels);
  let border = 0;
  let clear = 0;
  let plain = 0;
  const visit = (x: number, y: number) => {
    const at = (y * width + x) * 4;
    border += 1;
    if (data[at + 3] < 32) {
      clear += 1;
      plain += 1;
      return;
    }
    const dr = data[at] - corner[0];
    const dg = data[at + 1] - corner[1];
    const db = data[at + 2] - corner[2];
    if (dr * dr + dg * dg + db * db <= 40 * 40) plain += 1;
  };
  for (let x = 0; x < width; x += 1) {
    visit(x, 0);
    if (height > 1) visit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += 1) {
    visit(0, y);
    if (width > 1) visit(width - 1, y);
  }

  // Colours rounded to 4 levels a channel (64 in all); a colour counts once it covers 0.5% of the solid pixels.
  const buckets = new Map<number, number>();
  let solid = 0;
  for (let at = 0; at < data.length; at += 4) {
    if (data[at + 3] < 128) continue;
    solid += 1;
    const key = ((data[at] >> 6) << 4) | ((data[at + 1] >> 6) << 2) | (data[at + 2] >> 6);
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }
  let colors = 0;
  for (const count of buckets.values()) if (count >= solid * 0.005) colors += 1;

  return {
    width: size?.width ?? width,
    height: size?.height ?? height,
    clearEdge: border ? clear / border : 0,
    plainEdge: border ? plain / border : 0,
    colors,
    paper: paperScore(pixels),
  };
}

/**
 * Splits the picture into a grid and takes the bright end of each cell as its backdrop.
 * Paper is light and nearly grey, covers most cells, and drifts in brightness the way a
 * lit sheet does. A digital white box doesn't drift, so it scores 0.
 */
function paperScore({ data, width, height }: Pixels): number {
  const grid = 8;
  const lights: number[] = [];
  let papery = 0;
  for (let gy = 0; gy < grid; gy += 1) {
    for (let gx = 0; gx < grid; gx += 1) {
      const x0 = Math.floor((gx * width) / grid);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / grid));
      const y0 = Math.floor((gy * height) / grid);
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / grid));
      const lums: number[] = [];
      let sat = 0;
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const at = (y * width + x) * 4;
          if (data[at + 3] < 128) continue;
          const r = data[at];
          const g = data[at + 1];
          const b = data[at + 2];
          lums.push(0.299 * r + 0.587 * g + 0.114 * b);
          sat += Math.max(r, g, b) - Math.min(r, g, b);
        }
      }
      if (lums.length === 0) continue;
      lums.sort((a, b) => a - b);
      const light = lums[Math.floor(lums.length * 0.8)];
      if (light >= 150 && sat / lums.length <= 45) {
        papery += 1;
        lights.push(light);
      }
    }
  }
  const share = papery / (grid * grid);
  if (lights.length < 2) return 0;
  const mean = lights.reduce((sum, value) => sum + value, 0) / lights.length;
  const spread = Math.sqrt(lights.reduce((sum, value) => sum + (value - mean) ** 2, 0) / lights.length);
  return spread >= 2.5 ? share : 0;
}

function cornerAverage({ data, width, height }: Pixels): [number, number, number] {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (const index of [0, width - 1, (height - 1) * width, height * width - 1]) {
    const at = index * 4;
    if (data[at + 3] < 32) continue;
    r += data[at];
    g += data[at + 1];
    b += data[at + 2];
    n += 1;
  }
  return n ? [r / n, g / n, b / n] : [255, 255, 255];
}

/** Keeps facts in range, for facts that came over the wire. */
export function cleanFacts(input: unknown): PictureFacts | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const width = Math.floor(Number(raw.width));
  const height = Math.floor(Number(raw.height));
  if (!(width >= 1 && height >= 1 && width <= 20_000 && height <= 20_000)) return null;
  return {
    width,
    height,
    clearEdge: clamp01(Number(raw.clearEdge)),
    plainEdge: clamp01(Number(raw.plainEdge)),
    colors: Math.max(0, Math.min(64, Math.floor(Number(raw.colors) || 0))),
    paper: clamp01(Number(raw.paper ?? 0)),
  };
}

const longSide = (facts: PictureFacts) => Math.max(facts.width, facts.height);

/** The path the rules pick when Claude can't look. */
export function rulesPlan(facts: PictureFacts): CleanPlan {
  const seeThrough = facts.clearEdge >= 0.9;
  const flat = facts.colors <= 10;
  if (seeThrough && longSide(facts) >= SHARP_LONG_SIDE) {
    return { path: "keep", cut: false, say: "This one is already big and cut out, so it prints as it is.", famous: "", by: "rules" };
  }
  if (!seeThrough && facts.paper >= 0.6 && facts.colors <= 12) {
    return {
      path: "drawing",
      cut: true,
      say: "A drawing on paper. I'll lift the paper away and trace the ink into clean lines.",
      famous: "",
      by: "rules",
    };
  }
  if (flat) {
    return {
      path: "flat",
      cut: !seeThrough,
      say: seeThrough
        ? "A flat logo. I'll trace it into clean lines so it prints sharp at any size."
        : "A flat logo on a backdrop. I'll cut the backdrop out and trace it into clean lines.",
      famous: "",
      by: "rules",
    };
  }
  const cut = !seeThrough && facts.plainEdge >= 0.85;
  return {
    path: "photo",
    cut,
    say: cut
      ? "A picture on a plain backdrop. I'll cut the backdrop out and sharpen it for print."
      : "A photo-style picture. I'll sharpen it and make it bigger for print.",
    famous: "",
    by: "rules",
  };
}

/**
 * Reads Claude's answer. Anything unreadable gives null, so the rules decide. A "keep" for a
 * picture too small to print sharp, or a cut on one already cut out, is overruled.
 */
export function parsePlan(raw: string, facts: PictureFacts): CleanPlan | null {
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return null;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
  const path = parsed.path;
  if (path !== "flat" && path !== "drawing" && path !== "photo" && path !== "keep") return null;
  const say = String(parsed.say ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 220);
  const famous = String(parsed.famous ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  const seeThrough = facts.clearEdge >= 0.9;
  if (path === "keep" && longSide(facts) < SHARP_LONG_SIDE) {
    // Too small to print a full front sharp, so it gets sharpened whatever it looks like.
    return { path: facts.colors <= 10 ? "flat" : "photo", cut: false, say: say || rulesPlan(facts).say, famous, by: "claude" };
  }
  const crop = path === "keep" ? null : readCrop(parsed.crop);
  return {
    path,
    // A see-through border says nothing about what a crop keeps, so with a crop the cut
    // stands until the studio has looked at the cropped part.
    cut: path === "drawing" ? true : path === "keep" || (seeThrough && !crop) ? false : parsed.cut === true,
    say: say || rulesPlan(facts).say,
    famous: /^(none|no|n\/a|null)$/i.test(famous) ? "" : famous,
    by: "claude",
    crop,
  };
}

/**
 * A crop Claude asked for, as shares of the picture. Refused unless it is a real box that
 * keeps at least a tenth of each side and actually trims something.
 */
export function readCrop(raw: unknown): CropBox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const box = raw.map(Number);
  if (!box.every((value) => Number.isFinite(value))) return null;
  const [left, top, right, bottom] = box.map((value) => Math.min(1, Math.max(0, value)));
  if (right - left < 0.1 || bottom - top < 0.1) return null;
  if (left < 0.01 && top < 0.01 && right > 0.99 && bottom > 0.99) return null;
  return [left, top, right, bottom].map((value) => Math.round(value * 1000) / 1000) as CropBox;
}

/** Largest long side sent for steps that don't enlarge. */
const SEND_LONG = 2048;
/** Most pixels sent to be enlarged: four times wider and taller, about 6 million come back. */
const ENLARGE_AREA = 375_000;
/** Longest side sent to be enlarged: it comes back at 4,096. */
const ENLARGE_LONG = 1024;

type Size = Pick<PictureFacts, "width" | "height">;

/** The size a picture is sent at for these steps, never bigger than it is. */
export function sendSize(steps: readonly CleanStep[], size: Size): Size {
  const long = Math.max(size.width, size.height);
  const scale = steps.includes("crispUpscale")
    ? Math.min(1, ENLARGE_LONG / long, Math.sqrt(ENLARGE_AREA / (size.width * size.height)))
    : Math.min(1, SEND_LONG / long);
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}

/** How much Recraft's crisp upscale enlarges a picture, each way. */
export const UPSCALE_FACTOR = 4;

/**
 * The short side a picture must have when it is sent, so every step after the first gets
 * at least the 256 pixels it needs: 256 for a cut or a trace, a quarter of that before an
 * upscale that is followed by one. Zero when nothing needs it.
 */
export function minSendSide(steps: readonly CleanStep[]): number {
  if (steps[0] === "crispUpscale") return steps.length > 1 ? Math.ceil(MIN_STEP_SIDE / UPSCALE_FACTOR) : 0;
  return steps.length > 0 ? MIN_STEP_SIDE : 0;
}

/** The longest side a picture may be sent at for these steps. */
export function sendLong(steps: readonly CleanStep[]): number {
  return steps.includes("crispUpscale") ? ENLARGE_LONG : SEND_LONG;
}

/** How big, on its long side, to send a picture for these steps. */
export function sendEdge(steps: readonly CleanStep[], size: Size): number {
  const sent = sendSize(steps, size);
  return Math.max(sent.width, sent.height);
}

/**
 * The paid steps a plan takes, in order. A photo is enlarged before its backdrop is cut,
 * because enlarging fills see-through parts with white; a logo loses its backdrop before
 * it is traced, or the trace keeps the backdrop as a shape. A logo too small for the cut
 * and the trace is enlarged first. A photo already big enough to print sharp is not
 * enlarged. A drawing is lifted off its paper in the browser, so it is only traced.
 */
export function planSteps(
  plan: Pick<CleanPlan, "path" | "cut">,
  facts?: Size & Partial<Pick<PictureFacts, "clearEdge">>,
): CleanStep[] {
  if (plan.path === "keep") return [];
  if (plan.path === "drawing") return ["vectorize"];
  if (plan.path === "flat") {
    const sent = facts ? sendSize(["vectorize"], facts) : null;
    if (sent && Math.min(sent.width, sent.height) < MIN_STEP_SIDE) return ["crispUpscale", "removeBackground", "vectorize"];
    return plan.cut ? ["removeBackground", "vectorize"] : ["vectorize"];
  }
  const big = facts ? Math.max(facts.width, facts.height) >= SHARP_LONG_SIDE : false;
  if (big) return plan.cut ? ["removeBackground"] : [];
  // Enlarging fills see-through parts with white, so a picture already cut out is cut again after.
  const cutOut = (facts?.clearEdge ?? 0) >= 0.5;
  return plan.cut || cutOut ? ["crispUpscale", "removeBackground"] : ["crispUpscale"];
}

/** The step lists a client may ask for. Anything else is refused. */
export const ALLOWED_STEPS: readonly (readonly CleanStep[])[] = [
  ["crispUpscale", "removeBackground", "vectorize"],
  ["removeBackground", "vectorize"],
  ["vectorize"],
  ["crispUpscale", "removeBackground"],
  ["crispUpscale"],
  ["removeBackground"],
];

export function cleanSteps(input: unknown): CleanStep[] | null {
  if (!Array.isArray(input)) return null;
  const match = ALLOWED_STEPS.find((steps) => steps.length === input.length && steps.every((step, index) => step === input[index]));
  return match ? [...match] : null;
}

/** What a plan costs at list price, in millionths of a dollar. */
export function planCost(steps: CleanStep[]): number {
  return steps.reduce((sum, step) => sum + STEP_COST[step], 0);
}

/** Cents, rounded up to a tenth, for the designer. */
export function costLabel(microUsd: number): string {
  if (microUsd <= 0) return "free";
  const cents = Math.ceil(microUsd / 1000) / 10;
  return `${cents % 1 === 0 ? cents.toFixed(0) : cents.toFixed(1)}¢`;
}

/** The standing instructions for Claude's look at a picture. Kept fixed so they are cached. */
export const LOOK_SYSTEM = `You look at a picture a non-designer uploaded to put on a printed T-shirt, and choose how to clean it up for print.

Paths:
- "flat": a digital logo, lettering or icon with few flat colours and hard edges (including a screenshot of a logo). It gets its backdrop cut and is traced into a vector.
- "drawing": dark ink, pen, marker or pencil on a sheet of paper, photographed or scanned. The paper is lifted away and the ink is traced.
- "photo": a photograph, painting, gradient-heavy or detailed art. It gets sharpened and enlarged.
- "keep": already a large, clean picture with a see-through backdrop. Nothing is done.

"cut" is true when the subject sits on a backdrop that should not print (white box, a wall, a plain or busy scene behind a single subject). It is false for a full scene meant to print as a rectangle.

"crop" is the box around the art to keep, as [left, top, right, bottom] shares of the width and height from 0 to 1, when the picture has things around the art that should not print: a phone's status bar, buttons, captions, likes, a table edge, other objects. Use null when the whole picture is the art.

"famous" is the name of a well-known brand, team or character mark you can see in the picture, or "" if none.

"say" is one friendly sentence, under 25 words, telling the designer what you see and what will happen. Plain words, no jargon like vector or DPI.

Answer with only this JSON: {"path":"flat|drawing|photo|keep","cut":true|false,"crop":null,"famous":"","say":""}`;

/** The message that goes with the picture. */
export function lookPrompt(facts: PictureFacts): string {
  return `Measured: ${facts.width} x ${facts.height} pixels, ${Math.round(facts.clearEdge * 100)}% of the border see-through, ${Math.round(facts.plainEdge * 100)}% of the border one plain colour, about ${facts.colors} main colours, looks ${Math.round(facts.paper * 100)}% like paper.`;
}
