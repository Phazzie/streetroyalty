import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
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
  const { placement, setPlacement, layers, setLayers, pick, setPick } = design;
  const [catalog, setCatalog] = useState<CatalogCard[]>([]);
  // The full detail of the picked blank. The pick itself lives with the design, so undo
  // can bring it back; this follows it.
  const [product, setProduct] = useState<CatalogProduct | null>(null);
  const details = useRef(new Map<string, CatalogProduct>());
  const { variantId, garment } = pick;

  const loadDetail = useCallback(async (productId: string): Promise<CatalogProduct> => {
    const known = details.current.get(productId);
    if (known) return known;
    const detail = await getCatalogProduct({ data: { productId } });
    details.current.set(productId, detail);
    return detail;
  }, []);

  // Both keep the same pick when nothing changes, so following the blank after an undo
  // is never recorded as a new edit (which would wipe the redo steps).
  const setVariantId = useCallback(
    (id: string) => setPick((now) => (now.variantId === id ? now : { ...now, variantId: id })),
    [setPick],
  );

  const setGarment = useCallback(
    (next: SetStateAction<GarmentDesign | null>) =>
      setPick((now) => {
        const garment = typeof next === "function" ? next(now.garment) : next;
        return garment === now.garment ? now : { ...now, garment };
      }),
    [setPick],
  );

  /** Puts the piece on another blank. Resolves with the blank's full detail. */
  const chooseProduct = useCallback(
    async (productId: string, nextVariant?: string): Promise<CatalogProduct> => {
      const detail = await loadDetail(productId);
      setProduct(detail);
      const variant = detail.variants.find((item) => item.id === nextVariant) ?? detail.variants[0];
      setPick((now) => ({ ...now, productId: detail.id, variantId: variant?.id ?? "" }));
      setPlacement((current) => keepPlacement(detail, current));
      return detail;
    },
    [loadDetail, setPick, setPlacement],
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

  // Undo or redo can put the design back on another blank: fetch that blank's detail to match.
  useEffect(() => {
    if (!pick.productId || pick.productId === product?.id) return;
    let live = true;
    void loadDetail(pick.productId)
      .then((detail) => {
        if (live) setProduct(detail);
      })
      .catch((error) => note.current(studioErrorText(error)));
    return () => {
      live = false;
    };
  }, [loadDetail, pick.productId, product?.id]);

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

  // Lime the studio swapped so it reads on an all-over body, kept so the maker's own ink
  // comes back. It lives in the pick, so undo and redo bring it back with the layers it
  // describes: following a blank through history then finds nothing left to swap.
  const setInkSwap = useCallback(
    (inkSwap: InkSwap | null) => setPick((now) => (now.inkSwap === inkSwap ? now : { ...now, inkSwap })),
    [setPick],
  );
  // A saved piece opens on its own blank in the ink it was saved in.
  const opening = useRef(Boolean(designId));
  const latest = useRef({ layers, garment, inkSwap: pick.inkSwap });
  latest.current = { layers, garment, inkSwap: pick.inkSwap };
  const productId = product?.id;
  const aopTemplateId = product?.aopTemplateId;

  useEffect(() => {
    if (!productId) return;
    const opened = opening.current;
    opening.current = false;
    if (!aopTemplateId) {
      const swap = latest.current.inkSwap;
      if (!swap) return;
      setInkSwap(null);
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
    if (latest.current.inkSwap) return;
    if (opened) {
      setInkSwap({});
      return;
    }
    const moved = swapForAllOver(latest.current.layers, garmentInk(next));
    setInkSwap(moved.swap);
    const count = Object.keys(moved.swap).length;
    if (count > 0) {
      setLayers(moved.layers);
      note.current(swapNote(count));
    }
  }, [productId, aopTemplateId, setGarment, setInkSwap, setLayers]);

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
