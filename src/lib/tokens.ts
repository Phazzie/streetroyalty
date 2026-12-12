/**
 * Brand colours and fonts for the places CSS can't reach: emails, canvas pictures, SVG
 * markup and SVG data URLs. The page itself uses the CSS tokens in src/styles.css; the ones
 * that also live here are kept equal by tokens.test.ts.
 *
 * Plain data, safe in the browser and on the server. Colours the site kit owns read from
 * it; the rest are written here once, named by what they are for.
 */
import { PLATFORM_KIT } from "./brand/kits/platform.ts";

const kit = PLATFORM_KIT.palette;

export const COLOR = {
  /** The night ground (--color-night). */
  night: kit.ground,
  /** Bone paper (--color-paper). */
  paper: kit.ink,
  /** A rule or keyline on night (--color-night-line; `line` swaps in a paper band). */
  nightLine: kit.line,
  /** Decoration red, for marks, lines and patches (--color-accent-deco). */
  accentDeco: "#e0182d",
  /** The quiet text role's night value (`subtle` swaps in a paper band). */
  nightSubtle: "#a19c95",
  /** Small print and labels on night: tag labels, email footers, captions (--color-quiet). */
  quiet: "#8d8d94",
  /** The empty frame a picture sits in. */
  frame: "#161618",
  /** The hang tag's cream card (--color-tag-card). */
  tagCard: "#f5ebdd",
  /** The hang tag's ink, also the dark of every code (--color-tag-ink). */
  tagInk: "#17101f",
  /** The pale paper behind a code, and the garment's neck label (--color-tag-paper). */
  tagPaper: "#fffaf2",
  /** The link printed under the code (--color-tag-quiet). */
  tagQuiet: "#4a4a50",
  /** The stripe on the tag's string (--color-tag-stripe). */
  tagStripe: "#d8c8b1",
  /** What shows through the punched hole on screen (--color-tag-hole). */
  tagHole: "#121214",
  /** The story card's second line of type. */
  storyMuted: "#d8d2ca",
  /** The story card's dot grain. */
  storyGrain: "rgb(255 255 255 / 7%)",
  /** The garment drawings. */
  garment: {
    /** The drop shadow under the garment. */
    shadow: "#05020a",
    /** Zips, eyelets and snaps. */
    metal: "#cfc8dc",
    /** Shadow on dark cloth. */
    black: "#000000",
    /** Highlights. */
    white: "#ffffff",
    /** A garment colour that isn't one. */
    fallback: "#141414",
    /** A catalog drawing when the piece has no colour. */
    flat: "#f4f4f4",
  },
} as const;

export const FONT = {
  /** The --font-* tokens, as strings. */
  display: '"Big Shoulders Display", "Archivo Black", sans-serif',
  sans: '"Outfit", "Avenir Next", "Segoe UI", sans-serif',
  serif: '"Instrument Serif", Georgia, serif',
  cond: '"Big Shoulders Display", "Arial Narrow", sans-serif',
  /**
   * Canvas: the story card's condensed italic headlines. Upper case only: the self-hosted
   * Archivo draws a lowercase "h" a hair differently from the Google file it replaced.
   */
  canvasPoster: '"Archivo", "Arial Narrow", sans-serif',
  /** Canvas: the story card's labels. */
  canvasLabel: '"Archivo Black", "Arial Black", sans-serif',
  /** Canvas: the story card's body line. */
  canvasBody: '"Outfit", "Avenir Next", sans-serif',
  /** SVG in an <img> gets no web fonts, so the fallbacks are what draws. */
  svgDisplay: "'Archivo Black','Arial Black','Arial Bold',Impact,'Helvetica Neue',Arial,sans-serif",
  svgBody: "Outfit,'Avenir Next','Segoe UI','Helvetica Neue',Helvetica,Arial,sans-serif",
  /** Mail apps: system faces only. */
  email: "Helvetica,Arial,sans-serif",
} as const;
