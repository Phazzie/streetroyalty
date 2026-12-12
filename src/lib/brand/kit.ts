/**
 * The brand kit: one checked description of a brand (its name, mark, colours, fonts and
 * voice). A designer's kit grows out of the store look they already save, so the look and
 * the kit never disagree. House kits (Chey Society, the site itself) live in ./kits.
 *
 * A mark is held as a reference string (MarkRef), so moving logos to file storage later
 * changes the value, not the kit's shape. A store's kit may only hold the small data-URL
 * logo its look takes today; site paths are for house kits only, and https links for nobody.
 *
 * Only this file uses zod, and nothing the browser loads imports it yet.
 */
import { z } from "zod";
import {
  AWNINGS,
  DEFAULT_LOOK,
  FONTS,
  GROUNDS,
  cleanLook,
  readableAccent,
  type Awning,
  type Font,
  type Ground,
  type StoreLook,
} from "../stores/look.ts";

export const KIT_VERSION = 1;

/** Who wrote the kit. A store's kit is never trusted with site paths or site settings. */
export type KitTrust = "user" | "house";

const HEX = /^#[0-9a-f]{6}$/i;
/** A picture the site ships, like /chey/chy-eye.svg. No "..", no "//", one dot. */
const SITE_PATH = /^\/(?:[\w-]+\/)*[\w-]+\.(?:svg|png|jpe?g|webp)$/;
const CODE = /^[\w-]{1,40}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

const EXTRA_MAX = 5;
const GARMENT_COLORS_MAX = 40;
const AVOID_WORDS_MAX = 20;
const MARK_SPOTS_MAX = 10;

const groundKeys = Object.keys(GROUNDS) as [Ground, ...Ground[]];
const fontKeys = Object.keys(FONTS) as [Font, ...Font[]];
const awningKeys = Object.keys(AWNINGS) as [Awning, ...Awning[]];

/** One line of text: no control characters, single spaces, at most `max` long. */
function oneLine(max: number) {
  return z.string().transform((text) =>
    text
      .replace(/\p{Cc}/gu, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, max),
  );
}

const hex = z.string().trim().regex(HEX).toLowerCase();

/** A list that keeps its good entries, each once, and drops the rest. */
function list<T>(item: z.ZodType<T>, max: number) {
  return z
    .array(z.unknown())
    .transform((raw) => {
      const kept: T[] = [];
      for (const entry of raw) {
        const parsed = item.safeParse(entry);
        if (!parsed.success) continue;
        if (kept.some((have) => JSON.stringify(have) === JSON.stringify(parsed.data))) continue;
        kept.push(parsed.data);
      }
      return kept.slice(0, max);
    })
    .readonly()
    .catch(() => []);
}

/** A store's logo: exactly what its look accepts today (a small PNG, JPEG or WebP data URL). */
const storeMark = z
  .string()
  .refine((mark) => cleanLook({ logo: mark }).logo === mark, "not a logo a store look takes");
const houseMark = z.union([storeMark, z.string().regex(SITE_PATH)]);

const ground = GROUNDS[DEFAULT_LOOK.ground];

function kitSchema(mark: typeof storeMark | typeof houseMark) {
  return z.object({
    version: z.literal(KIT_VERSION).catch(KIT_VERSION),
    id: z
      .string()
      .trim()
      .regex(/^[\w-]{0,80}$/)
      .catch(""),
    name: oneLine(80).catch(""),
    handle: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^\w{0,40}$/)
      .catch(""),
    marks: z
      .object({
        /** Null when the brand has no mark yet. */
        primary: mark.nullable().catch(null),
        icon: mark.optional().catch(undefined),
        /** The card the mark sits on. */
        ground: hex.optional().catch(undefined),
      })
      .catch(() => ({ primary: null })),
    palette: z
      .object({
        ground: hex.catch(ground.hex),
        ink: hex.catch(ground.ink),
        accent: hex.catch(DEFAULT_LOOK.accent),
        /** The accent as a line of type, when the accent itself is too loud for text. */
        accentText: hex.optional().catch(undefined),
        line: hex.optional().catch(undefined),
        extra: list(z.object({ name: oneLine(40).pipe(z.string().min(1)), hex }), EXTRA_MAX),
      })
      .catch(() => ({
        ground: ground.hex,
        ink: ground.ink,
        accent: DEFAULT_LOOK.accent,
        extra: [],
      })),
    /** Garment colour codes the brand prints on. Empty means all of them. */
    garmentColors: list(z.string().regex(CODE), GARMENT_COLORS_MAX),
    type: z
      .object({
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
    /** The rest of a store's look. Its accent is palette.accent and its logo marks.primary. */
    store: z
      .object({
        ground: z.enum(groundKeys).catch(DEFAULT_LOOK.ground),
        font: z.enum(fontKeys).catch(DEFAULT_LOOK.font),
        awning: z.enum(awningKeys).catch(DEFAULT_LOOK.awning),
        banner: z.unknown().transform((banner) => cleanLook({ banner }).banner),
        lead: z
          .unknown()
          .transform((lead) => cleanLook({ lead }).lead)
          .readonly(),
      })
      .catch(() => storeOf(DEFAULT_LOOK)),
  });
}

const SCHEMAS = {
  user: kitSchema(storeMark),
  house: kitSchema(houseMark).extend({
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

function storeOf(look: StoreLook): Omit<StoreLook, "accent" | "logo"> {
  return {
    ground: look.ground,
    font: look.font,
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
 * A kit from anywhere (the database, a form, Claude). Never throws: each bad field falls
 * back to a safe default on its own, the way cleanLook does for a look. A store's kit keeps
 * its colours to its ground menu, with an accent that reads on the ground.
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

/** Today's store look as a v1 kit. */
export function kitFromLook(look: StoreLook, store: { name: string; handle: string }): BrandKit {
  const ground = GROUNDS[look.ground];
  return {
    version: KIT_VERSION,
    id: store.handle,
    name: store.name,
    handle: store.handle,
    marks: { primary: look.logo },
    palette: { ground: ground.hex, ink: ground.ink, accent: look.accent, extra: [] },
    garmentColors: [],
    type: { display: look.font, body: look.font },
    voice: { tagline: "", avoidWords: [] },
    rules: { markSpots: [] },
    store: storeOf(look),
  };
}

/** A kit back to the store look the store page reads. Cleaned, so it is always safe. */
export function lookFromKit(kit: BrandKit): StoreLook {
  return cleanLook({
    ground: kit.store.ground,
    accent: kit.palette.accent,
    font: kit.store.font,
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
