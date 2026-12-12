/**
 * What a designer may pick for their brand: the real inks, the colours the house pieces
 * come in, and the spots those pieces print. Pure and browser-safe (no kit.ts runtime, so
 * no zod). The server reads the products in brand-choices.server.ts.
 */
import { colorCodeFor } from "../pod/catalog-product.ts";
import { INKS } from "../studio/inks.ts";

export type BrandChoices = {
  inks: { name: string; hex: string }[];
  garments: { code: string; name: string; hex: string }[];
  spots: { placement: string; title: string }[];
};

/** The part of a product (a synced one or a house blank's hand list) the choices read. */
export type ChoiceSource = {
  colors: readonly { name: string; hex: string; code?: string }[];
  placements: readonly { placement: string; title: string }[];
};

/** Inks in their order; every colour and spot of the products, each once, first one kept. */
export function mergeChoices(products: readonly ChoiceSource[]): BrandChoices {
  const garments = new Map<string, BrandChoices["garments"][number]>();
  const spots = new Map<string, BrandChoices["spots"][number]>();
  for (const product of products) {
    for (const color of product.colors) {
      const code = color.code ?? colorCodeFor(color.name);
      if (!garments.has(code)) garments.set(code, { code, name: color.name, hex: color.hex });
    }
    for (const { placement, title } of product.placements) {
      if (!spots.has(placement)) spots.set(placement, { placement, title });
    }
  }
  return {
    inks: INKS.map(({ name, hex }) => ({ name, hex })),
    garments: [...garments.values()],
    spots: [...spots.values()],
  };
}

/** Picks the kit already holds, still allowed when the choices couldn't all be read. */
export type KitPicks = {
  extra: readonly { name: string; hex: string }[];
  garmentColors: readonly string[];
  markSpots: readonly string[];
};

/** Each distinct key a list offers once, in order. The kit's parser caps the length. */
function firstKept<T>(raw: readonly unknown[], keep: (entry: unknown) => [string, T] | null): T[] {
  const kept = new Map<string, T>();
  for (const entry of raw) {
    const found = keep(entry);
    if (found && !kept.has(found[0])) kept.set(found[0], found[1]);
  }
  return [...kept.values()];
}

/**
 * Brand colours from a picked list: each entry (a hex, or anything with a `hex`) that is an
 * ink or a garment colour, named from the list (ink name first), never from the sender.
 */
export function pickExtras(
  raw: readonly unknown[],
  choices: BrandChoices,
  also: KitPicks["extra"] = [],
): { name: string; hex: string }[] {
  const names = new Map<string, string>();
  for (const { name, hex } of [...choices.inks, ...choices.garments, ...also]) {
    const key = hex.toLowerCase();
    if (!names.has(key)) names.set(key, name);
  }
  return firstKept(raw, (entry) => {
    const hex = typeof entry === "string" ? entry : (entry as { hex?: unknown } | null)?.hex;
    if (typeof hex !== "string") return null;
    const key = hex.trim().toLowerCase();
    const name = names.get(key);
    return name ? [key, { name, hex: key }] : null;
  });
}

/** The codes from a picked list that are on the allowed list, each once. */
export function pickCodes(raw: readonly unknown[], allowed: Iterable<string>): string[] {
  const known = new Set(allowed);
  return firstKept(raw, (entry) =>
    typeof entry === "string" && known.has(entry) ? [entry, entry] : null,
  );
}
