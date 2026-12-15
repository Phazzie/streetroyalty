/**
 * A brand's guide, the printed side of its brand sheet: its colours by name and role, the
 * type on each, its blanks and faces. Pure, and only types from kit.ts, so the browser
 * never loads zod for it. The read is in guide.server.ts.
 */
import { colourName, pickedGarments } from "@/components/stores/brand-draft";
import { DEFAULT_FRONT } from "./fronts.ts";
import type { BrandChoices } from "./brand-choices.ts";
import type { BrandKit } from "./kit.ts";
import { contrastRatio } from "../contrast.ts";
import { pageTitle } from "./platform.ts";
import { posterVars, storeFace, type StoreFace } from "../social/store-face.ts";
import { DEFAULT_LOOK, GROUNDS, type Font } from "../stores/look.ts";

/**
 * The printed name of each store face. The only place it lives: a face the kit can pick
 * one day (the studio's, in 2.1c) only needs an entry here.
 */
export const FACES: Record<Font, string> = {
  loud: "Big Shoulders Display, Black 900",
  narrow: "Big Shoulders Display, Bold 700",
  serif: "Instrument Serif, Italic",
  mono: "Your device's monospace (no download)",
};

/** How many type families the kit sets: Loud and Narrow are one family at two weights. */
export function faceCount(face: { display: Font; body: Font }): number {
  return new Set([face.display, face.body].map((font) => FACES[font].split(",")[0])).size;
}

/** How far type can go on a colour, and in which of the kit's two type colours. */
export type TypeOn = {
  on: "ink" | "ground";
  /** body: 4.5:1 or more. big: 3:1, for 24px and up. none: neither reads. */
  level: "body" | "big" | "none";
  ratio: number;
};

export type GuideColour = {
  role: string;
  name: string;
  hex: string;
  rgb: string;
  typeOn: TypeOn;
};

/** The sheet's own colours and faces: what the page wears on screen. */
export type GuideFace = Pick<
  StoreFace,
  "ground" | "ink" | "accent" | "accentText" | "onAccent" | "display" | "body"
> & { line: string | null };

/** What the guide page gets. Never the raw kit: no ids, no words-we-never-say. */
export type GuideData = {
  name: string;
  handle: string;
  /** A site path: the house mark, or /api/marks/<handle> for anyone else. */
  mark: string;
  /** The card the mark sits on, and its name. */
  markCard: { name: string; hex: string };
  face: GuideFace;
  colours: GuideColour[];
  garments: { name: string; hex: string }[];
  tagline: string;
  /** Published pieces, newest first, without ids. */
  pieces: GuidePiece[];
  /** How many published pieces the brand has, including any the sheet leaves off. */
  pieceCount: number;
  spots: GuideSpot[];
};

/** Newest pieces a guide lists. One rack page, so a long shop still prints. */
export const GUIDE_PIECES_MAX = 48;

export type GuideSpot = { title: string; loud: boolean };

export type GuidePiece = {
  title: string;
  slug: string;
  picture: string | null;
  product: string;
  colour: string;
  spot: string;
};

/** The spots a mark shouts from (front and back of anything); the rest are quiet. */
function loudSpot(placement: string): boolean {
  return /^(?:embroidery_)?(?:front|back)$/.test(placement);
}

/** A spot's printed name: the choices' title, with a stitched front or back told apart. */
export function spotName(
  placement: string,
  spots: readonly { placement: string; title: string }[],
): string {
  const known = spots.find((spot) => spot.placement === placement);
  let title = known?.title ?? placement.replaceAll("_", " ");
  if (known && placement.startsWith("embroidery_") && !/stitched/i.test(title)) {
    title = `${title} (stitched)`;
  }
  return title;
}

/** Where the mark may go, named from the choices, in the kit's order. */
export function guideSpots(
  codes: readonly string[],
  choices: BrandChoices,
): GuideSpot[] {
  return codes.map((placement) => ({
    title: spotName(placement, choices.spots),
    loud: loudSpot(placement),
  }));
}

export type GuidePieceRow = {
  title: string;
  slug: string;
  picture: string | null;
  productName: string;
  colorName: string;
  placement: string;
};

/** One published piece as the guide shows it. A piece with no slug is left out. */
export function guidePiece(row: GuidePieceRow, choices: BrandChoices): GuidePiece | null {
  if (!row.slug) return null;
  return {
    title: row.title,
    slug: row.slug,
    picture: row.picture,
    product: row.productName,
    colour: row.colorName,
    spot: spotName(row.placement, choices.spots),
  };
}

export function rgbOf(hex: string): string {
  const raw = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(raw.slice(at, at + 2), 16));
  return `R ${r} G ${g} B ${b}`;
}

export function typeOn(hex: string, ground: string, ink: string): TypeOn {
  const onInk = contrastRatio(ink, hex);
  const onGround = contrastRatio(ground, hex);
  const on = onInk >= onGround ? "ink" : "ground";
  const ratio = Math.max(onInk, onGround);
  return { on, ratio, level: ratio >= 4.5 ? "body" : ratio >= 3 ? "big" : "none" };
}

/** The colour a label is drawn in on the chip itself, or null: then it sits under the chip. */
export function chipType(
  colour: Pick<GuideColour, "hex" | "typeOn">,
  ground: string,
  ink: string,
): string | null {
  if (colour.typeOn.level !== "body") return null;
  return colour.typeOn.on === "ink" ? ink : ground;
}

/** The ink is bone on every dark ground and black on bone, as the brand sheet says. */
function inkName(kit: BrandKit): string {
  return kit.store.ground === "bone" ? "Black" : "Bone";
}

/** "Type on it: Bone, body text", naming the type colour from the guide's own list. */
export function typeOnLine(
  colour: Pick<GuideColour, "typeOn">,
  colours: readonly Pick<GuideColour, "role" | "name">[],
): string {
  const { on, level } = colour.typeOn;
  if (level === "none") return "Not for type";
  const role = on === "ink" ? "Ink" : "Ground";
  const name = colours.find((each) => each.role === role)?.name ?? role;
  return `Type on it: ${name}, ${level === "body" ? "body text" : "big type only"}`;
}

/** The card the mark sits on: its own, the house's, else the ground. */
export function markCard(kit: BrandKit): string {
  return kit.marks.ground ?? kit.house?.markGround ?? kit.palette.ground;
}

/**
 * Every colour of the kit by role: ground, ink, accent, the accent as type, the line, the
 * mark card, then the rest of its extras under their own names. A mark card that is one of
 * the extras takes its name, and no colour is listed twice.
 */
export function guideColours(kit: BrandKit, choices: BrandChoices): GuideColour[] {
  const { ground, ink, accent, accentText, line, extra } = kit.palette;
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const accentCalled =
    colourName(accent, choices, extra) ??
    (same(accent, DEFAULT_LOOK.accent) ? "House red" : "Accent");
  const rows: { role: string; name: string; hex: string }[] = [
    { role: "Ground", name: GROUNDS[kit.store.ground].label, hex: ground },
    { role: "Ink", name: inkName(kit), hex: ink },
    { role: "Accent", name: accentCalled, hex: accent },
  ];
  if (accentText && !same(accentText, accent)) {
    rows.push({ role: "Accent as type", name: `${accentCalled} as type`, hex: accentText });
  }
  if (line) rows.push({ role: "Line", name: colourName(line, choices) ?? "Line", hex: line });
  const card = markCard(kit);
  if (!same(card, ground)) {
    const twin = extra.find((each) => same(each.hex, card));
    rows.push({
      role: "Mark card",
      name: twin?.name ?? colourName(card, choices) ?? "Mark card",
      hex: card,
    });
  }
  // An extra already on the sheet in a role (the accent, the mark card) isn't listed twice.
  for (const each of extra) {
    if (rows.some((row) => same(row.hex, each.hex))) continue;
    rows.push({ role: "Also prints in", name: each.name, hex: each.hex });
  }
  return rows.map((row) => ({
    ...row,
    hex: row.hex.toLowerCase(),
    rgb: rgbOf(row.hex),
    typeOn: typeOn(row.hex, ground, ink),
  }));
}

/** The blanks the kit prints on, named from the choices. A code nobody knows is left out. */
export function guideGarments(
  codes: readonly string[],
  choices: BrandChoices,
): { name: string; hex: string }[] {
  return pickedGarments(codes, choices).map(({ name, hex }) => ({ name, hex }));
}

export function guideFace(kit: BrandKit): GuideFace {
  const { ground, ink, accent, accentText, onAccent, display, body } = storeFace(kit);
  return {
    ground,
    ink,
    accent,
    accentText,
    onAccent,
    display,
    body,
    line: kit.palette.line ?? null,
  };
}

/** The Save button: the accent with its type when that reads as big type, else ink on ground. */
export function saveButton(face: GuideFace): { fill: string; type: string } {
  return contrastRatio(face.onAccent, face.accent) >= 3
    ? { fill: face.accent, type: face.onAccent }
    : { fill: face.ink, type: face.ground };
}

/** The CSS variables brand-guide.css draws with: the kit's colours and the poster's faces. */
export function guideVars(face: GuideFace): Record<string, string> {
  const fonts = posterVars({ ...face, front: DEFAULT_FRONT, mark: null, extras: [], tagline: "" });
  const button = saveButton(face);
  return {
    "--g-ground": face.ground,
    "--g-ink": face.ink,
    "--g-accent": face.accent,
    "--g-accent-text": face.accentText,
    "--g-line": face.line ?? face.ink,
    "--g-button": button.fill,
    "--g-button-type": button.type,
    "--pf-display": fonts["--pf-display"],
    "--pf-body": fonts["--pf-body"],
    "--pf-display-weight": fonts["--pf-display-weight"],
    "--pf-body-weight": fonts["--pf-body-weight"],
    "--pf-hush-style": fonts["--pf-hush-style"],
    // Only the serif's italic is served; the other faces shout in capitals.
    "--g-display-style": face.display === "serif" ? "italic" : "normal",
    "--g-display-case": face.display === "serif" ? "none" : "uppercase",
  };
}

/** The guide's tab title and search line. No share tags: the site injects its one card. */
export function guideMeta(
  name: string | null | undefined,
): { title?: string; name?: string; content?: string }[] {
  if (!name) return [{ title: pageTitle("Brand guide") }];
  const short = Array.from(name).slice(0, 80).join("");
  return [
    { title: pageTitle(`${short} brand guide`) },
    {
      name: "description",
      content: `The mark, colours, type and pieces of ${short}, on one page you can save as a PDF.`,
    },
  ];
}
