import { useEffect, useState } from "react";
import { renderPrintFile } from "@/components/studio/print-file";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";
import type { PhotoState } from "@/components/studio/use-photos";
import type { StudioStatus } from "@/components/studio/use-studio-status";
import { addCollection, cartAdd, keepSpotFile, myCollections, myDesign, publishPiece, savePiece } from "@/lib/studio/api";
import { designVisualKey } from "@/lib/studio/design-key";
import { studioErrorText } from "@/lib/studio/notes";
import { localListing, type Listing } from "@/lib/studio/look-over";
import { canPublish, type CheckLevel } from "@/lib/studio/preflight";
import type { PrintedSpot } from "@/lib/studio/print-spots";
import { MAX_LAYERS } from "@/lib/studio/validate";

/**
 * Keeping the piece: its name and collection, opening a saved piece, and save, publish
 * to the rack and add to cart. Every save sends the print files drawn from the design
 * itself, so what is kept is what prints.
 */
export function useSave({
  designId,
  design,
  blank,
  status,
  photos,
  spots,
  verdict,
  printOverride,
  goTo,
}: {
  designId: string;
  design: DesignState;
  blank: BlankState;
  status: StudioStatus;
  photos: PhotoState;
  spots: PrintedSpot[];
  verdict: CheckLevel;
  printOverride: boolean;
  /** Moves on to another page once a piece is on the rack or in the cart. */
  goTo: (to: "/rack" | "/cart") => void;
}) {
  const { placement, layers, setLayers, setSelected, setSpotLayers, setPlacement } = design;
  const { product, variant, chooseProduct, areaFor, aop, garment, setGarment } = blank;
  const { setNote, setBusy, setNeedSignIn, flight, failed } = status;
  const { setMockupUrl, mockupStamp, bestMockup, photosCurrent, photoReady, shootPhotos, drawMockup } = photos;
  const [title, setTitle] = useState("Night shift tee");
  // The listing's description and tags. Left empty, the plain listing below goes up instead.
  const [blurb, setBlurb] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [savedId, setSavedId] = useState(designId);
  const [collectionId, setCollectionId] = useState("");
  const [collections, setCollections] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    void myCollections()
      .then(setCollections)
      .catch(() => setCollections([]));
  }, []);

  // Opens a saved piece, or takes the art a visitor carried in from elsewhere on the site.
  useEffect(() => {
    if (!designId) {
      const art = sessionStorage.getItem("sr-print-art");
      if (!art) return;
      sessionStorage.removeItem("sr-print-art");
      setLayers((current) => {
        if (current.length >= MAX_LAYERS) return current;
        return [
          ...current,
          { id: `art-${Date.now()}`, type: "image", src: art, x: 0.5, y: 0.5, scale: 0.9, rotation: 0 },
        ];
      });
    } else {
      void myDesign({ data: { designId } })
        .then(async (design) => {
          setSavedId(design.id);
          setTitle(design.title);
          setBlurb(design.blurb ?? "");
          setTags(design.tags ?? []);
          setLayers(design.layers);
          setSelected("");
          setSpotLayers(
            Object.fromEntries(
              (design.spots ?? [])
                .filter((spot) => spot.placement !== design.placement)
                .map((spot) => [spot.placement, spot.layers]),
            ),
          );
          setGarment(design.garment);
          setPlacement(design.placement);
          setCollectionId(design.collectionId ?? "");
          setMockupUrl("");
          await chooseProduct(design.productId, design.variantId);
          const key = designVisualKey({
            productId: design.productId,
            variantId: design.variantId,
            placement: design.placement,
            layers: design.layers,
            garment: design.garment,
          });
          mockupStamp.current = design.mockupUrl ? key : "";
          setMockupUrl(design.mockupUrl ?? "");
        })
        .catch((error) => setNote(studioErrorText(error)));
    }
  }, [
    chooseProduct,
    designId,
    mockupStamp,
    setGarment,
    setLayers,
    setMockupUrl,
    setNote,
    setPlacement,
    setSelected,
    setSpotLayers,
  ]);

  /** The listing written from what is on the piece, with no AI. */
  const plainListing: Listing = localListing({
    title,
    piece: product?.name ?? "",
    color: variant?.color ?? "",
    words: spots.flatMap((spot) => spot.layers.flatMap((layer) => (layer.type === "text" ? [layer.text] : []))),
    spots: spots.map(
      (spot) => product?.placements.find((item) => item.placement === spot.placement)?.title ?? spot.placement,
    ),
  });
  /** What the listing saves as: the designer's or Claude's words, else the plain ones. */
  const listing = { blurb: blurb.trim() || plainListing.description, tags: tags.length > 0 ? tags : plainListing.tags };

  /** Puts a written listing in the fields, name included. */
  function applyListing(next: Listing) {
    setTitle(next.name);
    setBlurb(next.description);
    setTags(next.tags);
  }

  /**
   * Everything a save sends. The first spot with art travels with the save;
   * every other spot's print file goes up first on its own, so no single
   * request carries more than one picture.
   */
  async function savePayload() {
    if (aop || spots.length <= 1) {
      const only = spots[0] ?? { placement, layers };
      return {
        placement: only.placement,
        layers: only.layers,
        printFile: await renderPrintFile(areaFor(only.placement), only.layers),
        spots: [],
      };
    }
    const [first, ...rest] = spots;
    const printFile = await renderPrintFile(areaFor(first!.placement), first!.layers);
    const extra = [];
    for (const spot of rest) {
      const file = await renderPrintFile(areaFor(spot.placement), spot.layers);
      const kept = await keepSpotFile({ data: { printFile: file } });
      extra.push({ placement: spot.placement, layers: spot.layers, printFileId: kept.id });
    }
    return { placement: first!.placement, layers: first!.layers, printFile, spots: extra };
  }

  async function onSave() {
    if (!product || !variant) return;
    await flight.current(async () => {
      setBusy(true);
      setNote("Saving.");
      try {
        const saved = await savePiece({
          data: {
            id: savedId || undefined,
            title,
            collectionId: collectionId || null,
            productId: product.id,
            variantId: variant.id,
            ...(await savePayload()),
            mockupUrl: bestMockup() || null,
            garment: aop ? garment : undefined,
            ...listing,
          },
        });
        setSavedId(saved.id);
        setNeedSignIn(false);
        setNote(saved.warnings?.length ? saved.warnings.join(" ") : "Saved to your rack.");
        return saved.id;
      } catch (error) {
        failed(error);
        return "";
      } finally {
        setBusy(false);
      }
    });
  }

  async function onPublish() {
    if (!product || !variant) return;
    await flight.current(async () => {
      setBusy(true);
      try {
        if (!canPublish(verdict, printOverride)) {
          setNote("The print check failed. Read it, or say you are publishing anyway.");
          return;
        }
        setNote("Putting it on the rack.");
        const key = designVisualKey({
          productId: product.id,
          variantId: variant.id,
          placement,
          layers,
          garment: aop ? garment : null,
        });
        let url = bestMockup();
        if (url && !photosCurrent && mockupStamp.current !== key) url = "";
        if (!url && photoReady && !aop) {
          setNote("Printful is shooting the piece for the rack.");
          url = (await shootPhotos())?.[0]?.url ?? "";
        }
        if (!url) url = await drawMockup();
        const saved = await savePiece({
          data: {
            id: savedId || undefined,
            title,
            collectionId: collectionId || null,
            productId: product.id,
            variantId: variant.id,
            ...(await savePayload()),
            mockupUrl: url,
            garment: aop ? garment : undefined,
            ...listing,
          },
        });
        setSavedId(saved.id);
        await publishPiece({ data: { designId: saved.id } });
        setNote("On the shop rack.");
        goTo("/rack");
      } catch (error) {
        failed(error);
      } finally {
        setBusy(false);
      }
    });
  }

  async function onCart() {
    if (!product || !variant) return;
    await flight.current(async () => {
      setBusy(true);
      try {
        let id = savedId;
        if (!id) {
          const saved = await savePiece({
            data: {
              title,
              collectionId: collectionId || null,
              productId: product.id,
              variantId: variant.id,
              ...(await savePayload()),
              mockupUrl: bestMockup() || null,
              garment: aop ? garment : undefined,
              ...listing,
            },
          });
          id = saved.id;
          setSavedId(id);
        }
        await cartAdd({ data: { designId: id, variantId: variant.id } });
        setNote("In the cart.");
        goTo("/cart");
      } catch (error) {
        failed(error);
      } finally {
        setBusy(false);
      }
    });
  }

  /** Makes a collection with this name and files the piece under it. */
  function newCollection(name: string) {
    void addCollection({ data: { name } })
      .then((collection) => {
        setCollections((current) => [...current, collection]);
        setCollectionId(collection.id);
      })
      .catch((error) => failed(error));
  }

  return {
    title,
    setTitle,
    blurb,
    setBlurb,
    tags,
    setTags,
    plainListing,
    applyListing,
    collectionId,
    setCollectionId,
    collections,
    newCollection,
    onSave,
    onPublish,
    onCart,
  };
}

export type SaveState = ReturnType<typeof useSave>;
