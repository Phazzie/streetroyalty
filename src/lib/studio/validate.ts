import type { DesignLayer, Recipient } from "../pod/types.ts";
import { clampFx, clampLeading, cleanWords, DEFAULT_LEADING } from "./textfx.ts";
import { clampOpacity, type LayerLook } from "./layers.ts";
import { isShapeKind, shapeHex, shapeInk, SHAPE_STRETCH, shapeStretch, type ShapeKind } from "./shapes.ts";

import { FONT_NAMES } from "./fonts.ts";
import { addressProblem, cleanPostal } from "./address-rules.ts";
import { PublicError } from "../errors.ts";

export const STUDIO_FONTS: readonly string[] = FONT_NAMES;

export const MAX_LAYERS = 8;
const MAX_LAYER_SRC = 1_400_000;
/** Longest print file, as a data URL, the server will take. */
export const MAX_PRINT = 2_400_000;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function parseLayers(input: unknown): DesignLayer[] {
  if (!Array.isArray(input) || input.length === 0) throw new Error("Add at least one layer.");
  if (input.length > MAX_LAYERS) throw new Error("Eight layers is the limit.");
  const layers = input.map((entry, index): DesignLayer => {
    if (!entry || typeof entry !== "object") throw new Error("A layer is incomplete.");
    const layer = entry as Record<string, unknown>;
    const shared = {
      id: String(layer.id ?? `layer-${index}`).slice(0, 40),
      x: clamp(Number(layer.x), 0, 1),
      y: clamp(Number(layer.y), 0, 1),
      scale: clamp(Number(layer.scale), 0.15, 3),
      rotation: clamp(Number(layer.rotation), -180, 180),
    };
    if (layer.type === "image") {
      const src = String(layer.src ?? "");
      if (!isArtworkSrc(src)) throw new Error("Artwork has to be a PNG, JPEG, WebP, or GIF.");
      if (src.length > MAX_LAYER_SRC)
        throw new Error("That artwork is too heavy. Use a smaller file.");
      return { ...shared, type: "image" as const, src, ...lookExtras(layer) };
    }
    if (layer.type === "shape") {
      if (!isShapeKind(layer.shape)) throw new Error("That shape is not one the studio draws.");
      return {
        ...shared,
        type: "shape" as const,
        shape: layer.shape,
        color: shapeInk(layer.color),
        ...shapeExtras(layer, layer.shape),
        ...lookExtras(layer),
      };
    }
    const font = STUDIO_FONTS.includes(String(layer.font))
      ? String(layer.font)
      : "Archivo Black";
    const color = /^#[0-9a-fA-F]{6}$/.test(String(layer.color ?? ""))
      ? String(layer.color)
      : "#d6ff3c";
    const text = cleanWords(layer.text);
    if (!text) throw new Error("Text layers need words.");
    return {
      ...shared,
      type: "text" as const,
      text,
      font,
      color,
      ...textExtras(layer),
      ...lineExtras(layer),
      ...lookExtras(layer),
    };
  });
  // All hidden is kept, so a spot comes back as it was left. The save decides what prints.
  return layers;
}

/** Opacity, flips, lock and hide, written only when they differ from the default, like textExtras. */
function lookExtras(layer: Record<string, unknown>): LayerLook {
  // Anything that is not a number is left off, which every renderer draws at full.
  const opacity = clampOpacity(layer.opacity);
  return {
    ...(opacity < 1 ? { opacity } : {}),
    ...(layer.flipX === true ? { flipX: true } : {}),
    ...(layer.flipY === true ? { flipY: true } : {}),
    ...(layer.locked === true ? { locked: true } : {}),
    ...(layer.hidden === true ? { hidden: true } : {}),
  };
}

/** Stretch, outline and border, written only when they differ from the default. */
function shapeExtras(
  layer: Record<string, unknown>,
  kind: ShapeKind,
): { stretch?: number; outline?: boolean; stroke?: string } {
  const limits = SHAPE_STRETCH[kind];
  const stretch = limits && layer.stretch != null ? shapeStretch(kind, layer.stretch) : undefined;
  const outline = layer.outline === true && kind !== "line";
  const stroke = shapeHex(layer.stroke);
  return {
    ...(stretch !== undefined && stretch !== limits?.fallback ? { stretch } : {}),
    ...(outline ? { outline: true } : {}),
    ...(stroke && !outline ? { stroke } : {}),
  };
}

/** Align and line spacing, written only off their defaults (centred, DEFAULT_LEADING). */
function lineExtras(layer: Record<string, unknown>): { align?: "left" | "right"; leading?: number } {
  const align = layer.align === "left" || layer.align === "right" ? layer.align : undefined;
  const leading = typeof layer.leading === "number" ? clampLeading(layer.leading) : DEFAULT_LEADING;
  return { ...(align ? { align } : {}), ...(leading !== DEFAULT_LEADING ? { leading } : {}) };
}

function textExtras(layer: Record<string, unknown>): {
  arc?: number;
  outline?: boolean;
  tracking?: number;
  stroke?: string;
} {
  const stroke = /^#[0-9a-fA-F]{6}$/.test(String(layer.stroke ?? "")) ? String(layer.stroke) : "";
  if (layer.arc == null && layer.tracking == null && layer.outline == null) return stroke ? { stroke } : {};
  const fx = clampFx({
    arc: layer.arc == null ? 0 : Number(layer.arc),
    tracking: layer.tracking == null ? 0 : Number(layer.tracking),
    outline: Boolean(layer.outline),
  });
  return {
    ...(fx.arc !== 0 ? { arc: fx.arc } : {}),
    ...(fx.outline ? { outline: true } : {}),
    ...(fx.tracking !== 0 ? { tracking: fx.tracking } : {}),
    ...(stroke && !fx.outline ? { stroke } : {}),
  };
}

export function parsePrintFile(input: unknown): { mime: string; base64: string } | null {
  if (input == null || input === "") return null;
  const value = String(input);
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/=]+)$/.exec(value);
  if (!match) throw new Error("The print file has to be a PNG or JPEG.");
  if (value.length > MAX_PRINT) throw new Error("The print file is too large.");
  return { mime: match[1] ?? "image/png", base64: match[2] ?? "" };
}

export function parseRecipient(input: unknown): Recipient {
  const raw = (input ?? {}) as Record<string, unknown>;
  const recipient: Recipient = {
    name: String(raw.name ?? "")
      .trim()
      .slice(0, 80),
    address1: String(raw.address1 ?? "")
      .trim()
      .slice(0, 120),
    address2:
      String(raw.address2 ?? "")
        .trim()
        .slice(0, 120) || undefined,
    city: String(raw.city ?? "")
      .trim()
      .slice(0, 80),
    stateCode: String(raw.stateCode ?? "")
      .trim()
      .toUpperCase(),
    countryCode: String(raw.countryCode ?? "")
      .trim()
      .toUpperCase(),
    zip: String(raw.zip ?? "")
      .trim()
      .slice(0, 16),
    phone:
      String(raw.phone ?? "")
        .trim()
        .slice(0, 32) || undefined,
    email:
      String(raw.email ?? "")
        .trim()
        .slice(0, 120) || undefined,
  };
  if (recipient.name.length < 2) throw new PublicError("Add the recipient name.");
  if (recipient.address1.length < 3) throw new PublicError("Add a street address.");
  if (recipient.city.length < 2) throw new PublicError("Add a city.");
  if (!/^[A-Z]{2}$/.test(recipient.countryCode)) throw new PublicError("Use a two-letter country code.");
  if (recipient.stateCode && !/^[A-Z0-9]{2}$/.test(recipient.stateCode)) {
    throw new PublicError("Use a two-letter state code.");
  }
  if (!recipient.stateCode) recipient.stateCode = undefined;
  if (recipient.zip.length < 3) throw new PublicError("Add a postal code.");
  if ((recipient.countryCode === "US" || recipient.countryCode === "CA") && !recipient.stateCode) {
    throw new PublicError("Add a state or province.");
  }
  // US and Canada: a real state and a postal code of the right shape.
  const problem = addressProblem(recipient);
  if (problem) throw new PublicError(problem);
  recipient.zip = cleanPostal(recipient.countryCode, recipient.zip);
  if (!recipient.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient.email)) {
    throw new PublicError("Add an email that looks right.");
  }
  return recipient;
}

export function slugify(title: string, id: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "piece"}-${id.replace(/-/g, "").slice(0, 8)}`;
}

const ARTWORK_DATA = /^data:image\/(png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+$/;

export function isArtworkSrc(src: string): boolean {
  if (ARTWORK_DATA.test(src)) return true;
  if (!src.startsWith("https://") || src.includes(" ")) return false;
  return true;
}

/** Owner can buy their own draft. Everyone else only sees published pieces. */
export function canBuyDesign(
  design: { ownerId: string; status: string },
  buyerId: string,
): boolean {
  if (!buyerId || !design.ownerId) return false;
  if (design.ownerId === buyerId) return true;
  return design.status === "published";
}

/** Where Printful's photos come from (its v2 docs and our own photos). Their links die after a day. */
export const PRINTFUL_PHOTO_HOSTS = ["printful-upload.s3-accelerate.amazonaws.com", "files.cdn.printful.com"];

/** A Printful photo's link, which the save swaps for the site's own copy. */
function printfulPhoto(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const plain = url.protocol === "https:" && !url.port && !url.username && !url.password;
  return plain && PRINTFUL_PHOTO_HOSTS.includes(url.hostname) ? value : null;
}

/** A rack picture: one the studio drew, kept as it is, or a Printful photo to be copied. */
export function parseMockupUrl(
  input: unknown,
): { kind: "data"; value: string } | { kind: "printful"; url: string } | null {
  if (input == null || input === "") return null;
  const value = String(input);
  if (value.length > 2_000_000) throw new PublicError("That mockup is too large.");
  if (
    value.startsWith("data:image/svg+xml") ||
    ARTWORK_DATA.test(value) ||
    value.startsWith("data:image/jpeg")
  )
    return { kind: "data", value };
  if (value.startsWith("https://")) {
    const url = printfulPhoto(value);
    if (url) return { kind: "printful", url };
    throw new PublicError("Mockup has to be a picture from the studio.");
  }
  throw new PublicError("Mockup has to be an image.");
}

export function imageDimensions(
  mime: string,
  base64: string,
): { width: number; height: number } | null {
  let binary: string;
  try {
    binary = atob(base64.slice(0, 80_000));
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  if (mime === "image/png") return pngSize(bytes);
  if (mime === "image/jpeg") return jpegSize(bytes);
  if (mime === "image/webp") return webpSize(bytes);
  return null;
}

function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || bytes[0] !== 0x89) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return { height: view.getUint16(offset + 5), width: view.getUint16(offset + 7) };
    }
    const length = (bytes[offset + 2] ?? 0) * 256 + (bytes[offset + 3] ?? 0);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}

function webpSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 30) return null;
  const tag = String.fromCharCode(bytes[12] ?? 0, bytes[13] ?? 0, bytes[14] ?? 0, bytes[15] ?? 0);
  if (tag !== "VP8X") return null;
  const width = 1 + (bytes[24] ?? 0) + ((bytes[25] ?? 0) << 8) + ((bytes[26] ?? 0) << 16);
  const height = 1 + (bytes[27] ?? 0) + ((bytes[28] ?? 0) << 8) + ((bytes[29] ?? 0) << 16);
  return { width, height };
}

export function printQualityWarning(
  size: { width: number; height: number },
  area: { widthIn: number; heightIn: number; dpi?: number },
): string | null {
  const dpi = area.dpi && area.dpi > 0 ? area.dpi : 150;
  const needW = Math.round(area.widthIn * dpi);
  const needH = Math.round(area.heightIn * dpi);
  if (size.width >= needW * 0.75 && size.height >= needH * 0.75) return null;
  return `Print file is ${size.width}×${size.height}px. About ${needW}×${needH}px (${dpi} DPI) keeps the print sharp.`;
}

function ipv4Octets(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null;
  const octets = parts.map(Number);
  return octets.every((octet) => octet <= 255) ? octets : null;
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a = 0, b = 0] = octets;
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, where cloud metadata lives
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function isPrivateIpv6(address: string): boolean {
  if (address === "::" || address === "::1") return true;
  // URL writes an IPv4-mapped address as ::ffff:0a00:0005.
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mapped) {
    const high = Number.parseInt(mapped[1] ?? "0", 16);
    const low = Number.parseInt(mapped[2] ?? "0", 16);
    return isPrivateIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);
  }
  const first = Number.parseInt(address.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80; // unique local, link-local
}

/**
 * True for an http(s) URL a printer on the public internet could fetch. This
 * guards against a misconfigured APP_PUBLIC_URL: the app never fetches the URL
 * itself, it hands it to Printful, which cannot reach a private address.
 */
export function isPublicHttpUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) return !isPrivateIpv6(host.slice(1, -1));
  const octets = ipv4Octets(host);
  if (octets) return !isPrivateIpv4(octets);
  if (!host.includes(".")) return false; // a bare machine name
  return !/(^|\.)(localhost|local|internal|lan|home|test|invalid)$/.test(host);
}
