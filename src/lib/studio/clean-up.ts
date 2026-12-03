import { drawAt, fitPng, loadPixels, naturalSize, pixelsToJpeg, scalePixels } from "@/lib/gfx/canvas";
import type { Pixels } from "@/lib/gfx/effects";
import { clearBounds, cropPixels, inkShare, liftInk, padPixels } from "@/lib/gfx/ink";
import { compressDataUrl } from "@/lib/images";
import { cleanUpArt, cleanUpArtPart, lookAtArt } from "./cleanup-api.ts";
import { minSendSide, planSteps, readFacts, sendLong, sendSize, type CleanPlan, type CleanStep } from "./cleanup-rules.ts";

/**
 * The studio's side of "Clean it up". Measures the picture and shows Claude a small
 * preview; crops it if Claude asked; lifts a drawing off its paper here, for free; then
 * sends the picture, sized for the paid steps, and turns what comes back into a layer the
 * studio can print. A traced logo is drawn big and sharp; a photo keeps as many pixels as
 * the layer limit allows. Client only.
 */

type Refused = { ok: false; kind: "unavailable" | "limit" | "budget" | "failed"; message: string };

export type CleanedUp =
  | { ok: true; src: string; plan: CleanPlan; steps: CleanStep[]; microUsd: number; width: number; height: number }
  | Refused;

/** How big a traced logo is drawn: a 12-inch front at 250 pixels an inch. */
const VECTOR_EDGE = 3000;
/** The most a trace is ever drawn at before trimming, so a phone doesn't run out of memory. */
const VECTOR_MAX_DRAW = 5000;
/** The most characters a sent picture may take: about 2.9 MB once decoded. */
const SEND_CHARS = 3_900_000;

function hasClear(pixels: Pixels): boolean {
  const { data } = pixels;
  for (let at = 3; at < data.length; at += 4 * 7) if (data[at] < 250) return true;
  return false;
}

const DRAWING_FAILED: Refused = {
  ok: false,
  kind: "failed",
  message: "I couldn't find the drawing on that paper. Try a photo with darker lines, closer up.",
};

/**
 * The picture as it will be sent. A logo or a drawing goes as PNG, so the trace sees hard
 * edges; a photo with no see-through parts goes as JPEG. A drawing is lifted off its paper
 * here, and anything the trace would refuse for being too small is enlarged first.
 */
async function prepare(source: string, plan: CleanPlan, steps: readonly CleanStep[]): Promise<string | Refused> {
  const size = await naturalSize(source);
  const sent = sendSize(steps, size);
  const edge = Math.max(sent.width, sent.height);
  let pixels = await loadPixels(source, edge);
  if (plan.path === "drawing") {
    pixels = liftInk(pixels);
    if (inkShare(pixels) < 0.002) return DRAWING_FAILED;
    // Only the ink goes on, not the whole page, so the art fills the print.
    const box = clearBounds(pixels);
    if (box) pixels = cropPixels(pixels, box);
  }
  pixels = reachSide(pixels, steps);
  // The prepared pixels are what is sent, so an enlargement or a border is kept.
  if (!steps.includes("vectorize") && !hasClear(pixels)) return pixelsToJpeg(pixels, SEND_CHARS);
  return fitPng(pixels, SEND_CHARS);
}

/**
 * Enlarged, then if it has to be padded, so every paid step gets a picture as big as it
 * accepts. A long thin logo can't be enlarged far enough without its long side getting too
 * big to send, so it gets a border of its own edge colour instead, which the cut removes.
 */
function reachSide(pixels: Pixels, steps: readonly CleanStep[]): Pixels {
  const need = minSendSide(steps);
  const short = Math.min(pixels.width, pixels.height);
  if (short >= need) return pixels;
  const scale = Math.min(need / short, sendLong(steps) / Math.max(pixels.width, pixels.height));
  const grown = scale > 1 ? scalePixels(pixels, scale) : pixels;
  return padPixels(grown, need);
}

/** The cleaned picture as a data URL, fetched in parts when it was too big for one answer. */
async function collect(done: { image: string | null; parts: { id: string; count: number; mime: string } | null }): Promise<string> {
  if (done.image) return done.image;
  if (!done.parts) throw new Error("The picture service sent nothing back.");
  const pieces: string[] = [];
  for (let index = 0; index < done.parts.count; index += 1) {
    const part = await cleanUpArtPart({ data: { id: done.parts.id, index } });
    pieces.push(part.data);
  }
  return `data:${done.parts.mime};base64,${pieces.join("")}`;
}

/** Turns the service's answer into a layer source the studio can save and print. */
async function toLayer(image: string): Promise<{ src: string; width: number; height: number }> {
  if (image.startsWith("data:image/svg+xml")) {
    // Trimmed to the art, then drawn so the art itself is 3,000 pixels on its long side.
    const probe = await drawAt(image, 1200);
    const box = clearBounds(probe, 0.01);
    if (!box) throw new Error("The traced picture came back empty.");
    const probeLong = Math.max(probe.width, probe.height);
    const artLong = Math.max((box[2] - box[0]) * probe.width, (box[3] - box[1]) * probe.height);
    const drawLong = Math.min(VECTOR_MAX_DRAW, Math.round((VECTOR_EDGE * probeLong) / Math.max(1, artLong)));
    const src = fitPng(cropPixels(await drawAt(image, drawLong), box));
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
  const look = await lookAtArt({ data: { preview: fitPng(await loadPixels(original, 512), 380_000), facts } });
  if (!look.ok) return look;

  // Claude asked to keep only part of it: the steps follow the cropped size, so a crop of a
  // big picture that needs nothing else is still made, and a small part may need enlarging.
  let source = original;
  let steps = look.steps;
  let plan = look.plan;
  if (plan.crop) {
    onStep?.("Trimming the edges");
    const cropped = cropPixels(await loadPixels(original, 4096), plan.crop);
    source = fitPng(cropped, SEND_CHARS);
    // The cut is decided on what the crop kept: a part already see-through all round
    // needs no cut, whatever the border around it was.
    const kept = readFacts(cropPixels(small, plan.crop), cropped);
    if (plan.path !== "drawing" && kept.clearEdge >= 0.9) plan = { ...plan, cut: false };
    steps = planSteps(plan, { width: cropped.width, height: cropped.height, clearEdge: kept.clearEdge });
  }
  if (steps.length === 0) {
    // A crop alone still goes on the layer, so it is fitted to the layer size limit too.
    const layer = source === original ? { src: original, ...size } : await toLayer(source);
    return { ok: true, plan, steps: [], microUsd: 0, ...layer };
  }

  onStep?.(plan.path === "drawing" ? "Lifting it off the paper" : plan.path === "photo" ? "Sharpening it" : "Tracing clean lines");
  const image = await prepare(source, plan, steps);
  if (typeof image !== "string") return image;
  const done = await cleanUpArt({ data: { image, steps } });
  if (!done.ok) return done;
  onStep?.("Putting it on the piece");
  const layer = await toLayer(await collect(done));
  return { ok: true, plan, steps: done.steps, microUsd: done.microUsd, ...layer };
}
