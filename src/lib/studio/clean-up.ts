import { drawAt, fitPng, loadPixels, naturalSize } from "@/lib/gfx/canvas";
import type { Pixels } from "@/lib/gfx/effects";
import { compressDataUrl } from "@/lib/images";
import { cleanUpArt, lookAtArt } from "./cleanup-api.ts";
import { readFacts, sendEdge, type CleanPlan, type CleanStep } from "./cleanup-rules.ts";

/**
 * The studio's side of "Clean it up". Measures the picture and shows Claude a small
 * preview; then sends the picture, sized for the steps Claude chose, and turns what comes
 * back into a layer the studio can print. A traced logo is drawn big and sharp; a photo
 * keeps as many pixels as the layer limit allows. Client only.
 */

type Refused = { ok: false; kind: "unavailable" | "limit" | "budget" | "failed"; message: string };

export type CleanedUp =
  | { ok: true; src: string; plan: CleanPlan; steps: CleanStep[]; microUsd: number; width: number; height: number }
  | Refused;

/** How big a traced logo is drawn: a 12-inch front at 250 pixels an inch. */
const VECTOR_EDGE = 3000;
/** The most characters a sent picture may take: about 2.9 MB once decoded. */
const SEND_CHARS = 3_900_000;

function hasClear(pixels: Pixels): boolean {
  const { data } = pixels;
  for (let at = 3; at < data.length; at += 4 * 7) if (data[at] < 250) return true;
  return false;
}

/**
 * The picture at the size the steps want. A logo goes as PNG, so the trace sees hard
 * edges; a photo with no see-through parts goes as JPEG.
 */
async function sized(original: string, steps: readonly CleanStep[], alpha: boolean): Promise<string> {
  const edge = sendEdge(steps);
  const logo = steps.includes("vectorize");
  if (!logo && !alpha) return compressDataUrl(original, edge, 0.92);
  return fitPng(await loadPixels(original, edge), SEND_CHARS);
}

/** Turns the service's answer into a layer source the studio can save and print. */
async function toLayer(image: string): Promise<{ src: string; width: number; height: number }> {
  if (image.startsWith("data:image/svg+xml")) {
    const src = fitPng(await drawAt(image, VECTOR_EDGE));
    return { src, ...(await naturalSize(src)) };
  }
  const pixels = await loadPixels(image, 4096);
  const src = hasClear(pixels) ? fitPng(pixels) : await compressDataUrl(image, 4096, 0.92);
  return { src, ...(await naturalSize(src)) };
}

/** Claude's look, then the paid steps. `onStep` hears what is happening, for the button. */
export async function cleanUpLayer(original: string, onStep?: (words: string) => void): Promise<CleanedUp> {
  onStep?.("Looking at it");
  const size = await naturalSize(original);
  const small = await loadPixels(original, 600);
  const facts = readFacts(small, size);
  const alpha = hasClear(small);
  const look = await lookAtArt({ data: { preview: fitPng(await loadPixels(original, 512), 380_000), facts } });
  if (!look.ok) return look;
  if (look.steps.length === 0) {
    return { ok: true, src: original, plan: look.plan, steps: [], microUsd: 0, ...size };
  }
  onStep?.(look.plan.path === "flat" ? "Tracing clean lines" : "Sharpening it");
  const image = await sized(original, look.steps, alpha);
  const done = await cleanUpArt({ data: { image, steps: look.steps } });
  if (!done.ok) return done;
  onStep?.("Putting it on the piece");
  const layer = await toLayer(done.image);
  return { ok: true, plan: look.plan, steps: done.steps, microUsd: done.microUsd, ...layer };
}
