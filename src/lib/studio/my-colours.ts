/**
 * My colours: which inks and garment colours the studio offers a designer first, from
 * their brand kit. Pure and safe in the browser; the kit comes in as a type only (kit.ts
 * holds zod, which stays on the server).
 */
import type { BrandKit } from "../brand/kit.ts";
import { colorCodeFor } from "../pod/catalog-product.ts";
import { GROUNDS } from "../stores/look.ts";
import { INKS } from "./inks.ts";
import type { KitColours } from "./studio-kit.ts";

type Swatch = { name: string; hex: string };

const inkName = (hex: string) => INKS.find((item) => item.hex === hex)?.name;
const groundName = (hex: string) => Object.values(GROUNDS).find((item) => item.hex === hex)?.label;

/**
 * The brand's inks and garment codes, or undefined when it picked neither. Inks show only
 * once the brand chose an extra colour: ground, ink and accent alone are the store look's,
 * which every kit has. Not accentText, a screen tweak rather than a brand colour.
 */
export function brandColours(kit: Pick<BrandKit, "palette" | "garmentColors">): KitColours | undefined {
  const { ground, ink, accent, extra } = kit.palette;
  const inks: Swatch[] = [];
  if (extra.length > 0) {
    const named = [
      { name: inkName(ground.toLowerCase()) ?? groundName(ground.toLowerCase()) ?? "Brand ground", hex: ground },
      { name: inkName(ink.toLowerCase()) ?? "Brand ink", hex: ink },
      { name: inkName(accent.toLowerCase()) ?? "Brand accent", hex: accent },
      ...extra,
    ];
    for (const item of named) {
      const hex = item.hex.toLowerCase();
      if (!inks.some((kept) => kept.hex === hex)) inks.push({ name: item.name, hex });
    }
  }
  const garments = [...kit.garmentColors];
  return inks.length > 0 || garments.length > 0 ? { inks, garments } : undefined;
}

/** Whether a garment colour is one the brand prints on. No picks means every colour. */
export function garmentAllowed(variant: { color: string; colorCode?: string }, garments: readonly string[]): boolean {
  return garments.length === 0 || garments.includes(variant.colorCode ?? colorCodeFor(variant.color));
}

/**
 * The swatches an ink picker shows. With no brand inks, the studio list as always. Brand
 * mode: the brand's, plus the current colour when it's off that list, so a picked colour
 * never vanishes. All mode: the brand's, then the rest of the studio list.
 */
export function shownInks({
  inks,
  hasInks,
  showAll,
  value,
}: {
  inks: readonly Swatch[];
  hasInks: boolean;
  showAll: boolean;
  value: string | undefined;
}): readonly Swatch[] {
  if (!hasInks) return inks;
  const has = (hex: string) => inks.some((item) => item.hex === hex);
  if (showAll) return [...inks, ...INKS.filter((item) => !has(item.hex))];
  const current = value?.toLowerCase();
  if (!current || has(current)) return inks;
  return [...inks, { name: inkName(current) ?? "Current colour", hex: current }];
}

/**
 * The garment colour row. With brand picks: brand mode keeps the brand's colours and the
 * picked one, in the blank's order; all mode puts the brand's first. When none of the
 * brand's come on this blank, every colour shows with no switch and `none` set.
 */
export function garmentRow<T extends { color: string; colorCode?: string }>(
  colors: readonly T[],
  garments: readonly string[],
  showAll: boolean,
  picked: string | undefined,
): { colors: readonly T[]; chip: boolean; none: boolean } {
  if (garments.length === 0) return { colors, chip: false, none: false };
  const mine = colors.filter((item) => garmentAllowed(item, garments));
  if (mine.length === 0) return { colors, chip: false, none: true };
  if (showAll) return { colors: [...mine, ...colors.filter((item) => !mine.includes(item))], chip: true, none: false };
  return { colors: colors.filter((item) => mine.includes(item) || item.color === picked), chip: true, none: false };
}
