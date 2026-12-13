/**
 * The label's own launch pieces: Street Royalty's first drop, on the six real
 * Printful blanks the studio sells. Each piece is ordinary studio text, so it
 * prints, prices and remixes exactly like a piece anyone makes in the studio.
 *
 * The print files for these layers are rendered by the studio's own exporter
 * (`node scripts/label/render-launch.mjs`) and kept in ./prints. Change a piece
 * here, run that script, and commit both.
 *
 * Street Royalty's own pieces are kept here but are off the rack: see `LABEL_ON_RACK`.
 */
import cheyMark from "./art/chey-mark.png?inline";

export type LaunchLine = {
  text: string;
  color: string;
  x?: number;
  y: number;
  scale: number;
  rotation?: number;
  font?: "Archivo Black" | "Outfit";
  arc?: number;
  outline?: boolean;
  tracking?: number;
};

/** A picture on a spot, from ./art. Placed like a studio picture layer. */
export type LaunchArt = { art: keyof typeof ART; x?: number; y: number; scale: number; rotation?: number };

export type LaunchSpot = { placement: string; lines: (LaunchLine | LaunchArt)[] };

/** Artwork the label's pieces print, as PNG data URLs. */
export const ART = {
  "chey-mark": cheyMark,
} as const;

export type LaunchPiece = {
  /** Stable key. A piece is made once per key and never again. */
  key: string;
  title: string;
  /** House blank id from src/lib/pod/house-blanks.ts. */
  blank: string;
  /** Colour code on that blank. */
  color: string;
  /** The first spot is the main one. */
  spots: LaunchSpot[];
  /** Whose shop the piece goes in. Street Royalty's own when left out. */
  maker?: MakerKey;
};

export const LABEL_MAKER = {
  id: "label-street-royalty",
  handle: "streetroyalty",
  name: "Street Royalty",
  bio: "The label's own pieces. Crown never came off.",
} as const;

/** Cheyenne's line. Its pieces sit in its own shop, at /m/cheysociety and /chey. */
export const CHEY_MAKER = {
  id: "label-chey-society",
  handle: "cheysociety",
  name: "Chey Society",
  bio: "Black and red. Made to order.",
} as const;

export const MAKERS = { label: LABEL_MAKER, chey: CHEY_MAKER } as const;
export type MakerKey = keyof typeof MAKERS;

export function pieceMaker(piece: Pick<LaunchPiece, "maker">) {
  return MAKERS[piece.maker ?? "label"];
}

/**
 * Street Royalty's launch pieces have been off the rack since the Chey Society rename
 * (ticket 1.8). Nothing is deleted: set this to true and the next server start puts
 * them back. Chey Society's pieces are always on the rack.
 */
export const LABEL_ON_RACK: boolean = false;

/** True when a launch piece belongs on the rack. */
export function onRack(piece: Pick<LaunchPiece, "maker">, labelOnRack = LABEL_ON_RACK): boolean {
  return (piece.maker ?? "label") !== "label" || labelOnRack;
}

const LIME = "#d6ff3c";
const PINK = "#ff2d95";
const CREAM = "#f5ebdd";
const PLUM = "#2a1745";
const PEACH = "#ff9e7a";
const NIGHT = "#17101f";

export const LAUNCH_PIECES: readonly LaunchPiece[] = [
  {
    key: "crown-never-came-off",
    title: "Crown Never Came Off Hoodie",
    blank: "hoodie-pullover",
    color: "lavender",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "CROWN NEVER", color: PLUM, y: 0.36, scale: 1.05, arc: 28 },
          { text: "CAME OFF", color: PLUM, y: 0.58, scale: 1.25 },
        ],
      },
      {
        placement: "back",
        lines: [
          { text: "STREET", color: PLUM, y: 0.3, scale: 1.6, outline: true, tracking: 0.06 },
          { text: "ROYALTY", color: PLUM, y: 0.5, scale: 1.6 },
          { text: "just dressing it", color: PLUM, y: 0.68, scale: 0.6, font: "Outfit" },
        ],
      },
    ],
  },
  {
    key: "do-better-look-fly",
    title: "Do Better Look Fly Tee",
    blank: "tee-heavy",
    color: "black",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "DO BETTER", color: LIME, y: 0.3, scale: 1.35, rotation: -6 },
          { text: "look fly doing it", color: PINK, y: 0.47, scale: 0.75, rotation: -6, font: "Outfit" },
        ],
      },
    ],
  },
  {
    key: "soft-life-hard-lessons",
    title: "Soft Life Hard Lessons Hoodie",
    blank: "hoodie-pullover",
    color: "bone",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "SOFT LIFE", color: "#7c5cff", y: 0.38, scale: 1.3, tracking: 0.04 },
          { text: "HARD LESSONS", color: "#7c5cff", y: 0.58, scale: 1.25, outline: true },
        ],
      },
      {
        placement: "sleeve_left",
        lines: [{ text: "SR", color: "#7c5cff", y: 0.12, scale: 1.4 }],
      },
    ],
  },
  {
    key: "second-chances",
    title: "Second Chances Crew",
    blank: "crew-sweat",
    color: "agave",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "SECOND", color: PEACH, y: 0.28, scale: 1.5, outline: true },
          { text: "CHANCES", color: PEACH, y: 0.46, scale: 1.5 },
          { text: "FIRST CLASS", color: NIGHT, y: 0.64, scale: 0.7, tracking: 0.3 },
        ],
      },
    ],
  },
  {
    key: "clash-on-purpose",
    title: "Clash On Purpose Tee",
    blank: "tee-heavy",
    color: "chalky-mint",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "CLASH", color: PINK, y: 0.3, scale: 1.9, rotation: -10 },
          { text: "ON PURPOSE", color: "#3d3aff", y: 0.5, scale: 0.95, rotation: 8 },
        ],
      },
    ],
  },
  {
    key: "own-rules",
    title: "Own Rules Long Sleeve",
    blank: "longsleeve-block",
    color: "violet",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "NOT THEIR RULES", color: CREAM, y: 0.26, scale: 0.75, tracking: 0.18 },
          { text: "OWN", color: CREAM, y: 0.42, scale: 2.1 },
          { text: "RULES", color: CREAM, y: 0.62, scale: 2.1, outline: true },
        ],
      },
      {
        placement: "sleeve_right",
        lines: [{ text: "ROYALTY", color: CREAM, y: 0.5, scale: 0.8, rotation: 90 }],
      },
    ],
  },
  {
    key: "royal-leg",
    title: "Royal Leg Joggers",
    blank: "jogger-court",
    color: "black",
    spots: [
      {
        placement: "leg_front_left",
        // A leg is tall and thin, so the word runs down it one letter at a time.
        lines: [..."ROYAL"].map((letter, index) => ({
          text: letter,
          color: LIME,
          y: 0.18 + index * 0.16,
          scale: 0.95,
        })),
      },
    ],
  },
  {
    key: "paid-in-full",
    title: "Paid In Full Tote",
    blank: "tote-corner",
    color: "oyster",
    spots: [
      {
        placement: "front",
        lines: [
          { text: "PAID", color: NIGHT, y: 0.32, scale: 1.8 },
          { text: "IN FULL", color: NIGHT, y: 0.54, scale: 1.4, outline: true },
          { text: "street royalty", color: "#d2463c", y: 0.74, scale: 0.6, font: "Outfit" },
        ],
      },
    ],
  },
];

const BONE = "#f2ece4";
const CHEY_RED = "#e0182d";

/** Chey Society's first pieces: her mark on real black blanks. */
export const CHEY_PIECES: readonly LaunchPiece[] = [
  {
    key: "chey-mark-hoodie",
    title: "Chey Society Mark Hoodie",
    blank: "hoodie-pullover",
    color: "black",
    maker: "chey",
    spots: [
      { placement: "front", lines: [{ art: "chey-mark", x: 0.7, y: 0.2, scale: 0.42 }] },
      {
        placement: "back",
        lines: [
          { art: "chey-mark", y: 0.34, scale: 1.5 },
          { text: "CHEY SOCIETY", color: BONE, y: 0.66, scale: 1.05, tracking: 0.08 },
        ],
      },
    ],
  },
  {
    key: "chey-mark-tee",
    title: "Chey Society Mark Tee",
    blank: "tee-heavy",
    color: "black",
    maker: "chey",
    spots: [{ placement: "front", lines: [{ art: "chey-mark", x: 0.7, y: 0.16, scale: 0.42 }] }],
  },
  {
    key: "chey-society-crew",
    title: "Chey Society Crew",
    blank: "crew-sweat",
    color: "black",
    maker: "chey",
    spots: [
      {
        placement: "front",
        lines: [
          { art: "chey-mark", y: 0.3, scale: 1.05 },
          { text: "CHEY", color: BONE, y: 0.62, scale: 1.4, tracking: 0.12 },
          { text: "SOCIETY", color: CHEY_RED, y: 0.8, scale: 0.72, tracking: 0.24 },
        ],
      },
    ],
  },
  {
    key: "chey-mark-joggers",
    title: "Chey Society Joggers",
    blank: "jogger-court",
    color: "black",
    maker: "chey",
    spots: [{ placement: "leg_front_left", lines: [{ art: "chey-mark", y: 0.16, scale: 0.9 }] }],
  },
];

/** Every piece the shop stocks itself, both shops. */
export const ALL_LAUNCH_PIECES: readonly LaunchPiece[] = [...LAUNCH_PIECES, ...CHEY_PIECES];

/** Studio layers for one spot. */
export function launchLayers(spot: LaunchSpot) {
  return spot.lines.map((line, index) =>
    "art" in line
      ? {
          id: `${spot.placement}-${index}`,
          type: "image" as const,
          src: ART[line.art],
          x: line.x ?? 0.5,
          y: line.y,
          scale: line.scale,
          rotation: line.rotation ?? 0,
        }
      : textLayer(spot, line, index),
  );
}

function textLayer(spot: LaunchSpot, line: LaunchLine, index: number) {
  return {
    id: `${spot.placement}-${index}`,
    type: "text" as const,
    text: line.text,
    font: line.font ?? "Archivo Black",
    color: line.color,
    x: line.x ?? 0.5,
    y: line.y,
    scale: line.scale,
    rotation: line.rotation ?? 0,
    ...(line.arc ? { arc: line.arc } : {}),
    ...(line.outline ? { outline: true } : {}),
    ...(line.tracking ? { tracking: line.tracking } : {}),
  };
}

/** File name of one spot's print file in ./prints. */
export function printName(piece: Pick<LaunchPiece, "key">, placement: string): string {
  return `${piece.key}.${placement}.png`;
}
