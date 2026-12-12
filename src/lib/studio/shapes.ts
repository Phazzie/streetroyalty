/**
 * Shape layers: the one geometry the stage, the print file, rack cards and practice
 * mockups all draw from, so they can't drift. Not garment shapes (that is gfx/garments).
 * No canvas or DOM here: the outline is a list of path commands, replayed by
 * `traceShape` on a canvas and written out by `toSvgPath` for SVG.
 */
import { ink } from "./inks.ts";
import type { DesignLayer } from "./layers.ts";
import { oneLine } from "../text/layout.ts";

export const SHAPE_KINDS = ["rect", "circle", "line", "star", "badge"] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export type ShapeLayer = Extract<DesignLayer, { type: "shape" }>;

export const SHAPE_NAMES: Record<ShapeKind, string> = {
  rect: "Rectangle",
  circle: "Circle",
  line: "Line",
  star: "Star",
  badge: "Badge",
};

/** Shape width as a share of the print area's width, at scale 1. Pictures use 0.52. */
export const SHAPE_SHARE = 0.4;

/** Width over height, per kind. Star and badge are always square. */
export const SHAPE_STRETCH: Partial<Record<ShapeKind, { min: number; max: number; fallback: number }>> = {
  rect: { min: 0.25, max: 4, fallback: 1.6 },
  circle: { min: 0.25, max: 4, fallback: 1 },
  // Long enough for a thin rule across a chest; the print check's thin-line rule guards the thin end.
  line: { min: 4, max: 120, fallback: 12 },
};

/** Rectangle corners, as a share of the short side. */
const RECT_CORNER = 0.08;
const STAR_POINTS = 5;
/** Inner radius of the star over its outer radius. */
const STAR_INNER = 0.45;
const BADGE_SCALLOPS = 16;
/** Where the badge's scallops dip, as a share of its outer radius. */
const BADGE_INNER = 0.9;
/** Outline-only stroke, as a share of the short side. Inset, so it never grows the box. */
export const SHAPE_OUTLINE = 0.1;
/** Sticker border, as a share of the mean of width and height, centred on the edge. */
export const SHAPE_BORDER = 0.1;
/** A border never runs wider than half the short side, so a long line stays a line. */
const BORDER_MAX = 0.5;

const HOT_PINK = ink("Hot pink");
const HEX = /^#[0-9a-f]{6}$/i;

/** Bezier handle length for a quarter circle, as a share of its radius. */
const KAPPA = 0.5522847498;

export type ShapeCommand =
  | { op: "M" | "L"; x: number; y: number }
  | { op: "Q"; cx: number; cy: number; x: number; y: number }
  | { op: "C"; c1x: number; c1y: number; c2x: number; c2y: number; x: number; y: number }
  | { op: "Z" };

export function isShapeKind(value: unknown): value is ShapeKind {
  return (SHAPE_KINDS as readonly unknown[]).includes(value);
}

/**
 * A shape's colour, as stored. Any 6-digit hex is kept (lowercase), so reading a saved
 * piece never repaints it; anything else becomes Hot pink. The ink pickers are what limit
 * a designer to the studio's inks.
 */
export function shapeInk(value: unknown): string {
  return shapeHex(value) ?? HOT_PINK;
}

/** A 6-digit hex in lowercase, or null. Stored rows are not trusted. */
export function shapeHex(value: unknown): string | null {
  const raw = typeof value === "string" ? value.trim() : "";
  return HEX.test(raw) ? raw.toLowerCase() : null;
}

function finite(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (value == null || value === "" || !Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** Scale with the same limits as `parseLayers`. Anything that is not a number is 1. */
export function shapeScale(value: unknown): number {
  return finite(value, 1, 0.15, 3);
}

/** Width over height for a kind, clamped to its limits; the kind's own when not a number. */
export function shapeStretch(kind: ShapeKind, value: unknown): number {
  const limits = SHAPE_STRETCH[kind];
  if (!limits) return 1;
  return finite(value, limits.fallback, limits.min, limits.max);
}

/**
 * The shape's box before turning, in the unit of `areaWidth` (pixels or inches), without
 * any sticker border.
 */
export function shapeBox(
  layer: Pick<ShapeLayer, "shape" | "scale" | "stretch">,
  areaWidth: number,
): { w: number; h: number } {
  const w = Math.max(0, areaWidth) * SHAPE_SHARE * shapeScale(layer.scale);
  const kind = isShapeKind(layer.shape) ? layer.shape : "rect";
  return { w, h: w / shapeStretch(kind, layer.stretch) };
}

/** Sticker border width for a box: centred on the edge, so half of it shows outside. */
export function shapeBorderWidth(w: number, h: number): number {
  return Math.min(SHAPE_BORDER * ((w + h) / 2), BORDER_MAX * Math.min(w, h));
}

/** Outline-only stroke width for a box. */
export function shapeOutlineWidth(w: number, h: number): number {
  return SHAPE_OUTLINE * Math.min(w, h);
}

/** The border a layer really prints: none with an outline, none without a valid colour. */
export function shapeBorderInk(layer: Pick<ShapeLayer, "outline" | "stroke" | "shape">): string | null {
  if (layer.outline === true && layer.shape !== "line") return null;
  return shapeHex(layer.stroke);
}

/** Everything a shape inks, border included, before turning. The stage box and the print check use this. */
export function shapeExtent(
  layer: Pick<ShapeLayer, "shape" | "scale" | "stretch" | "outline" | "stroke">,
  areaWidth: number,
): { w: number; h: number } {
  const box = shapeBox(layer, areaWidth);
  const border = shapeBorderInk(layer) ? shapeBorderWidth(box.w, box.h) : 0;
  return { w: box.w + border, h: box.h + border };
}

/** A rounded rectangle centred on 0,0, its corners quarter circles of radius `r`. */
function roundedRect(w: number, h: number, r: number): ShapeCommand[] {
  const x = w / 2;
  const y = h / 2;
  const k = r * (1 - KAPPA);
  return [
    { op: "M", x: -x + r, y: -y },
    { op: "L", x: x - r, y: -y },
    { op: "C", c1x: x - k, c1y: -y, c2x: x, c2y: -y + k, x, y: -y + r },
    { op: "L", x, y: y - r },
    { op: "C", c1x: x, c1y: y - k, c2x: x - k, c2y: y, x: x - r, y },
    { op: "L", x: -x + r, y },
    { op: "C", c1x: -x + k, c1y: y, c2x: -x, c2y: y - k, x: -x, y: y - r },
    { op: "L", x: -x, y: -y + r },
    { op: "C", c1x: -x, c1y: -y + k, c2x: -x + k, c2y: -y, x: -x + r, y: -y },
    { op: "Z" },
  ];
}

function ellipse(w: number, h: number): ShapeCommand[] {
  const x = w / 2;
  const y = h / 2;
  const kx = x * KAPPA;
  const ky = y * KAPPA;
  return [
    { op: "M", x: 0, y: -y },
    { op: "C", c1x: kx, c1y: -y, c2x: x, c2y: -ky, x, y: 0 },
    { op: "C", c1x: x, c1y: ky, c2x: kx, c2y: y, x: 0, y },
    { op: "C", c1x: -kx, c1y: y, c2x: -x, c2y: ky, x: -x, y: 0 },
    { op: "C", c1x: -x, c1y: -ky, c2x: -kx, c2y: -y, x: 0, y: -y },
    { op: "Z" },
  ];
}

/** A five-point star, one point straight up, fitted to the box and centred in it. */
function star(w: number, h: number): ShapeCommand[] {
  const step = Math.PI / STAR_POINTS;
  // Widest at the two side points, tallest from the top point to the two bottom points.
  const spanX = 2 * Math.sin(2 * step);
  const spanY = 1 + Math.cos(step);
  const outer = Math.min(w / spanX, h / spanY);
  const lift = (outer * (1 - Math.cos(step))) / 2;
  const commands: ShapeCommand[] = [];
  for (let index = 0; index < STAR_POINTS * 2; index += 1) {
    const radius = index % 2 === 0 ? outer : outer * STAR_INNER;
    const angle = index * step;
    commands.push({ op: index === 0 ? "M" : "L", x: radius * Math.sin(angle), y: -radius * Math.cos(angle) + lift });
  }
  commands.push({ op: "Z" });
  return commands;
}

/** A scalloped seal: bumps that peak on the outer radius and dip to the inner one. */
function badge(w: number, h: number): ShapeCommand[] {
  const outer = Math.min(w, h) / 2;
  const inner = outer * BADGE_INNER;
  const step = (Math.PI * 2) / BADGE_SCALLOPS;
  // A quadratic's middle sits halfway between its chord and its control point.
  const reach = 2 * outer - inner * Math.cos(step / 2);
  const at = (radius: number, angle: number) => ({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) });
  // Peaks on the axes, so the box hugs the badge.
  const start = at(inner, -step / 2);
  const commands: ShapeCommand[] = [{ op: "M", ...start }];
  for (let index = 0; index < BADGE_SCALLOPS; index += 1) {
    const peak = at(reach, index * step);
    const end = at(inner, index * step + step / 2);
    commands.push({ op: "Q", cx: peak.x, cy: peak.y, x: end.x, y: end.y });
  }
  commands.push({ op: "Z" });
  return commands;
}

/** A shape's outline as path commands, centred on 0,0 and filling a w by h box. */
export function shapeCommands(kind: ShapeKind, w: number, h: number): ShapeCommand[] {
  const width = Math.max(0, w);
  const height = Math.max(0, h);
  switch (kind) {
    case "rect":
      return roundedRect(width, height, RECT_CORNER * Math.min(width, height));
    case "line":
      return roundedRect(width, height, Math.min(width, height) / 2);
    case "circle":
      return ellipse(width, height);
    case "star":
      return star(width, height);
    case "badge":
      return badge(width, height);
  }
}

const n = (value: number) => String(Math.round(value * 100) / 100);

/** Path data for SVG, moved by dx, dy. */
export function toSvgPath(commands: ShapeCommand[], dx = 0, dy = 0): string {
  return commands
    .map((command) => {
      switch (command.op) {
        case "M":
        case "L":
          return `${command.op}${n(command.x + dx)} ${n(command.y + dy)}`;
        case "Q":
          return `Q${n(command.cx + dx)} ${n(command.cy + dy)} ${n(command.x + dx)} ${n(command.y + dy)}`;
        case "C":
          return `C${n(command.c1x + dx)} ${n(command.c1y + dy)} ${n(command.c2x + dx)} ${n(command.c2y + dy)} ${n(command.x + dx)} ${n(command.y + dy)}`;
        case "Z":
          return "Z";
      }
    })
    .join("");
}

/** The part of a canvas context `traceShape` uses. */
export type PathSink = {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  closePath(): void;
};

/** Replays the commands as a new canvas path. No Path2D, which jsdom lacks. */
export function traceShape(ctx: PathSink, commands: ShapeCommand[]): void {
  ctx.beginPath();
  for (const command of commands) {
    if (command.op === "M") ctx.moveTo(command.x, command.y);
    else if (command.op === "L") ctx.lineTo(command.x, command.y);
    else if (command.op === "Q") ctx.quadraticCurveTo(command.cx, command.cy, command.x, command.y);
    else if (command.op === "C") ctx.bezierCurveTo(command.c1x, command.c1y, command.c2x, command.c2y, command.x, command.y);
    else ctx.closePath();
  }
}

/**
 * How to paint a shape whose box is w by h: the path to trace, then the passes in order
 * (border under the fill; an outline traced inset so it stays inside the box).
 */
export function shapePaint(
  layer: Pick<ShapeLayer, "shape" | "color" | "outline" | "stroke">,
  w: number,
  h: number,
): { commands: ShapeCommand[]; fill: string | null; line: { color: string; width: number } | null } {
  const kind = isShapeKind(layer.shape) ? layer.shape : "rect";
  const color = shapeInk(layer.color);
  if (layer.outline === true && kind !== "line") {
    const width = shapeOutlineWidth(w, h);
    return { commands: shapeCommands(kind, w - width, h - width), fill: null, line: { color, width } };
  }
  const border = shapeBorderInk(layer);
  return {
    commands: shapeCommands(kind, w, h),
    fill: color,
    line: border ? { color: border, width: shapeBorderWidth(w, h) } : null,
  };
}

/**
 * The whole `<path>` for the SVG renderers, centred on cx, cy. They read stored rows that
 * never went through `parseLayers`, so every number is clamped here and an unknown kind
 * draws nothing. No ids: many of these share one page.
 */
export function shapeSvg(layer: ShapeLayer, cx: number, cy: number, areaWidth: number, transform: string): string {
  if (!isShapeKind(layer.shape)) return "";
  if (![cx, cy, areaWidth].every(Number.isFinite) || typeof transform !== "string" || transform.includes("NaN")) return "";
  const box = shapeBox(layer, areaWidth);
  const paint = shapePaint(layer, box.w, box.h);
  const d = toSvgPath(paint.commands, cx, cy);
  const line = paint.line
    ? ` stroke="${paint.line.color}" stroke-width="${n(paint.line.width)}" stroke-linejoin="round"`
    : "";
  const fill = paint.fill ? `fill="${paint.fill}"${line ? `${line} paint-order="stroke"` : ""}` : `fill="none"${line}`;
  const turn = transform.trim() ? ` transform="${transform.trim()}"` : "";
  return `<path d="${d}" ${fill}${turn}/>`;
}

/** What the studio calls a layer: its words, "Artwork" for a picture, or the shape's name. */
export function layerName(layer: DesignLayer): string {
  if (layer.type === "text") return oneLine(layer.text);
  if (layer.type === "shape") return isShapeKind(layer.shape) ? SHAPE_NAMES[layer.shape] : "Shape";
  return "Artwork";
}
