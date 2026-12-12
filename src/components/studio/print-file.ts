import type { DesignLayer, PrintArea } from "@/lib/pod/types";
import { fontShorthand, studioFont } from "@/lib/studio/fonts";
import { flipScale, isShown, layerOpacity } from "@/lib/studio/layers";
import { shapeBox, shapeExtent, shapePaint, traceShape, type ShapeLayer } from "@/lib/studio/shapes";
import {
  arcLayout,
  blockFontSize,
  blockLineOffsets,
  clampLeading,
  fitFontSize,
  isFlatText,
  LINE_FIT,
  lineRiseEm,
  lineSpanEm,
  OUTLINE_EM,
  TEXT_EM,
  textFx,
  textLines,
  type TextFx,
} from "@/lib/studio/textfx";
import { MAX_PRINT } from "@/lib/studio/validate";

/** Sticker outline thickness, as a share of the font size. Half of it shows outside the letters. */
export const STROKE_EM = 0.18;
/** Picture width as a share of the print area's width, at scale 1. */
export const IMAGE_SHARE = 0.52;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not draw that artwork."));
    image.src = src;
  });
}

/**
 * The pictures to draw, kept by position, not by id: two layers can carry the same id and
 * must not share a picture. A hidden layer is never loaded, so a broken link it holds
 * cannot stop the export; it keeps a null so positions still line up.
 */
async function loadLayerImages(layers: DesignLayer[]): Promise<(HTMLImageElement | null)[]> {
  const images: (HTMLImageElement | null)[] = [];
  for (const layer of layers) {
    images.push(layer.type === "image" && isShown(layer) ? await loadImage(layer.src) : null);
  }
  return images;
}

/** Each face the text layers use, with the words it sets, so loading asks for the letters drawn. */
function layerFaces(layers: DesignLayer[]): Map<string, string> {
  const faces = new Map<string, string>();
  for (const layer of layers) {
    if (layer.type !== "text") continue;
    const words = textLines(layer.text).join(" ");
    faces.set(layer.font, `${faces.get(layer.font) ?? ""} ${words}`.trim());
  }
  return faces;
}

/**
 * A face asked for by its own name alone. With the fallback in the font string, a broken
 * fallback copy would end the wait early and refuse a face that did load.
 */
const ownFace = (face: string) => `${studioFont(face).weight} 40px "${studioFont(face).name}"`;

/** Waits for every face the layers use, so the print file never falls back to a system font. */
export async function loadLayerFonts(layers: DesignLayer[]): Promise<void> {
  if (typeof document === "undefined" || !document.fonts?.load) return;
  const faces = layerFaces(layers);
  // Archivo Black is the fallback in every shorthand, so it waits for every letter too.
  faces.set("Archivo Black", [...faces.values(), faces.get("Archivo Black") ?? ""].join(" ").trim());
  await Promise.all(
    [...faces].map(([face, words]) => document.fonts.load(ownFace(face), words || undefined).catch(() => undefined)),
  );
}

/**
 * The first face the page serves that still has no letters for its words after loading:
 * a print file drawn then would print a fallback font. Where the page serves no face of
 * that name (tests, a server) there is nothing to wait for.
 */
function missingFace(layers: DesignLayer[]): string | undefined {
  if (typeof document === "undefined" || !document.fonts?.check) return undefined;
  const served = new Set([...document.fonts].map((face) => face.family.replace(/["']/g, "")));
  const shown = layerFaces(layers.filter(isShown));
  return [...shown].find(([face, words]) => words && served.has(face) && !document.fonts.check(ownFace(face), words))?.[0];
}

/**
 * Sizes to try, as a share of the printer's full resolution. The first is the
 * real thing. The rest are for artwork so heavy that the full file would be
 * over the upload limit: 0.75 is the lowest the server accepts without a
 * sharpness warning, and below that the buyer is told the print may be soft.
 * If even the smallest does not fit, the export stops with a message that says
 * what to change.
 */
const SIZE_STEPS = [1, 0.875, 0.75, 0.6, 0.45];

/** Flatten layers into a transparent PNG at the print area's full resolution. */
export async function renderPrintFile(area: PrintArea, layers: DesignLayer[]): Promise<string> {
  const dpi = area.dpi || 150;
  const fullWidth = area.widthIn * dpi;
  const fullHeight = area.heightIn * dpi;
  await loadLayerFonts(layers);
  const missing = missingFace(layers);
  if (missing) {
    throw new Error(`The letters for ${missing} did not load, so the print file was not made. Check your connection and try again.`);
  }
  const images = await loadLayerImages(layers);
  let file = "";
  for (const step of SIZE_STEPS) {
    file = draw(Math.round(fullWidth * step), Math.round(fullHeight * step), layers, images);
    if (file.length <= MAX_PRINT) return file;
  }
  // Smaller than this would print soft, and the server would refuse the file anyway.
  throw new Error(
    "That artwork is too heavy to print at a usable size. Use a smaller or simpler picture, or scale it down on the piece.",
  );
}

/** A small PNG of the print area for drawn mockups: the same paint, at screen size. */
export async function renderPreview(area: PrintArea, layers: DesignLayer[], maxEdge = 520): Promise<string> {
  await loadLayerFonts(layers);
  const images = await loadLayerImages(layers);
  const ratio = area.widthIn / Math.max(0.1, area.heightIn);
  const width = ratio >= 1 ? maxEdge : Math.round(maxEdge * ratio);
  const height = ratio >= 1 ? Math.round(maxEdge / ratio) : maxEdge;
  return draw(width, height, layers, images, 1);
}

function draw(
  targetWidth: number,
  targetHeight: number,
  layers: DesignLayer[],
  images: (HTMLImageElement | null)[],
  floor = 240,
): string {
  // Small areas grow to the floor on their short edge, both edges together, so the file
  // keeps the area's shape (a 2.5 x 0.94 inch label stays a strip).
  const grow = Math.max(1, floor / Math.max(1, Math.min(targetWidth, targetHeight)));
  const width = Math.round(targetWidth * grow);
  const height = Math.round(targetHeight * grow);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot export a print file.");
  paintLayers(ctx, width, height, layers, images);
  return canvas.toDataURL("image/png");
}

/**
 * Paints the layers onto a print area of the given size in pixels. The print file and
 * the studio's live canvas both call this, so what is on screen is what prints.
 */
export function paintLayers(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  layers: DesignLayer[],
  images: (HTMLImageElement | null | undefined)[],
): void {
  ctx.clearRect(0, 0, width, height);
  let scratch: CanvasRenderingContext2D | null | undefined;
  layers.forEach((layer, index) => {
    if (!isShown(layer)) return;
    const alpha = layerOpacity(layer);
    if (alpha >= 1) {
      paintLayer(ctx, width, height, layer, images[index]);
      return;
    }
    // A see-through layer is drawn whole first, then laid down at its opacity, so its
    // outline and overlapping letters fade as one piece instead of showing through each other.
    if (scratch === undefined) scratch = scratchContext(width, height);
    ctx.save();
    ctx.globalAlpha = alpha;
    if (scratch) {
      scratch.clearRect(0, 0, width, height);
      paintLayer(scratch, width, height, layer, images[index]);
      ctx.drawImage(scratch.canvas, 0, 0);
    } else {
      paintLayer(ctx, width, height, layer, images[index]);
    }
    ctx.restore();
  });
}

/**
 * Scratch canvases for see-through layers, kept by size: the stage repaints every frame
 * while a layer is dragged. Two sizes cover the stage and a print file made while it is open.
 */
const scratches = new Map<string, CanvasRenderingContext2D>();
const SCRATCH_SIZES = 2;

function scratchContext(width: number, height: number): CanvasRenderingContext2D | null {
  const key = `${width}x${height}`;
  let ctx = scratches.get(key);
  if (!ctx) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const made = canvas.getContext("2d");
    if (!made) return null;
    ctx = made;
    if (scratches.size >= SCRATCH_SIZES) scratches.delete(scratches.keys().next().value!);
    scratches.set(key, ctx);
  }
  // Cleared before each layer by the caller.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  return ctx;
}

function paintLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  layer: DesignLayer,
  image: HTMLImageElement | null | undefined,
): void {
  ctx.save();
  ctx.translate(layer.x * width, layer.y * height);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  const flip = flipScale(layer);
  if (flip.x !== 1 || flip.y !== 1) ctx.scale(flip.x, flip.y);
  if (layer.type === "text") {
    const px = Math.max(4, height * TEXT_EM * layer.scale);
    const maxWidth = width * LINE_FIT;
    const fx = textFx(layer);
    const stroke = fx.outline ? undefined : layer.stroke;
    if (Math.abs(fx.arc) < 0.001) {
      drawStraightText(ctx, setBlock(ctx, layer, fx, px, maxWidth), fx, layer.color, stroke);
    } else {
      drawCurvedText(ctx, textLines(layer.text)[0] ?? "", fx, layer.color, layer.font, px, maxWidth, stroke);
    }
  } else if (layer.type === "shape") {
    paintShape(ctx, width, layer);
  } else if (image) {
    const dw = width * IMAGE_SHARE * layer.scale;
    const dh = dw * (image.height / Math.max(1, image.width));
    ctx.drawImage(image, -dw / 2, -dh / 2, dw, dh);
  }
  ctx.restore();
}

/**
 * How big a layer draws before it is turned, in pixels of a print area of the given
 * size. Measured with the same canvas maths `paintLayers` draws with, so a selection box
 * hugs the ink.
 */
export function measureLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  layer: DesignLayer,
  image?: { width: number; height: number } | null,
): { w: number; h: number } {
  if (layer.type === "image") {
    const w = width * IMAGE_SHARE * layer.scale;
    const ratio = image && image.width > 0 ? image.height / image.width : 1;
    return { w, h: w * ratio };
  }
  if (layer.type === "shape") return shapeExtent(layer, width);
  const px = Math.max(4, height * TEXT_EM * layer.scale);
  const maxWidth = width * LINE_FIT;
  const fx = textFx(layer);
  if (Math.abs(fx.arc) < 0.001) {
    const block = setBlock(ctx, layer, fx, px, maxWidth);
    // An outline or a sticker outline reaches half its width past the letters, all round.
    const pad = fx.outline ? Math.max(1, block.size * OUTLINE_EM) : layer.stroke ? block.size * STROKE_EM : 0;
    const gaps = Math.max(0, block.lines.length - 1) * block.leading;
    return { w: block.width + pad, h: (gaps + 0.95) * block.size + pad };
  }
  const pad = !fx.outline && layer.stroke ? px * STROKE_EM : 0;
  const cells = arcLayout(textLines(layer.text)[0] ?? "", fx);
  const size = fitFontSize(px, lineSpanEm(cells), maxWidth);
  return { w: lineSpanEm(cells) * size + pad, h: (lineRiseEm(cells) - 0.25) * size + pad };
}

/** A shape, already turned and flipped: its sticker border first, then the fill or the outline. */
function paintShape(ctx: CanvasRenderingContext2D, width: number, layer: ShapeLayer) {
  const box = shapeBox(layer, width);
  const paint = shapePaint(layer, box.w, box.h);
  traceShape(ctx, paint.commands);
  ctx.lineJoin = "round";
  if (paint.line) {
    ctx.strokeStyle = paint.line.color;
    ctx.lineWidth = paint.line.width;
    ctx.stroke();
  }
  if (paint.fill) {
    ctx.fillStyle = paint.fill;
    ctx.fill();
  }
}

/** Ink, outline, or sticker outline, at a stroke that matches the studio preview. */
function setPaint(ctx: CanvasRenderingContext2D, fx: TextFx, color: string, size: number) {
  if (fx.outline) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, size * OUTLINE_EM);
    ctx.lineJoin = "round";
  } else {
    ctx.fillStyle = color;
  }
}

function paintChar(
  ctx: CanvasRenderingContext2D,
  fx: TextFx,
  char: string,
  x: number,
  y: number,
  stroke: string | undefined,
  size: number,
) {
  if (fx.outline) {
    ctx.strokeText(char, x, y);
    return;
  }
  if (stroke) {
    const fill = ctx.fillStyle;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = size * STROKE_EM;
    ctx.lineJoin = "round";
    ctx.strokeText(char, x, y);
    ctx.fillStyle = fill;
  }
  ctx.fillText(char, x, y);
}

type SetLine = { text: string; chars: string[]; widths: number[]; width: number };
type SetBlock = {
  lines: SetLine[];
  font: string;
  size: number;
  /** The widest line, never past `room`. */
  width: number;
  room: number;
  leading: number;
  align: "left" | "right" | undefined;
};

/**
 * A straight block set in the real font: one size for every line, from the widest one,
 * the way the print check and the mockup work it out. Letters keep the font's own widths,
 * and a block the real font sets wider than that shrinks again, every line together.
 */
function setBlock(
  ctx: CanvasRenderingContext2D,
  layer: Extract<DesignLayer, { type: "text" }>,
  fx: TextFx,
  px: number,
  maxWidth: number,
): SetBlock {
  const texts = textLines(layer.text);
  const flat = isFlatText(fx);
  const measure = (size: number): SetLine[] => {
    ctx.font = fontShorthand(layer.font, size);
    return texts.map((text) => {
      const chars = [...text];
      if (flat) return { text, chars, widths: [], width: ctx.measureText(text).width };
      const widths = chars.map((char) => ctx.measureText(char).width);
      const gaps = fx.tracking * size * Math.max(0, chars.length - 1);
      return { text, chars, widths, width: widths.reduce((sum, value) => sum + value, 0) + gaps };
    });
  };
  let size = blockFontSize(texts, layer.font, fx.tracking, px, maxWidth);
  let lines = measure(size);
  const widest = Math.max(0, ...lines.map((line) => line.width));
  if (widest > maxWidth) {
    size = (size * maxWidth) / widest;
    lines = measure(size);
  }
  const width = Math.min(maxWidth, Math.max(0, ...lines.map((line) => line.width)));
  return { lines, font: layer.font, size, width, room: maxWidth, leading: clampLeading(layer.leading), align: layer.align };
}

/**
 * A straight block, line by line from the top, each line placed by the block's align.
 * Letter spacing and an outline go letter by letter; a plain line in one call.
 */
function drawStraightText(
  ctx: CanvasRenderingContext2D,
  block: SetBlock,
  fx: TextFx,
  color: string,
  stroke: string | undefined,
) {
  const { lines, size, width, align, room } = block;
  const flat = isFlatText(fx);
  const offsets = blockLineOffsets(lines.length, block.leading);
  ctx.font = fontShorthand(block.font, size);
  // A plain line draws from its anchor in one call; spaced letters run left to right from theirs.
  ctx.textAlign = flat ? (align ?? "center") : "left";
  ctx.textBaseline = "middle";
  const start = (line: SetLine) => {
    if (flat) return align === "left" ? -width / 2 : align === "right" ? width / 2 : 0;
    return align === "left" ? -width / 2 : align === "right" ? width / 2 - line.width : -line.width / 2;
  };
  const place = (draw: (text: string, x: number, y: number) => void) => {
    lines.forEach((line, index) => {
      const y = (offsets[index] ?? 0) * size;
      if (flat) return draw(line.text, start(line), y);
      let x = start(line);
      line.chars.forEach((char, at) => {
        draw(char, x, y);
        x += (line.widths[at] ?? 0) + fx.tracking * size;
      });
    });
  };
  // Every outline goes down before any fill, so a fat outline never bites the next letter or line.
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = size * STROKE_EM;
    ctx.lineJoin = "round";
    place((text, x, y) => (flat ? ctx.strokeText(text, x, y, room) : ctx.strokeText(text, x, y)));
    ctx.fillStyle = color;
    place((text, x, y) => (flat ? ctx.fillText(text, x, y, room) : ctx.fillText(text, x, y)));
    return;
  }
  setPaint(ctx, fx, color, size);
  place((text, x, y) => (flat ? ctx.fillText(text, x, y, room) : paintChar(ctx, fx, text, x, y, undefined, size)));
}

/**
 * A curved line, laid out by the same geometry as the studio preview. It shrinks until
 * its first and last letters fit the width, and sits centred on the layer the way the
 * preview centres it.
 */
function drawCurvedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  fx: TextFx,
  color: string,
  font: string,
  px: number,
  maxWidth: number,
  stroke: string | undefined,
) {
  const cells = arcLayout(text, fx);
  const size = fitFontSize(px, lineSpanEm(cells), maxWidth);
  const lifts = cells.map((cell) => cell.lift);
  const middle = (Math.max(0, ...lifts) + Math.min(0, ...lifts)) / 2;
  ctx.font = fontShorthand(font, size);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  setPaint(ctx, fx, color, size);
  const passes: ("stroke" | "fill")[] = stroke && !fx.outline ? ["stroke", "fill"] : ["fill"];
  for (const pass of passes) {
    for (const cell of cells) {
      ctx.save();
      ctx.translate(cell.along * size, (cell.lift - middle) * size);
      ctx.rotate((cell.rotate * Math.PI) / 180);
      if (pass === "stroke" && stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = size * STROKE_EM;
        ctx.lineJoin = "round";
        ctx.strokeText(cell.char, 0, 0);
      } else {
        paintChar(ctx, fx, cell.char, 0, 0, undefined, size);
      }
      ctx.restore();
    }
  }
}
