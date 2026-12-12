import { isSafeMarkHref } from "./brand-mark.ts";
import { encodeQr, type QrMatrix } from "./encode.ts";
import type { Rect } from "./mark.ts";
import { markRect, qrSvg, svgDataUrl, type QrSvgOptions } from "./svg.ts";

export { encodeQr, KIND, type QrMatrix } from "./encode.ts";
export { markZone, isCovered, MAX_MARK_SHARE, type MarkZone } from "./mark.ts";
export {
  qrSvg,
  svgDataUrl,
  markRect,
  QUIET_ZONE,
  type QrMark,
  type QrSvgOptions,
} from "./svg.ts";

/** Where a tag sends whoever scans it: the piece's page on the rack, marked as coming from a tag. */
export function tagUrl(origin: string, slug: string): string {
  return `${origin.replace(/\/+$/, "")}/rack/${encodeURIComponent(slug)}?via=tag`;
}

/** The tag's code for a link, as an svg string. */
export function tagSvg(url: string, options: QrSvgOptions = {}): string {
  return qrSvg(encodeQr(url), options);
}

/** Where a picture of this size sits inside `box`, whole and centred, `inset` in from its edge. */
export function fitMark(
  box: Rect,
  inset: number,
  picture: { width: number; height: number },
): Rect | null {
  if (!(picture.width > 0 && picture.height > 0)) return null;
  const pad = box.width * inset;
  const room = { width: box.width - pad * 2, height: box.height - pad * 2 };
  const scale = Math.min(room.width / picture.width, room.height / picture.height);
  const width = picture.width * scale;
  const height = picture.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/**
 * The code as a PNG data URL. Browser only: it draws the svg onto a canvas.
 * `pixels` is the width and height of the picture.
 *
 * A canvas will not load the pictures inside an svg, so the code goes on with its tile
 * bare and the mark is drawn on top. A mark that fails to load leaves the tile plain;
 * the code still scans.
 */
export async function qrPngDataUrl(
  matrix: QrMatrix,
  pixels: number,
  options: QrSvgOptions = {},
): Promise<string> {
  const href = options.mark ? options.mark.href : undefined;
  const bare = options.mark ? { ground: options.mark.ground } : false;
  const [image, mark] = await Promise.all([
    loadImage(svgDataUrl(qrSvg(matrix, { ...options, mark: bare, pixels }))),
    href && isSafeMarkHref(href) ? loadImage(href).catch(() => null) : null,
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = pixels;
  canvas.height = pixels;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw the tag.");
  context.drawImage(image, 0, 0, pixels, pixels);
  const tile = markRect(matrix, pixels);
  const spot =
    mark && href && tile
      ? fitMark(tile, options.mark ? (options.mark.inset ?? 0) : 0, {
          width: mark.naturalWidth,
          height: mark.naturalHeight,
        })
      : null;
  if (mark && spot) context.drawImage(mark, spot.x, spot.y, spot.width, spot.height);
  return canvas.toDataURL("image/png");
}

/**
 * A mark as a data URL, so a saved svg stands on its own. Browser only. A path on this site
 * is fetched and read in; undefined when that fails or the answer is not a picture this site
 * trusts, and the file keeps its plain tile.
 */
export async function inlineMark(href: string): Promise<string | undefined> {
  if (!href.startsWith("/")) return isSafeMarkHref(href) ? href : undefined;
  try {
    const response = await fetch(href);
    if (!response.ok) return undefined;
    const blob = await response.blob();
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("The mark did not read."));
      reader.readAsDataURL(blob);
    });
    // "image/svg+xml; charset=utf-8" reads in with its parameters; the type alone is enough.
    const plain = url.replace(/^data:([^;,]+)(?:;[^;,]*=[^;,]*)*;base64,/, "data:$1;base64,");
    return isSafeMarkHref(plain) ? plain : undefined;
  } catch {
    return undefined;
  }
}

/** Load a picture, or fail with words a person can read. Browser only. */
export function loadImage(source: string, crossOrigin = false): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("A picture did not load."));
    image.src = source;
  });
}
