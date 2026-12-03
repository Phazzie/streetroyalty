import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CatalogProduct, PrintArea } from "@/lib/pod/types";
import { getCatalogProduct, listCatalog } from "@/lib/studio/api";
import {
  colorSwatches,
  keepPlacement,
  printAreaFor,
  sizesInColor,
  type CatalogCard,
} from "@/lib/studio/blanks";
import { defaultGarment, type GarmentDesign } from "@/lib/studio/garments";
import { garmentInk, restoreInk, restoreNote, swapForAllOver, swapNote, type InkSwap } from "@/lib/studio/ink";
import { studioErrorText } from "@/lib/studio/notes";
import type { DesignState } from "@/components/studio/use-design";

/**
 * The blank under the design: the catalog, the picked blank, its colour and size, and
 * the panels of an all-over piece. Changing blank keeps the spot when the new blank
 * has it, and swaps lime ink that would vanish on an all-over body.
 */
export function useBlank({
  designId,
  pieceId = "",
  design,
  onNote,
}: {
  designId: string;
  /** A piece picked on the All pieces screen. A fresh design starts on it. */
  pieceId?: string;
  design: DesignState;
  onNote: (text: string) => void;
}) {
  const { placement, setPlacement, layers, setLayers } = design;
  const [catalog, setCatalog] = useState<CatalogCard[]>([]);
  const [product, setProduct] = useState<CatalogProduct | null>(null);
  const [variantId, setVariantId] = useState("");
  const [garment, setGarment] = useState<GarmentDesign | null>(null);

  /** Puts the piece on another blank. Resolves with the blank's full detail. */
  const chooseProduct = useCallback(
    async (productId: string, nextVariant?: string): Promise<CatalogProduct> => {
      const detail = await getCatalogProduct({ data: { productId } });
      setProduct(detail);
      const variant = detail.variants.find((item) => item.id === nextVariant) ?? detail.variants[0];
      setVariantId(variant?.id ?? "");
      setPlacement((current) => keepPlacement(detail, current));
      return detail;
    },
    [setPlacement],
  );

  // A fresh piece starts on the piece picked on the All pieces screen, else on the
  // catalog's first blank. Kept in a ref so a new note handler never reloads the catalog.
  const note = useRef(onNote);
  note.current = onNote;
  useEffect(() => {
    void listCatalog({ data: { offset: 0, limit: 24 } })
      .then(async (page) => {
        setCatalog(page.products);
        if (designId) return;
        const first = page.products[0]?.id;
        if (pieceId) {
          try {
            await chooseProduct(pieceId);
            return;
          } catch (error) {
            note.current(`That piece can't be opened right now (${studioErrorText(error)}). Here's a house piece instead.`);
          }
        }
        if (first) await chooseProduct(first);
      })
      .catch((error) => note.current(studioErrorText(error)));
  }, [chooseProduct, designId, pieceId]);

  // The picker always offers the piece on screen, even one from beyond the house shelf.
  const offered = useMemo<CatalogCard[]>(() => {
    if (!product || catalog.some((item) => item.id === product.id)) return catalog;
    return [
      {
        id: product.id,
        name: product.name,
        type: product.type,
        ...(product.imageUrl ? { imageUrl: product.imageUrl } : {}),
        ...(product.construction ? { construction: product.construction } : {}),
      },
      ...catalog,
    ];
  }, [catalog, product]);

  const variant = product?.variants.find((item) => item.id === variantId) ?? null;
  const colors = colorSwatches(product);
  const sizes = sizesInColor(product, variant);
  const area: PrintArea = useMemo(() => printAreaFor(variant, placement), [placement, variant]);
  const areaFor = (key: string): PrintArea => printAreaFor(variant, key);
  const aop = product?.construction === "aop" && Boolean(product.aopTemplateId);
  const placementTitle = product?.placements.find((item) => item.placement === placement)?.title ?? "Front";

  /* ------------------------------------------------- all-over ink swap */

  // Lime the studio swapped so it reads on an all-over body, kept so the maker's own ink comes back.
  // Null while the piece is on any other blank.
  const inkSwap = useRef<InkSwap | null>(null);
  // A saved piece opens on its own blank in the ink it was saved in.
  const opening = useRef(Boolean(designId));
  const latest = useRef({ layers, garment });
  latest.current = { layers, garment };
  const productId = product?.id;
  const aopTemplateId = product?.aopTemplateId;

  useEffect(() => {
    if (!productId) return;
    const opened = opening.current;
    opening.current = false;
    if (!aopTemplateId) {
      const swap = inkSwap.current;
      inkSwap.current = null;
      if (!swap) return;
      const back = restoreInk(latest.current.layers, swap);
      if (back.restored > 0) {
        setLayers(back.layers);
        note.current(restoreNote(back.restored));
      }
      return;
    }
    const current = latest.current.garment;
    const next = current?.templateId === aopTemplateId ? current : defaultGarment(aopTemplateId);
    setGarment((now) => (now?.templateId === aopTemplateId ? now : next));
    // Already on an all-over blank: the swap, if any, was made and told when the piece arrived.
    if (inkSwap.current) return;
    if (opened) {
      inkSwap.current = {};
      return;
    }
    const moved = swapForAllOver(latest.current.layers, garmentInk(next));
    inkSwap.current = moved.swap;
    const count = Object.keys(moved.swap).length;
    if (count > 0) {
      setLayers(moved.layers);
      note.current(swapNote(count));
    }
  }, [productId, aopTemplateId, setLayers]);

  return {
    catalog: offered,
    product,
    chooseProduct,
    variantId,
    setVariantId,
    variant,
    colors,
    sizes,
    area,
    areaFor,
    aop,
    placementTitle,
    garment,
    setGarment,
  };
}

export type BlankState = ReturnType<typeof useBlank>;
