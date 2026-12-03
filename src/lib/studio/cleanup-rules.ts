import type { Pixels } from "../gfx/effects.ts";

/**
 * The rules behind "Clean it up": what a picture looks like, which of the three
 * clean-up paths suits it, and what each path costs. Pure, so it can be tested
 * without a browser, a key or a request, and shared by the studio and the server.
 */

/**
 * - flat: a logo or lettering with few colours and hard edges. Cut the backdrop, then
 *   trace it into a vector, which prints sharp at any size.
 * - photo: a photo, painting or anything with soft shading. Sharpen and enlarge it, and
 *   cut the backdrop only if it is a plain one.
 * - keep: already a big picture with a see-through backdrop. Nothing to do.
 */
export type CleanPath = "flat" | "photo" | "keep";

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
  };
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
  if (path !== "flat" && path !== "photo" && path !== "keep") return null;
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
  return {
    path,
    cut: path === "keep" || seeThrough ? false : parsed.cut === true,
    say: say || rulesPlan(facts).say,
    famous: /^(none|no|n\/a|null)$/i.test(famous) ? "" : famous,
    by: "claude",
  };
}

/**
 * The paid steps a plan takes, in order. A photo is enlarged before its backdrop is cut,
 * because enlarging fills see-through parts with white; a logo loses its backdrop before
 * it is traced, or the trace keeps the backdrop as a shape. A photo already big enough
 * to print sharp is not enlarged.
 */
export function planSteps(
  plan: Pick<CleanPlan, "path" | "cut">,
  facts?: Pick<PictureFacts, "width" | "height"> & Partial<Pick<PictureFacts, "clearEdge">>,
): CleanStep[] {
  if (plan.path === "keep") return [];
  if (plan.path === "flat") return plan.cut ? ["removeBackground", "vectorize"] : ["vectorize"];
  const big = facts ? Math.max(facts.width, facts.height) >= SHARP_LONG_SIDE : false;
  if (big) return plan.cut ? ["removeBackground"] : [];
  // Enlarging fills see-through parts with white, so a picture already cut out is cut again after.
  const cutOut = (facts?.clearEdge ?? 0) >= 0.5;
  return plan.cut || cutOut ? ["crispUpscale", "removeBackground"] : ["crispUpscale"];
}

/** The step lists a client may ask for. Anything else is refused. */
export const ALLOWED_STEPS: readonly (readonly CleanStep[])[] = [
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

/**
 * How big, on its long side, to send a picture for these steps. Enlarging makes it four
 * times bigger, so a picture going to be enlarged is sent small enough that the result
 * still fits in one answer: 720 becomes 2,880 pixels, a 12-inch front at 240 an inch.
 */
export function sendEdge(steps: readonly CleanStep[]): number {
  return steps.includes("crispUpscale") ? 720 : 2048;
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
- "flat": a logo, lettering, icon or simple drawing with few flat colours and hard edges (including a phone photo of a simple drawing on paper, or a screenshot of words). It gets its backdrop cut and is traced into a vector.
- "photo": a photograph, painting, gradient-heavy or detailed art. It gets sharpened and enlarged.
- "keep": already a large, clean picture with a see-through backdrop. Nothing is done.

"cut" is true when the subject sits on a backdrop that should not print (white box, paper, a wall, a plain or busy scene behind a single subject). It is false for a full scene meant to print as a rectangle.

"famous" is the name of a well-known brand, team or character mark you can see in the picture, or "" if none.

"say" is one friendly sentence, under 25 words, telling the designer what you see and what will happen. Plain words, no jargon like vector or DPI.

Answer with only this JSON: {"path":"flat|photo|keep","cut":true|false,"famous":"","say":""}`;

/** The message that goes with the picture. */
export function lookPrompt(facts: PictureFacts): string {
  return `Measured: ${facts.width} x ${facts.height} pixels, ${Math.round(facts.clearEdge * 100)}% of the border see-through, ${Math.round(facts.plainEdge * 100)}% of the border one plain colour, about ${facts.colors} main colours.`;
}
