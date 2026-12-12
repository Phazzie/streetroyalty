/**
 * The brand kit: one checked description of a brand (its name, mark, colours, fonts and
 * voice). A designer's kit grows out of the store look they already save, so the look and
 * the kit never disagree. House kits (Chey Society, the site itself) live in ./kits.
 *
 * Read a stored kit or look with readKit. It handles a look saved before kits, refuses a
 * kit newer than this code, and takes the store's name and handle from the store row.
 *
 * A mark is held as a reference string (MarkRef), so moving logos to file storage later
 * changes the value, not the kit's shape. A store's kit may only hold the small data-URL
 * logo its look takes today; site paths are for house kits only, and https links for nobody.
 *
 * Each value has one owner. The font is type.display (a store look's font reads from it).
 * In a store's kit palette.ground and palette.ink come from store.ground, and parseKit
 * enforces it. A house kit may set palette.ground off the ground menu (the site's own
 * #0a0a0b); its store.ground is then just the nearest menu ground, for a store page.
 *
 * Only this file uses zod, and nothing the browser loads imports it yet.
 */
import { z } from "zod";
import {
  AWNINGS,
  DEFAULT_LOOK,
  FONTS,
  GROUNDS,
  HEX,
  cleanLine,
  cleanLook,
  readableAccent,
  type Awning,
  type Font,
  type Ground,
  type StoreLook,
} from "../stores/look.ts";
import { DEFAULT_FRONT, STORE_FRONTS } from "./fronts.ts";

export const KIT_VERSION = 1;

/** Who wrote the kit. A store's kit is never trusted with site paths or site settings. */
export type KitTrust = "user" | "house";

/** A picture the site ships, like /chey/chy-eye.svg. No "..", no "//", one dot. */
const SITE_PATH = /^\/(?:[\w-]+\/)*[\w-]+\.(?:svg|png|jpe?g|webp)$/;
const CODE = /^[\w-]{1,40}$/;
const HANDLE = /^\w{0,40}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;
const NAME_MAX = 80;

const EXTRA_MAX = 5;
const GARMENT_COLORS_MAX = 40;
const AVOID_WORDS_MAX = 20;
const MARK_SPOTS_MAX = 10;
/** How far into a list we look for good entries, so a huge list costs no more than a short one. */
const LIST_LOOKAHEAD = 10;

const groundKeys = Object.keys(GROUNDS) as [Ground, ...Ground[]];
const fontKeys = Object.keys(FONTS) as [Font, ...Font[]];
const awningKeys = Object.keys(AWNINGS) as [Awning, ...Awning[]];

function oneLine(max: number) {
  return z.string().transform((text) => cleanLine(text, max));
}

function cleanHandle(handle: string): string {
  const wanted = handle.trim().toLowerCase();
  return HANDLE.test(wanted) ? wanted : "";
}

const hex = z.string().trim().regex(HEX).toLowerCase();

/**
 * A list that keeps its first `max` good entries, each once, and drops the rest. It looks
 * at no more than max * LIST_LOOKAHEAD entries, however long the list is.
 */
function list<T>(item: z.ZodType<T>, max: number) {
  return z
    .unknown()
    .transform((raw) => {
      const kept: T[] = [];
      if (!Array.isArray(raw)) return kept;
      const seen = new Set<string>();
      const end = Math.min(raw.length, max * LIST_LOOKAHEAD);
      for (let index = 0; index < end && kept.length < max; index++) {
        const parsed = item.safeParse(raw[index]);
        if (!parsed.success) continue;
        const key = JSON.stringify(parsed.data);
        if (seen.has(key)) continue;
        seen.add(key);
        kept.push(parsed.data);
      }
      return kept;
    })
    .readonly();
}

/** A store's logo: exactly what its look accepts today (a small PNG, JPEG or WebP data URL). */
const storeMark = z
  .string()
  .refine((mark) => cleanLook({ logo: mark }).logo === mark, "not a logo a store look takes");
const houseMark = z.union([storeMark, z.string().regex(SITE_PATH)]);

const ground = GROUNDS[DEFAULT_LOOK.ground];
const basePalette = {
  ground: hex.catch(ground.hex),
  ink: hex.catch(ground.ink),
  accent: hex.catch(DEFAULT_LOOK.accent),
  extra: list(z.object({ name: oneLine(40).pipe(z.string().min(1)), hex }), EXTRA_MAX),
};
const defaultPalette = () => ({
  ground: ground.hex,
  ink: ground.ink,
  accent: DEFAULT_LOOK.accent,
  extra: [],
});

const common = {
  version: z.literal(KIT_VERSION).catch(KIT_VERSION),
  id: z
    .string()
    .trim()
    .regex(/^[\w-]{0,80}$/)
    .catch(""),
  name: oneLine(NAME_MAX).catch(""),
  handle: z.string().transform(cleanHandle).catch(""),
  /** Garment colour codes the brand prints on. Empty means all of them. */
  garmentColors: list(z.string().regex(CODE), GARMENT_COLORS_MAX),
  type: z
    .object({
      /** Also the store page's font. */
      display: z.enum(fontKeys).catch(DEFAULT_LOOK.font),
      body: z.enum(fontKeys).catch(DEFAULT_LOOK.font),
    })
    .catch(() => ({ display: DEFAULT_LOOK.font, body: DEFAULT_LOOK.font })),
  voice: z
    .object({
      tagline: oneLine(120).catch(""),
      avoidWords: list(oneLine(40).pipe(z.string().min(1)), AVOID_WORDS_MAX),
    })
    .catch(() => ({ tagline: "", avoidWords: [] })),
  rules: z
    .object({
      /** Print spots the mark may go on, like "front" or "back". */
      markSpots: list(z.string().regex(CODE), MARK_SPOTS_MAX),
    })
    .catch(() => ({ markSpots: [] })),
  /** The rest of a store's look: accent is palette.accent, logo marks.primary, font type.display. */
  store: z
    .object({
      ground: z.enum(groundKeys).catch(DEFAULT_LOOK.ground),
      awning: z.enum(awningKeys).catch(DEFAULT_LOOK.awning),
      banner: z.unknown().transform((banner) => cleanLook({ banner }).banner),
      lead: z
        .unknown()
        .transform((lead) => cleanLook({ lead }).lead)
        .readonly(),
    })
    .catch(() => storeOf(DEFAULT_LOOK)),
  /** Which store front the page wears. Top level, so a look (which owns `store`) never drops it. */
  front: z.enum(STORE_FRONTS).catch(DEFAULT_FRONT),
};

const SCHEMAS = {
  // A store's kit: no text red, line colour or mark card yet, since nothing checks their contrast.
  user: z.object({
    ...common,
    marks: z
      .object({
        /** Null when the brand has no mark yet. */
        primary: storeMark.nullable().catch(null),
        icon: storeMark.optional().catch(undefined),
      })
      .catch(() => ({ primary: null })),
    palette: z.object(basePalette).catch(defaultPalette),
  }),
  house: z.object({
    ...common,
    marks: z
      .object({
        primary: houseMark.nullable().catch(null),
        icon: houseMark.optional().catch(undefined),
        /** The card the mark sits on. */
        ground: hex.optional().catch(undefined),
      })
      .catch(() => ({ primary: null })),
    palette: z
      .object({
        ...basePalette,
        /** The accent as a line of type, when the accent itself is too loud for text. */
        accentText: hex.optional().catch(undefined),
        line: hex.optional().catch(undefined),
      })
      .catch(defaultPalette),
    /** Only the site's own kit has these. */
    site: z
      .object({
        shortName: oneLine(30).catch(""),
        themeColor: hex.catch(ground.hex),
        contactEmail: z.string().trim().max(120).regex(EMAIL).catch(""),
      })
      .optional()
      .catch(undefined),
    /** Only house brands (the label's own shops) have these. */
    house: z
      .object({
        makerId: z
          .string()
          .regex(/^[\w-]{1,80}$/)
          .catch(""),
        markGround: hex.catch(ground.hex),
      })
      .optional()
      .catch(undefined),
  }),
};

export type BrandKit = z.output<(typeof SCHEMAS)["house"]>;
/** Where a mark points: a data URL or a site path today, a file storage link one day. */
export type MarkRef = NonNullable<BrandKit["marks"]["primary"]>;

function storeOf(look: StoreLook): Omit<StoreLook, "accent" | "logo" | "font"> {
  return {
    ground: look.ground,
    awning: look.awning,
    banner: look.banner,
    lead: [...look.lead],
  };
}

/** Leaves out optional fields that came out empty, so a kit compares equal to its source. */
function withoutEmpty<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/**
 * A v1 kit from anywhere. Never throws: each bad field falls back to a safe default on its
 * own, the way cleanLook does for a look. A store's kit keeps its colours to its ground
 * menu, with an accent that reads on the ground. Its id, name and handle are whatever the
 * sender wrote; readKit replaces them from the store row. For anything stored, use readKit.
 */
export function parseKit(input: unknown, trust: KitTrust = "user"): BrandKit {
  let parsed;
  try {
    parsed = SCHEMAS[trust].safeParse(input);
  } catch {
    // An input whose own getters throw.
    parsed = null;
  }
  if (!parsed?.success) return defaultKit();
  const kit = parsed.data as BrandKit;
  const marks = withoutEmpty(kit.marks);
  const palette = withoutEmpty(kit.palette);
  if (trust === "user") {
    const ground = GROUNDS[kit.store.ground];
    palette.ground = ground.hex;
    palette.ink = ground.ink;
    palette.accent = readableAccent(palette.accent, kit.store.ground);
  }
  return withoutEmpty({ ...kit, marks, palette });
}

export type KitRead =
  { ok: true; kit: BrandKit } | { ok: false; error: "newer-version" | "unknown-version" };

/** The store row's own name and handle, which win over whatever a kit says. */
function identity(store: { name: string; handle: string }) {
  const handle = cleanHandle(store.handle);
  return { id: handle, name: cleanLine(store.name, NAME_MAX), handle };
}

/**
 * The way in for a stored kit (stores.kit_json or look_json, as text or parsed). A look
 * saved before kits (no version) becomes a kit; a v1 kit is parsed; a newer or unknown
 * version is refused, never downgraded. For a store's kit the id, name and handle always come from
 * the store row, so the server overwrites whatever the browser sent.
 */
export function readKit(
  raw: unknown,
  store: { name: string; handle: string },
  trust: KitTrust = "user",
): KitRead {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw || "{}");
    } catch {
      value = {};
    }
  }
  const version =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>).version
      : undefined;
  if (version === undefined) return { ok: true, kit: kitFromLook(cleanLook(value), store) };
  if (version !== KIT_VERSION) {
    const newer = typeof version === "number" && version > KIT_VERSION;
    return { ok: false, error: newer ? "newer-version" : "unknown-version" };
  }
  const kit = parseKit(value, trust);
  return { ok: true, kit: trust === "user" ? { ...kit, ...identity(store) } : kit };
}

/** Today's store look as a v1 kit. */
export function kitFromLook(look: StoreLook, store: { name: string; handle: string }): BrandKit {
  const ground = GROUNDS[look.ground];
  return {
    version: KIT_VERSION,
    ...identity(store),
    marks: { primary: look.logo },
    palette: { ground: ground.hex, ink: ground.ink, accent: look.accent, extra: [] },
    garmentColors: [],
    type: { display: look.font, body: look.font },
    voice: { tagline: "", avoidWords: [] },
    rules: { markSpots: [] },
    store: storeOf(look),
    front: DEFAULT_FRONT,
  };
}

/**
 * A kit with a look's fields put in, the way kitFromLook fills them: mark, ground, ink,
 * accent, fonts and the store block. Everything a look doesn't hold stays the kit's. A body
 * face that matched the headline follows the look's font; one picked on its own stays.
 */
export function kitWithLook(kit: BrandKit, look: StoreLook): BrandKit {
  const ground = GROUNDS[look.ground];
  return {
    ...kit,
    marks: { ...kit.marks, primary: look.logo },
    palette: { ...kit.palette, ground: ground.hex, ink: ground.ink, accent: look.accent },
    type: {
      display: look.font,
      body: kit.type.body === kit.type.display ? look.font : kit.type.body,
    },
    store: storeOf(look),
  };
}

/**
 * A kit with a look's fields put in, the way kitFromLook fills them: mark, ground, ink,
 * accent, fonts and the store block. Everything a look doesn't hold stays the kit's.
 */
export function kitWithLook(kit: BrandKit, look: StoreLook): BrandKit {
  const ground = GROUNDS[look.ground];
  return {
    ...kit,
    marks: { ...kit.marks, primary: look.logo },
    palette: { ...kit.palette, ground: ground.hex, ink: ground.ink, accent: look.accent },
    type: { display: look.font, body: look.font },
    store: storeOf(look),
  };
}

/** A kit back to the store look the store page reads. Cleaned, so it is always safe. */
export function lookFromKit(kit: BrandKit): StoreLook {
  return cleanLook({
    ground: kit.store.ground,
    accent: kit.palette.accent,
    font: kit.type.display,
    awning: kit.store.awning,
    banner: kit.store.banner,
    logo: kit.marks.primary,
    lead: kit.store.lead,
  });
}

function defaultKit(): BrandKit {
  return kitFromLook(DEFAULT_LOOK, { name: "", handle: "" });
}

/** What a missing or unreadable kit becomes: the default look, with no name yet. */
export const DEFAULT_KIT: BrandKit = defaultKit();
