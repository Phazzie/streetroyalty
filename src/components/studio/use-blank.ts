import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PieceShelf } from "@/lib/pod/piece-cards";
import type { CatalogProduct, PrintArea } from "@/lib/pod/types";
import { getCatalogProduct, listCatalog } from "@/lib/studio/api";
import { loadAllPieces } from "@/lib/studio/pieces-cache";
import {
  colorSwatches,
  keepPlacement,
  printAreaFor,
  sizesInColor,
  type CatalogCard,
} from "@/lib/studio/blanks";
import { studioErrorText } from "@/lib/studio/notes";
import { withHousePhotos } from "@/lib/studio/piece-filter";
import type { DesignState } from "@/components/studio/use-design";

/**
 * The blank under the design: the house shelf, every piece on the picker, the picked
 * blank, its colour and size.
 * Changing blank keeps the spot when the new blank has it.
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
  const { setPlacement, placement, pick, setPick } = design;
  const [catalog, setCatalog] = useState<CatalogCard[]>([]);
  // Every piece All pieces shows, on its shelves. Empty until read, or if it can't be:
  // the picker then offers the house shelf.
  const [allShelves, setAllShelves] = useState<PieceShelf[]>([]);
  // The full detail of the picked blank. The pick itself lives with the design, so undo
  // can bring it back; this follows it.
  const [product, setProduct] = useState<CatalogProduct | null>(null);
  const details = useRef(new Map<string, CatalogProduct>());
  const { variantId } = pick;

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

  useEffect(() => {
    let live = true;
    void loadAllPieces()
      .then((list) => {
        if (live) setAllShelves(list.shelves);
      })
      .catch((error) => console.error("studio picker", error));
    return () => {
      live = false;
    };
  }, []);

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
      },
      ...catalog,
    ];
  }, [catalog, product]);

  const shelves = useMemo(() => withHousePhotos(allShelves, catalog), [allShelves, catalog]);

  const variant = product?.variants.find((item) => item.id === variantId) ?? null;
  const colors = colorSwatches(product);
  const sizes = sizesInColor(product, variant);
  const area: PrintArea = useMemo(() => printAreaFor(variant, placement), [placement, variant]);
  const areaFor = (key: string): PrintArea => printAreaFor(variant, key);
  const placementTitle = product?.placements.find((item) => item.placement === placement)?.title ?? "Front";

  return {
    catalog: offered,
    shelves,
    product,
    chooseProduct,
    variantId,
    setVariantId,
    variant,
    colors,
    sizes,
    area,
    areaFor,
    placementTitle,
  };
}

export type BlankState = ReturnType<typeof useBlank>;
