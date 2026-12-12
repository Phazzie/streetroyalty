/**
 * The design check: what will print or read badly, said plainly, each with one tap that
 * fixes it. These rules are free and always run. Claude's look (look-over.ts) adds what
 * only an eye can catch, on top of them.
 *
 * A fix is a list of chat edits, so it lands through the studio's one door for AI edits
 * and comes off with one undo.
 */
import { contrastRatio } from "../contrast.ts";
import type { AreaSeam } from "../gfx/garments/seams.ts";
import type { DesignLayer, PrintArea } from "../pod/types.ts";
import { inksFor, type ChatOp } from "./chat.ts";
import { shownLayers } from "./layers.ts";
import { layerName, shapeBorderInk, shapeBorderWidth, shapeBox, shapeOutlineWidth } from "./shapes.ts";
import { clashPairs } from "./print-spots.ts";
import { MAX_LAYERS } from "./validate.ts";
import {
  effectiveDpi,
  FAIL_CONTRAST,
  layerReach,
  textFit,
  WARN_CONTRAST,
  type CheckLevel,
  type ImageFacts,
} from "./preflight.ts";

export type IssueKind =
  | "empty"
  | "clash"
  | "contrast"
  | "tiny-words"
  | "thin-line"
  | "blurry"
  | "seam"
  | "clip"
  | "off-centre"
  | "eye";

export type IssueFix = { label: string; ops: ChatOp[] };

export type DesignIssue = {
  id: string;
  kind: IssueKind;
  level: "warn" | "fail";
  /** The spot it is on. */
  spot: string;
  layer?: string;
  /** A few words, such as "Words disappear". */
  title: string;
  /** One plain sentence on what will happen. */
  say: string;
  fix?: IssueFix;
  /** "rules" for the free checks, "claude" for what Claude saw. */
  by: "rules" | "claude";
};

export type SpotToCheck = {
  placement: string;
  title: string;
  layers: DesignLayer[];
  area: PrintArea;
  /** Seams and zips inside this spot's print area. */
  seams: AreaSeam[];
  /** Spots the printer prints only one of, with this one. Absent means none. */
  conflicts?: readonly string[];
};

export type CheckInput = {
  spots: SpotToCheck[];
  garmentHex: string;
  images: ImageFacts[];
  /** The garment's drawing shape, such as "hoodie", for naming a seam. */
  shape: string;
};

/** Letters shorter than this read badly from a few steps away. */
export const SMALL_LETTER_IN = 0.3;
/** Letters shorter than this fill in and blur on the press. */
export const TINY_LETTER_IN = 0.15;
/** A plain line squeezed past this is letters too thin to read. */
const THIN_SQUEEZE = 0.5;
/** Letters a fix aims for. */
const GOOD_LETTER_IN = 0.45;
/**
 * Lines thinner than this break up on the press. Printful's design guide
 * (https://www.printful.com/printful-design-guide) asks for DTG lines "at least 5 px thick"
 * in files of 150 DPI, which is 1/30 inch. Kept in inches so it stays put if the print
 * file's DPI goes up.
 */
export const THIN_LINE_IN = 5 / 150;
/** Off centre by more than this share of the width looks crooked. */
const OFF_CENTRE = 0.05;
/** Room kept between art and a seam, or the edge, as a share of the area. */
const CLEAR = 0.02;

const round = (value: number) => Math.round(value * 1000) / 1000;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const inches = (value: number) => {
  const tenth = Math.round(value * 10) / 10;
  return `${tenth} inch${tenth === 1 ? "" : "es"}`;
};
const quote = (text: string) => `"${text.length > 24 ? `${text.slice(0, 23)}…` : text}"`;

function describe(layer: DesignLayer): string {
  if (layer.type === "shape") return `The ${layerName(layer).toLowerCase()}`;
  return layer.type === "text" ? quote(layer.text) : "The picture";
}

type Box = { left: number; right: number; top: number; bottom: number };

function boxOf(layer: DesignLayer, area: PrintArea, image?: ImageFacts): Box {
  const reach = layerReach(layer, area, image);
  return { left: layer.x - reach.x, right: layer.x + reach.x, top: layer.y - reach.y, bottom: layer.y + reach.y };
}

/** Moves and, if it must, shrinks a layer so its box sits inside `room`. */
function fitInto(layer: DesignLayer, area: PrintArea, room: Box, image?: ImageFacts) {
  const roomW = Math.max(0.01, room.right - room.left);
  const roomH = Math.max(0.01, room.bottom - room.top);
  // Words squeezed to the area's width don't shrink in step with their scale, so measure
  // again at each smaller size until the box really fits.
  let scale = layer.scale;
  let reach = layerReach(layer, area, image);
  for (let tries = 0; tries < 12; tries += 1) {
    const ratio = Math.min(roomW / Math.max(0.001, 2 * reach.x), roomH / Math.max(0.001, 2 * reach.y));
    if (ratio >= 1 || scale <= 0.15) break;
    scale = Math.max(0.15, Math.floor(scale * Math.min(ratio, 0.98) * 1000) / 1000);
    reach = layerReach({ ...layer, scale } as DesignLayer, area, image);
  }
  const rx = Math.min(reach.x, roomW / 2);
  const ry = Math.min(reach.y, roomH / 2);
  return {
    x: round(clamp(layer.x, room.left + rx, room.right - rx)),
    y: round(clamp(layer.y, room.top + ry, room.bottom - ry)),
    scale,
    shrink: scale / layer.scale,
  };
}

/* ------------------------------------------------------------------ rules */

function contrastIssue(layer: DesignLayer, spot: SpotToCheck, garmentHex: string): DesignIssue | null {
  if (layer.type !== "text") return null;
  const ratio = contrastRatio(layer.color, garmentHex);
  if (ratio >= WARN_CONTRAST) return null;
  const ink = inksFor(garmentHex).main;
  const light = ink.toLowerCase() === "#ffffff";
  return {
    id: `contrast:${spot.placement}:${layer.id}`,
    kind: "contrast",
    level: ratio < FAIL_CONTRAST ? "fail" : "warn",
    spot: spot.placement,
    layer: layer.id,
    title: "Words disappear",
    say: `${quote(layer.text)} is too close to the shirt's colour (${Math.round(ratio * 10) / 10} to 1). From across the street it vanishes.`,
    fix: { label: light ? "Make it white" : "Make it black", ops: [{ op: "edit", layer: layer.id, color: ink }] },
    by: "rules",
  };
}

/** The same words split into two lines at the space nearest the middle. */
function splitWords(text: string): [string, string] | null {
  const words = text.trim().split(/\s+/);
  if (words.length < 2) return null;
  let best = 1;
  let bestGap = Infinity;
  for (let cut = 1; cut < words.length; cut += 1) {
    const gap = Math.abs(words.slice(0, cut).join(" ").length - words.slice(cut).join(" ").length);
    if (gap < bestGap) {
      best = cut;
      bestGap = gap;
    }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

/**
 * Where two lines go: each at the size that fits without squeezing (never bigger than
 * it was), a line and a quarter apart, moved together so both stay inside the area.
 * Null when the pair can't fit.
 */
function splitPlan(
  layer: Extract<DesignLayer, { type: "text" }>,
  halves: [string, string],
  area: PrintArea,
): { scale: number; y1: number; y2: number } | null {
  let scale = layer.scale;
  for (const half of halves) scale = Math.min(scale, layer.scale * textFit({ ...layer, text: half }, area).squeeze);
  scale = Math.max(0.15, round(scale));
  const lineIn = Math.max(...halves.map((half) => textFit({ ...layer, text: half, scale }, area).heightIn));
  const tall = Math.max(0.01, area.heightIn);
  const step = (lineIn * 1.25) / tall;
  // From the pair's middle to the far edge of either line's ink, plus a little room.
  const reach = step / 2 + lineIn / 2 / tall + CLEAR;
  if (reach * 2 > 1) return null;
  const middle = clamp(layer.y, reach, 1 - reach);
  return { scale, y1: round(middle - step / 2), y2: round(middle + step / 2) };
}

function smallWordsIssue(layer: DesignLayer, spot: SpotToCheck): DesignIssue | null {
  if (layer.type !== "text") return null;
  const { area } = spot;
  const fit = textFit(layer, area);
  const thin = fit.squeeze < THIN_SQUEEZE;
  if (fit.letterIn >= SMALL_LETTER_IN && !thin) return null;
  const base = {
    id: `tiny-words:${spot.placement}:${layer.id}`,
    kind: "tiny-words" as const,
    level: (fit.letterIn < TINY_LETTER_IN ? "fail" : "warn") as "fail" | "warn",
    spot: spot.placement,
    layer: layer.id,
    by: "rules" as const,
  };
  const halves = splitWords(layer.text);
  const squeezedSay = `${quote(layer.text)} is squeezed to ${Math.round(fit.squeeze * 100)}% of its width to fit, so the letters print thin and crowded.`;
  const smallSay = `${quote(layer.text)} prints only ${inches(fit.letterIn)} tall. Nobody reads that from more than a step away.`;
  // Too many words for one line: two lines get far bigger letters than one squeezed line.
  // The second line is a new layer, so it needs room under the layer limit.
  // A turned line would need its second line moved across the turn, so turned words get the plain fixes.
  const upright = Math.abs(((((layer.rotation ?? 0) % 180) + 270) % 180) - 90) <= 10;
  const split = halves && upright && spot.layers.length < MAX_LAYERS ? splitPlan(layer, halves, area) : null;
  if (halves && split && (thin || fit.widthIn >= area.widthIn * 0.85)) {
    const [first, second] = halves;
    const { scale, y1, y2 } = split;
    const { id: _id, type: _type, text: _text, x, rotation, ...look } = layer;
    return {
      ...base,
      title: thin ? "Words squeezed thin" : "Words too small",
      say: thin ? squeezedSay : smallSay,
      fix: {
        label: "Break it onto two lines",
        ops: [
          { op: "edit", layer: layer.id, text: first, y: y1, scale },
          { op: "add_text", spot: spot.placement, text: second, ...look, x, y: y2, scale, rotation },
        ],
      },
    };
  }
  // One word squeezed thin: smaller, so it fits at its own shape.
  if (thin) {
    const scale = Math.max(0.15, round(layer.scale * fit.squeeze));
    return {
      ...base,
      title: "Words squeezed thin",
      say: squeezedSay,
      fix: { label: "Unsqueeze it", ops: [{ op: "edit", layer: layer.id, scale }] },
    };
  }
  // Otherwise, bigger: as big as it gets toward the size that reads, still fitting the area.
  let scale = layer.scale;
  for (let next = layer.scale; next <= 3 + 1e-9; next = Math.round((next + 0.05) * 100) / 100) {
    const tried = textFit({ ...layer, scale: next }, area);
    if (tried.squeeze < Math.max(THIN_SQUEEZE, fit.squeeze)) break;
    scale = next;
    if (tried.letterIn >= GOOD_LETTER_IN) break;
  }
  const grown = { ...layer, scale };
  const reach = layerReach(grown, area);
  const y = round(clamp(layer.y, reach.y + CLEAR, 1 - reach.y - CLEAR));
  const grownIn = textFit(grown, area).letterIn;
  return {
    ...base,
    title: "Words too small",
    say: smallSay,
    fix:
      grownIn > fit.letterIn * 1.15
        ? { label: `Make it ${inches(grownIn)} tall`, ops: [{ op: "edit", layer: layer.id, scale: round(scale), y }] }
        : undefined,
  };
}

/**
 * The thinnest stroke a shape prints, in inches, and what it is: a line's own thickness,
 * an outline, or the half of a sticker border that shows outside the fill. Null when the
 * shape has none (a solid star, say).
 */
function thinnestStroke(layer: Extract<DesignLayer, { type: "shape" }>, area: PrintArea) {
  const { w, h } = shapeBox(layer, Math.max(0.01, area.widthIn));
  const strokes: { inches: number; what: "line" | "outline" | "border" }[] = [];
  if (layer.shape === "line") strokes.push({ inches: Math.min(w, h), what: "line" });
  else if (layer.outline === true) strokes.push({ inches: shapeOutlineWidth(w, h), what: "outline" });
  if (shapeBorderInk(layer)) strokes.push({ inches: shapeBorderWidth(w, h) / 2, what: "border" });
  return strokes.sort((a, b) => a.inches - b.inches)[0] ?? null;
}

function thinLineIssue(layer: DesignLayer, spot: SpotToCheck): DesignIssue | null {
  if (layer.type !== "shape") return null;
  const thinnest = thinnestStroke(layer, spot.area);
  if (!thinnest || thinnest.inches >= THIN_LINE_IN) return null;
  // Two decimals: the check's own inches() would round this to "0 inches".
  const hundredths = Math.round(thinnest.inches * 100) / 100;
  const size = hundredths < 0.01 ? "under 0.01 inches" : `only ${hundredths.toFixed(2)} inches`;
  const name = describe(layer);
  const say =
    thinnest.what === "border"
      ? `${name}'s sticker border shows ${size}.`
      : thinnest.what === "outline"
        ? `${name}'s outline prints ${size} thick.`
        : `${name} prints ${size} thick.`;
  // Every stroke grows with the size, so aim a quarter past the floor and round up. No fix
  // when that size can't fit the area: the clip fix would only shrink it back. The bigger
  // shape is nudged inside the clip check's room, so a shape near an edge isn't cut off.
  const scale = Math.ceil(((layer.scale * THIN_LINE_IN * 1.25) / Math.max(1e-6, thinnest.inches)) * 100) / 100;
  const reach = layerReach({ ...layer, scale }, spot.area);
  const edge = CLEAR / 2;
  const fits = scale <= 3 && reach.x <= 0.5 - edge && reach.y <= 0.5 - edge;
  const x = round(clamp(layer.x, reach.x + edge, 1 - reach.x - edge));
  const y = round(clamp(layer.y, reach.y + edge, 1 - reach.y - edge));
  const moved = { ...(x !== layer.x ? { x } : {}), ...(y !== layer.y ? { y } : {}) };
  return {
    id: `thin-line:${spot.placement}:${layer.id}`,
    kind: "thin-line",
    level: "warn",
    spot: spot.placement,
    layer: layer.id,
    title: "Line too thin to print",
    say: `${say} Lines that thin break up on the press.`,
    fix: fits ? { label: "Make it thicker", ops: [{ op: "edit", layer: layer.id, scale, ...moved }] } : undefined,
    by: "rules",
  };
}

function blurryIssue(layer: DesignLayer, spot: SpotToCheck, facts?: ImageFacts): DesignIssue | null {
  if (layer.type !== "image") return null;
  // A picture whose size can't be read hasn't been checked, so it never passes as clean.
  if (!facts || facts.widthPx <= 0) {
    return {
      id: `blurry:${spot.placement}:${layer.id}`,
      kind: "blurry",
      level: "warn",
      spot: spot.placement,
      layer: layer.id,
      title: "Sharpness not checked",
      say: "The studio couldn't measure this picture yet, so it can't tell how sharp it will print.",
      by: "rules",
    };
  }
  const { area } = spot;
  const want = area.dpi && area.dpi > 0 ? area.dpi : 150;
  const dpi = effectiveDpi(facts, layer, area);
  if (dpi >= want) return null;
  const sharpIn = facts.widthPx / want;
  const scale = sharpIn / (0.52 * Math.max(0.5, area.widthIn));
  const nowIn = 0.52 * layer.scale * area.widthIn;
  return {
    id: `blurry:${spot.placement}:${layer.id}`,
    kind: "blurry",
    level: dpi < want * 0.6 ? "fail" : "warn",
    spot: spot.placement,
    layer: layer.id,
    title: "Picture will print blurry",
    say:
      `At ${inches(nowIn)} wide the picture has ${dpi} dots an inch; the printer wants ${want}. It will look soft.` +
      (scale >= 0.3 ? "" : " Clean it up can sharpen it."),
    fix:
      scale >= 0.3
        ? { label: `Shrink to ${inches(sharpIn)} wide`, ops: [{ op: "edit", layer: layer.id, scale: round(scale) }] }
        : undefined,
    by: "rules",
  };
}

function seamName(seam: AreaSeam, shape: string): string {
  if (seam.kind === "over") return "the zip";
  const ys = seam.points.map((point) => point[1]);
  const flat = Math.max(...ys) - Math.min(...ys) < 0.05;
  return flat && /hood/i.test(shape) ? "the pocket seam" : "a seam";
}

function seamIssue(layer: DesignLayer, spot: SpotToCheck, shape: string, image?: ImageFacts): DesignIssue | null {
  const box = boxOf(layer, spot.area, image);
  const inner = { left: box.left + 0.01, right: box.right - 0.01, top: box.top + 0.01, bottom: box.bottom - 0.01 };
  const hit = spot.seams.filter((seam) =>
    seam.points.some(([x, y]) => x > inner.left && x < inner.right && y > inner.top && y < inner.bottom),
  );
  if (hit.length === 0) return null;
  const points = hit.flatMap((seam) => seam.points);
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const seamBox = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  // The open rooms either side of the seam: above, below, left and right of it.
  const rooms: Box[] = [
    { left: CLEAR, right: 1 - CLEAR, top: CLEAR, bottom: seamBox.top - CLEAR },
    { left: CLEAR, right: 1 - CLEAR, top: seamBox.bottom + CLEAR, bottom: 1 - CLEAR },
    { left: CLEAR, right: seamBox.left - CLEAR, top: CLEAR, bottom: 1 - CLEAR },
    { left: seamBox.right + CLEAR, right: 1 - CLEAR, top: CLEAR, bottom: 1 - CLEAR },
  ].filter((room) => room.right - room.left > 0.15 && room.bottom - room.top > 0.15);
  const name = seamName(hit[0]!, shape);
  const base = {
    id: `seam:${spot.placement}:${layer.id}`,
    kind: "seam" as const,
    level: (hit.some((seam) => seam.kind === "over") ? "fail" : "warn") as "fail" | "warn",
    spot: spot.placement,
    layer: layer.id,
    title: name === "the zip" ? "Art runs over the zip" : "Art runs over a seam",
    say: `${describe(layer)} crosses ${name}. Ink breaks up where the cloth is sewn${name === "the zip" ? ", and nothing prints on a zip" : ""}.`,
    by: "rules" as const,
  };
  // The room it keeps the most of its size in, then the one its middle already sits in.
  const best = rooms
    .map((room) => ({ room, fit: fitInto(layer, spot.area, room, image) }))
    .sort((a, b) => {
      const gain = b.fit.shrink - a.fit.shrink;
      if (Math.abs(gain) > 0.05) return gain;
      const holds = (room: Box) => Number(layer.x >= room.left && layer.x <= room.right && layer.y >= room.top && layer.y <= room.bottom);
      return holds(b.room) - holds(a.room);
    })[0];
  if (!best || best.fit.shrink < 0.35) return base;
  const above = best.room.bottom <= seamBox.top;
  const below = best.room.top >= seamBox.bottom;
  const short = name === "the pocket seam" ? "the pocket" : name === "the zip" ? "the zip" : "the seam";
  const where = above ? `above ${short}` : below ? `below ${short}` : `clear of ${short}`;
  return {
    ...base,
    fix: {
      label: `Move it ${where}`,
      ops: [{ op: "edit", layer: layer.id, x: best.fit.x, y: best.fit.y, scale: best.fit.scale }],
    },
  };
}

function clipIssue(layer: DesignLayer, spot: SpotToCheck, image?: ImageFacts): DesignIssue | null {
  const box = boxOf(layer, spot.area, image);
  const grace = 0.005;
  if (box.left >= -grace && box.right <= 1 + grace && box.top >= -grace && box.bottom <= 1 + grace) return null;
  const fit = fitInto(layer, spot.area, { left: 0.01, right: 0.99, top: 0.01, bottom: 0.99 }, image);
  return {
    id: `clip:${spot.placement}:${layer.id}`,
    kind: "clip",
    level: "warn",
    spot: spot.placement,
    layer: layer.id,
    title: "Gets cut off",
    say: `${describe(layer)} runs past the edge of the print area, and the printer cuts off whatever is outside it.`,
    fix: {
      label: "Pull it inside",
      ops: [{ op: "edit", layer: layer.id, x: fit.x, y: fit.y, scale: fit.scale }],
    },
    by: "rules",
  };
}

function offCentreIssue(spot: SpotToCheck, facts: Map<string, ImageFacts>): DesignIssue | null {
  if (spot.layers.length === 0) return null;
  const boxes = spot.layers.map((layer) => boxOf(layer, spot.area, facts.get(layer.id)));
  const left = Math.min(...boxes.map((box) => box.left));
  const right = Math.max(...boxes.map((box) => box.right));
  const top = Math.min(...boxes.map((box) => box.top));
  const middle = (left + right) / 2;
  const off = middle - 0.5;
  if (Math.abs(off) <= OFF_CENTRE) return null;
  // A small mark high and well to one side is a chest hit, put there on purpose.
  if (right - left <= 0.45 && Math.abs(off) >= 0.2 && top <= 0.35) return null;
  return {
    id: `off-centre:${spot.placement}`,
    kind: "off-centre",
    level: "warn",
    spot: spot.placement,
    title: "Not centred",
    say: `The design sits ${inches(Math.abs(off) * spot.area.widthIn)} ${off < 0 ? "left" : "right"} of centre, so it will look crooked when it's worn.`,
    fix: {
      label: "Centre it",
      ops: spot.layers.map((layer) => ({ op: "edit" as const, layer: layer.id, x: round(clamp(layer.x - off, 0, 1)) })),
    },
    by: "rules",
  };
}

const ORDER: IssueKind[] = ["empty", "clash", "contrast", "seam", "blurry", "tiny-words", "thin-line", "clip", "off-centre", "eye"];

/** Every problem the free checks find, worst first. */
export function designIssues(input: CheckInput): DesignIssue[] {
  const facts = new Map(input.images.map((item) => [item.layerId, item]));
  const issues: DesignIssue[] = [];
  if (input.spots.every((spot) => shownLayers(spot).length === 0)) {
    return [
      {
        id: "empty",
        kind: "empty",
        level: "fail",
        spot: input.spots[0]?.placement ?? "",
        title: "Nothing to print",
        say: "Add words or a picture first.",
        by: "rules",
      },
    ];
  }
  // Printful prints only one spot of some pairs (the back or the outside label). The later
  // spot of each pair gets the issue, and the fix clears it.
  const printed = input.spots.filter((spot) => shownLayers(spot).length > 0).map((spot) => spot.placement);
  for (const [earlier, later] of clashPairs(input.spots, printed)) {
    const title = (key: string) => input.spots.find((spot) => spot.placement === key)?.title ?? key;
    issues.push({
      id: `clash:${earlier}:${later}`,
      kind: "clash",
      level: "fail",
      spot: later,
      title: "Can't print both",
      say: `Printful prints the ${title(earlier)} or the ${title(later)}, not both on one piece.`,
      fix: { label: `Clear ${title(later)}`, ops: [{ op: "clear", spot: later }] },
      by: "rules",
    });
  }
  for (const spot of input.spots) {
    for (const layer of shownLayers(spot)) {
      const image = facts.get(layer.id);
      for (const issue of [
        contrastIssue(layer, spot, input.garmentHex),
        smallWordsIssue(layer, spot),
        thinLineIssue(layer, spot),
        blurryIssue(layer, spot, image),
        seamIssue(layer, spot, input.shape, image),
        clipIssue(layer, spot, image),
      ]) {
        if (issue) issues.push(issue);
      }
    }
    const crooked = offCentreIssue({ ...spot, layers: shownLayers(spot) }, facts);
    if (crooked) issues.push(crooked);
  }
  return sortIssues(issues);
}

export function sortIssues(issues: DesignIssue[]): DesignIssue[] {
  return [...issues].sort(
    (a, b) =>
      Number(b.level === "fail") - Number(a.level === "fail") || ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind),
  );
}

/** Fail when anything fails, warn when anything warns, pass when the list is empty. */
export function issuesVerdict(issues: DesignIssue[]): CheckLevel {
  if (issues.some((issue) => issue.level === "fail")) return "fail";
  return issues.length > 0 ? "warn" : "pass";
}

/** The line above the list: how the piece will print, in one breath. */
export function verdictLine(verdict: CheckLevel, count: number): string {
  if (verdict === "pass") return "Clean. It prints the way it looks.";
  if (verdict === "fail") return "Something here won't survive the press. One tap fixes most of it.";
  return count === 1 ? "One thing to look at before it goes up." : `${count} things to look at before it goes up.`;
}
