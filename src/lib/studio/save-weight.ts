import type { DesignLayer } from "./layers.ts";

/**
 * Vercel refuses a request over 4.5 MB before our code sees it. A save stops a little
 * under that, in bytes as sent, so the framing around the body still fits.
 */
export const SAVE_LIMIT = 4_200_000;

/**
 * The heaviest picture: its spot, and which of that spot's pictures it is, counted from 1
 * down from the top of the layer list, the order the Layers panel shows them in.
 */
export type HeavyPicture = { placement: string; nth: number };
export type SaveWeight = { bytes: number; over: boolean; heaviest: HeavyPicture | null };

/** The parts of a save body the weight looks into. The rest is only measured. */
export type SaveBody = {
  placement: string;
  layers: DesignLayer[];
  spots?: { placement: string; layers: DesignLayer[]; printFileId?: string | null }[];
  mockupUrl?: string | null;
  [key: string]: unknown;
};

/** How many bytes a save sends, and, when that's too many, the picture to blame. */
export function saveWeight(body: SaveBody): SaveWeight {
  const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
  if (bytes <= SAVE_LIMIT) return { bytes, over: false, heaviest: null };
  let heaviest: HeavyPicture | null = null;
  let longest = 0;
  for (const spot of [{ placement: body.placement, layers: body.layers }, ...(body.spots ?? [])]) {
    let nth = 0;
    for (const layer of [...spot.layers].reverse()) {
      if (layer.type !== "image") continue;
      nth += 1;
      if (layer.src.length > longest) {
        longest = layer.src.length;
        heaviest = { placement: spot.placement, nth };
      }
    }
  }
  return { bytes, over: true, heaviest };
}

/**
 * Weighs a save and, when it's too heavy and may lose a drawn mockup (a data: address,
 * drawn again for free), drops that first and weighs it again.
 */
export function fitSave<T extends SaveBody>(body: T, { dropMockup }: { dropMockup: boolean }): { body: T; weight: SaveWeight } {
  const weight = saveWeight(body);
  if (!weight.over || !dropMockup || !body.mockupUrl?.startsWith("data:")) return { body, weight };
  const lighter = { ...body, mockupUrl: null };
  return { body: lighter, weight: saveWeight(lighter) };
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

/** The note for a save that's too big to send, naming the picture to shrink. */
export function tooBigNote(weight: SaveWeight, spotTitle: (placement: string) => string): string {
  const size = `This piece is too big to save (about ${(weight.bytes / 1_000_000).toFixed(1)} MB; the limit is ${(SAVE_LIMIT / 1_000_000).toFixed(1)}).`;
  if (!weight.heaviest) return `${size} Take a picture off or use smaller files.`;
  const { placement, nth } = weight.heaviest;
  const which = ORDINALS[nth - 1] ?? `number ${nth}`;
  return `${size} The heaviest picture is the ${which} picture on the ${spotTitle(placement)}. Shrink it with Clean it up or use a smaller file.`;
}
