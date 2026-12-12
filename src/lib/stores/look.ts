/**
 * A store's look: a short, safe menu a designer picks from. It only dresses their own store
 * page, inside the site's theme, so a store can't break the rest of the site or a phone
 * layout. Pure, so the browser previews exactly what the server will save.
 */
import { contrastRatio } from "../contrast.ts";
import { INKS } from "../studio/inks.ts";

export const GROUNDS = {
  night: { label: "Night", hex: "#0b0b0d", ink: "#f2ead9" },
  bone: { label: "Bone", hex: "#efe6d8", ink: "#141012" },
  wine: { label: "Deep wine", hex: "#3b0d17", ink: "#f2ead9" },
  steel: { label: "Steel", hex: "#2b2f35", ink: "#f2ead9" },
  olive: { label: "Olive", hex: "#33361f", ink: "#f2ead9" },
} as const;
export type Ground = keyof typeof GROUNDS;

export const FONTS = {
  loud: { label: "Loud", stack: "var(--font-display)" },
  serif: { label: "Serif", stack: '"Instrument Serif", Georgia, "Times New Roman", serif' },
  narrow: { label: "Narrow", stack: "var(--font-cond)" },
  mono: {
    label: "Typewriter",
    stack: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace',
  },
} as const;
export type Font = keyof typeof FONTS;

export const AWNINGS = {
  pieces: "Colours from my pieces",
  accent: "My accent and ground",
  plain: "Plain",
} as const;
export type Awning = keyof typeof AWNINGS;

export const BANNER_MAX = 80;
export const LEAD_MAX = 3;
/** A logo is kept inside the look, so it stays small. */
export const LOGO_MAX_BYTES = 150_000;

export type StoreLook = {
  ground: Ground;
  accent: string;
  font: Font;
  awning: Awning;
  banner: string;
  /** A PNG, JPEG or WebP data URL, or null for the maker's crown. */
  logo: string | null;
  /** Up to three of the designer's own published pieces, shown first. */
  lead: string[];
};

export const DEFAULT_LOOK: StoreLook = {
  ground: "night",
  accent: "#e0182d",
  font: "loud",
  awning: "pieces",
  banner: "",
  logo: null,
  lead: [],
};

/** The least contrast an accent needs against its ground to be read as a line of type. */
export const ACCENT_MIN_CONTRAST = 3;

/** A #rrggbb colour. */
export const HEX = /^#[0-9a-f]{6}$/i;
const LOGO = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+=*)$/;

function oneOf<T extends string>(value: unknown, keys: readonly T[], fallback: T): T {
  return typeof value === "string" && (keys as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** One line of text: no control characters, single spaces, at most `max` long. */
export function cleanLine(text: string, max: number): string {
  return text
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Bytes in a base64 string, without decoding it. */
function base64Bytes(data: string): number {
  const padding = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  return Math.floor((data.length * 3) / 4) - padding;
}

/** An accent that reads on the ground: the one asked for, or the nearest safe fallback. */
export function readableAccent(accent: string, ground: Ground): string {
  const base = GROUNDS[ground].hex;
  if (HEX.test(accent) && contrastRatio(accent, base) >= ACCENT_MIN_CONTRAST)
    return accent.toLowerCase();
  for (const fallback of ["#e0182d", "#ff3b4e", "#b0101f", GROUNDS[ground].ink]) {
    if (contrastRatio(fallback, base) >= ACCENT_MIN_CONTRAST) return fallback;
  }
  return GROUNDS[ground].ink;
}

export function accentReads(accent: string, ground: Ground): boolean {
  return HEX.test(accent) && contrastRatio(accent, GROUNDS[ground].hex) >= ACCENT_MIN_CONTRAST;
}

/** A look from anywhere (a form, Claude, the database), cleaned field by field. */
export function cleanLook(input: unknown): StoreLook {
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const ground = oneOf(raw.ground, Object.keys(GROUNDS) as Ground[], DEFAULT_LOOK.ground);
  const accent = readableAccent(
    typeof raw.accent === "string" ? raw.accent.trim() : DEFAULT_LOOK.accent,
    ground,
  );
  const banner = cleanLine(String(raw.banner ?? ""), BANNER_MAX);
  const logoMatch = typeof raw.logo === "string" ? LOGO.exec(raw.logo) : null;
  const logo =
    logoMatch && base64Bytes(logoMatch[1] ?? "") <= LOGO_MAX_BYTES ? (raw.logo as string) : null;
  const lead = Array.isArray(raw.lead)
    ? [
        ...new Set(
          raw.lead.filter((id): id is string => typeof id === "string" && /^[\w-]{1,80}$/.test(id)),
        ),
      ].slice(0, LEAD_MAX)
    : [];
  return {
    ground,
    accent,
    font: oneOf(raw.font, Object.keys(FONTS) as Font[], DEFAULT_LOOK.font),
    awning: oneOf(raw.awning, Object.keys(AWNINGS) as Awning[], DEFAULT_LOOK.awning),
    banner,
    logo,
    lead,
  };
}

/** The stored look, or the default when it is missing or does not read. */
export function readLook(json: string | null | undefined): StoreLook {
  try {
    return cleanLook(JSON.parse(json || "{}"));
  } catch {
    return DEFAULT_LOOK;
  }
}

/** True when a store has changed nothing, so its page looks the way every page did before. */
export function isPlainLook(look: StoreLook): boolean {
  return (
    look.ground === DEFAULT_LOOK.ground &&
    look.accent === DEFAULT_LOOK.accent &&
    look.font === DEFAULT_LOOK.font &&
    look.awning === DEFAULT_LOOK.awning &&
    !look.banner &&
    !look.logo &&
    look.lead.length === 0
  );
}

/** CSS custom properties for the store page. Everything else keeps the site's theme. */
export function lookVars(look: StoreLook): Record<string, string> {
  const ground = GROUNDS[look.ground];
  return {
    "--store-ground": ground.hex,
    "--store-ink": ground.ink,
    "--store-accent": look.accent,
    "--store-font": FONTS[look.font].stack,
  };
}

/* "Describe your store": what Claude is asked, and how its answer is read. */

export const DESCRIBE_MAX = 300;

export function describeSystemPrompt(): string {
  return [
    "You style a streetwear designer's online store from a short description of its mood.",
    "You only pick from a fixed menu. Answer with one JSON object and nothing else.",
    `ground: one of ${Object.keys(GROUNDS).join(", ")} (the page colour).`,
    `accent: the hex of one of these inks that reads clearly on that ground (at least 3:1 contrast): ${INKS.map((ink) => `${ink.name} ${ink.hex}`).join(", ")}.`,
    `font: one of ${Object.keys(FONTS).join(", ")} (loud = heavy display, serif = editorial, narrow = condensed, mono = typewriter).`,
    `awning: one of ${Object.keys(AWNINGS).join(", ")} (the striped awning over the shop front).`,
    `banner: one line under the store name, at most ${BANNER_MAX} characters, in the designer's voice.`,
    "The banner must not be a slogan about empowerment, hustle or being a boss, and must not use hashtags or emoji.",
    "Hint at the mood. A good banner makes a stranger look twice.",
  ].join("\n");
}

export function describePrompt(storeName: string, description: string): string {
  return `Store name: ${storeName}\nWhat the designer said about it: ${description}`;
}

/** The rgb channels of a #rrggbb colour. */
function channels(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * The ink nearest a colour (plain RGB distance) among the inks that read on the ground. A
 * colour that isn't one snaps from the default accent. With no ink that reads, the
 * readable fallback.
 */
export function inkAccent(hex: string, ground: Ground): string {
  const [r, g, b] = channels(HEX.test(hex) ? hex : DEFAULT_LOOK.accent);
  let best: { hex: string; distance: number } | null = null;
  for (const ink of INKS) {
    if (!accentReads(ink.hex, ground)) continue;
    const [ir, ig, ib] = channels(ink.hex);
    const distance = (ir - r) ** 2 + (ig - g) ** 2 + (ib - b) ** 2;
    if (!best || distance < best.distance) best = { hex: ink.hex, distance };
  }
  return best?.hex ?? readableAccent(hex, ground);
}

/**
 * Claude's answer, or null when it isn't a look. Whatever it picks still goes through
 * cleanLook, and its accent is snapped to an ink.
 */
export function parseDescribedLook(text: string, current: StoreLook): StoreLook | null {
  const match = /\{[\s\S]*\}/.exec(text);
  if (!match) return null;
  try {
    const raw = JSON.parse(match[0]) as Record<string, unknown>;
    if (!raw || typeof raw !== "object") return null;
    const look = cleanLook({
      ...current,
      ground: raw.ground,
      font: raw.font,
      awning: raw.awning,
      banner: raw.banner,
    });
    const accent = typeof raw.accent === "string" ? raw.accent.trim() : "";
    return { ...look, accent: inkAccent(accent, look.ground) };
  } catch {
    return null;
  }
}
