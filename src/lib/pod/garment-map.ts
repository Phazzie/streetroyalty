/**
 * Template id ↔ printer catalog id. The studio, the cart, sets and the rack
 * speak template ids (`tee-heavy`). Sandbox product ids stay equal to those
 * template ids. The pieces bind to the real Printful products listed in
 * `house-blanks.ts`.
 */
import { HOUSE_BLANKS, HOUSE_BLANK_IDS, houseVariantIds } from "./house-blanks.ts";

export type PrinterId = "sandbox" | "printful";

export type GarmentBinding = {
  templateId: string;
  provider: PrinterId;
  /**
   * The printer's catalog product id. Null when that printer has no verified
   * binding yet. Sandbox ids match the template id. Printful ids are catalog
   * numbers, and only when a public page or the catalog has confirmed them.
   */
  productId: string | null;
  /** Known catalog variant ids, or null when the printer has not published them. */
  variantIds: readonly string[] | null;
};

/** Placement blanks the sandbox sells. Not all-over garments. Each is a real Printful product. */
export const SANDBOX_PLACEMENT_PRODUCT_IDS: readonly string[] = HOUSE_BLANK_IDS;

/** Turns a printer's variant list into strings. Empty and null both mean unknown. */
export function normalizeVariantIds(
  ids: readonly (string | number)[] | null,
): readonly string[] | null {
  if (ids == null) return null;
  if (ids.length === 0) return null;
  return ids.map((id) => String(id));
}

function placementBindings(): GarmentBinding[] {
  return HOUSE_BLANKS.flatMap((blank) => [
    {
      templateId: blank.id,
      provider: "sandbox" as const,
      productId: blank.id,
      // Sandbox variants are `${productId}-{colorCode}-{sizeCode}`.
      variantIds: null,
    },
    {
      templateId: blank.id,
      provider: "printful" as const,
      productId: String(blank.printfulId),
      variantIds: normalizeVariantIds(houseVariantIds(blank)),
    },
  ]);
}

export const GARMENT_BINDINGS: readonly GarmentBinding[] = placementBindings();

export function bindingsFor(
  provider: PrinterId,
  bindings: readonly GarmentBinding[] = GARMENT_BINDINGS,
): GarmentBinding[] {
  return bindings.filter((item) => item.provider === provider);
}

export function templateForProduct(
  provider: PrinterId,
  productId: string,
  bindings: readonly GarmentBinding[] = GARMENT_BINDINGS,
): string | null {
  return (
    bindings.find(
      (item) => item.provider === provider && item.productId != null && item.productId === productId,
    )?.templateId ?? null
  );
}

export function productForTemplate(
  provider: PrinterId,
  templateId: string,
  bindings: readonly GarmentBinding[] = GARMENT_BINDINGS,
): string | null {
  return (
    bindings.find((item) => item.provider === provider && item.templateId === templateId)
      ?.productId ?? null
  );
}

export function variantsForTemplate(
  provider: PrinterId,
  templateId: string,
  bindings: readonly GarmentBinding[] = GARMENT_BINDINGS,
): readonly string[] | null {
  return (
    bindings.find((item) => item.provider === provider && item.templateId === templateId)
      ?.variantIds ?? null
  );
}

export function templateForVariant(
  provider: PrinterId,
  variantId: string,
  bindings: readonly GarmentBinding[] = GARMENT_BINDINGS,
): string | null {
  const listed = bindings.filter(
    (item) => item.provider === provider && item.variantIds?.includes(variantId),
  );
  if (listed.length === 1) return listed[0]?.templateId ?? null;
  if (listed.length > 1) return null;
  if (provider !== "sandbox") return null;
  const matches = bindingsFor("sandbox", bindings)
    .filter((item) => item.productId != null && variantId.startsWith(`${item.productId}-`))
    .sort((a, b) => (b.productId?.length ?? 0) - (a.productId?.length ?? 0));
  return matches[0]?.templateId ?? null;
}

export function isSandboxPlacementProduct(productId: string): boolean {
  return SANDBOX_PLACEMENT_PRODUCT_IDS.includes(productId);
}

/** Chest and sleeve prints. Not an all-over technique. */
const PLACEMENT_TECHNIQUES = new Set(["dtg", "embroidery", "dtflex"]);
/** Cloth that is printed as panels. A digit id alone is not enough to know this. */
const ALLOVER_TECHNIQUES = new Set(["sublimation", "cut-sew", "all-over", "allover"]);

function techniqueKey(value: string): string {
  return value.trim().toLowerCase().replaceAll("_", "-");
}

/**
 * A Printful product is a placement blank only when its catalog techniques say
 * so. An all-over technique never is. An id with no technique list is not
 * one either: a bare number used to count as a tee.
 */
export function isPrintfulPlacementProduct(
  productId: string,
  techniques: readonly string[],
): boolean {
  const bound = templateForProduct("printful", productId);
  if (bound) return isSandboxPlacementProduct(bound);
  const keys = techniques.map(techniqueKey).filter(Boolean);
  if (keys.length === 0) return false;
  if (keys.some((key) => ALLOVER_TECHNIQUES.has(key))) return false;
  return keys.every((key) => PLACEMENT_TECHNIQUES.has(key));
}
