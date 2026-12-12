/**
 * Studio-facing piece rules: which printer is in use, and how a saved product id maps to
 * a printer's catalog id. The pieces are the house blanks in `pod/house-blanks.ts`.
 */
import {
  isSandboxPlacementProduct,
  productForTemplate,
  templateForProduct,
  variantsForTemplate,
  type PrinterId,
} from "../pod/garment-map.ts";
import { printfulVariantFor } from "../pod/house-blanks.ts";
import type { CatalogProduct, PodMode } from "../pod/types.ts";

export type { PrinterId };

export function activePrinter(mode: PodMode): PrinterId {
  return mode === "live" ? "printful" : "sandbox";
}

/**
 * The product's size for a saved size id. A piece made while the shop ran in sandbox
 * keeps its sandbox size id (`tee-heavy-black-m`); live, it maps to the same colour and
 * size of the real Printful product. Every lookup of a saved size goes through here.
 */
export function findVariant(
  product: CatalogProduct,
  printer: PrinterId | string,
  variantId: string | null | undefined,
) {
  if (!variantId) return undefined;
  const wanted = printer === "printful" ? (printfulVariantFor(variantId) ?? variantId) : variantId;
  return product.variants.find((item) => item.id === wanted);
}

/**
 * Template id for a stored product id: a house blank id, or a Printful catalog id of a
 * house blank. An id we have never named returns null so a raw Printful catalog id can
 * still be looked up on its own. In practice mode a Printful catalog id stays the synced
 * piece it was saved on: a product that joined the house list later (943, the full-zip
 * hoodie) keeps its saved Printful sizes, which the house piece's practice ids don't have.
 */
export function resolveTemplateId(id: string, printer?: PrinterId): string | null {
  if (!id) return null;
  if (isSandboxPlacementProduct(id)) return id;
  const sandbox = templateForProduct("sandbox", id);
  if (sandbox && isSandboxPlacementProduct(sandbox)) return sandbox;
  if (printer === "sandbox") return null;
  const live = templateForProduct("printful", id);
  if (live && isSandboxPlacementProduct(live)) return live;
  return null;
}

/**
 * Printer catalog id for a stored product id. A house blank maps to that printer's
 * product. An id that is not one of ours is returned as-is so a live catalog product we
 * have not named can still be ordered.
 */
export function catalogIdFor(
  provider: PrinterId,
  id: string,
  storedCatalogId?: string | null,
): string | null {
  const templateId = resolveTemplateId(id, provider);
  if (templateId) return productForTemplate(provider, templateId);
  const stored = storedCatalogId?.trim();
  if (stored && !resolveTemplateId(stored, provider)) return stored;
  if (id && !resolveTemplateId(id, provider)) return id;
  return null;
}

/** Catalog id to fetch for a stored product id. */
export function catalogLookupId(
  provider: PrinterId,
  id: string,
  storedCatalogId?: string | null,
): string | null {
  return catalogIdFor(provider, id, storedCatalogId);
}

/** A house blank can be ordered only when this printer has a real binding. */
export function isPlacementBound(provider: PrinterId, templateId: string): boolean {
  if (!isSandboxPlacementProduct(templateId)) return false;
  const productId = productForTemplate(provider, templateId);
  if (!productId) return false;
  if (provider === "printful") {
    const variants = variantsForTemplate(provider, templateId);
    return Boolean(variants && variants.length > 0);
  }
  return true;
}
