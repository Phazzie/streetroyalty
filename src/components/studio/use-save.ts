import { useEffect, useRef, useState } from "react";
import { renderPrintFile } from "@/components/studio/print-file";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";
import type { PhotoState } from "@/components/studio/use-photos";
import type { StudioStatus } from "@/components/studio/use-studio-status";
import { stitchFeeRefusal, stitchQuoteCents } from "@/lib/pod/embroidery";
import { addCollection, cartAdd, keepSpotFile, myCollections, myDesign, publishPiece, savePiece } from "@/lib/studio/api";
import { designVisualKey } from "@/lib/studio/design-key";
import { studioErrorText } from "@/lib/studio/notes";
import { localListing, type Listing } from "@/lib/studio/look-over";
import { blocksPublish, type DesignIssue } from "@/lib/studio/design-check";
import { canPublish, type CheckLevel } from "@/lib/studio/preflight";
import { shownLayers } from "@/lib/studio/layers";
import { keptSpots, spotsToSave, type PrintedSpot } from "@/lib/studio/print-spots";
import { fitSave, tooBigNote, type SaveBody } from "@/lib/studio/save-weight";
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
  issues = [],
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
  /** The print check's issues; a clash or an empty piece stops a publish outright. */
  issues?: readonly DesignIssue[];
  /** Moves on to another page once a piece is on the rack or in the cart. */
  goTo: (to: "/rack" | "/cart") => void;
}) {
  const { placement, layers, spotLayers, setLayers, setSelected, setSpotLayers, setPlacement } = design;
  const { product, variant, chooseProduct, areaFor } = blank;
  const { setNote, setBusy, setNeedSignIn, flight, failed } = status;
  const { setMockupUrl, mockupStamp, bestMockup, photosCurrent, photoReady, shootPhotos, drawMockup } = photos;
  const [title, setTitle] = useState("Night shift tee");
  // The listing's description and tags. Left empty, the plain listing below goes up instead.
  const [blurb, setBlurb] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [savedId, setSavedId] = useState(designId);
  const [collectionId, setCollectionId] = useState("");
  const [collections, setCollections] = useState<{ id: string; name: string }[]>([]);
  // The stitch file fee the designer ticked to agree to. It counts only while it is still
  // today's quote: a stitched spot added or cleared since asks for a new tick.
  const [agreedFeeCents, setAgreedFeeCents] = useState(0);
  const stitchFeeCents = stitchQuoteCents(spots);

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
          setPlacement(design.placement);
          setCollectionId(design.collectionId ?? "");
          setMockupUrl("");
          await chooseProduct(design.productId, design.variantId);
          const key = designVisualKey({
            productId: design.productId,
            variantId: design.variantId,
            placement: design.placement,
            layers: design.layers,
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
    words: spots.flatMap((spot) => shownLayers(spot).flatMap((layer) => (layer.type === "text" ? [layer.text] : []))),
    spots: spots.map(
      (spot) => product?.placements.find((item) => item.placement === spot.placement)?.title ?? spot.placement,
    ),
  });
  /** What the listing saves as: the designer's or Claude's words, else the plain ones. */
  const listing = { blurb: blurb.trim() || plainListing.description, tags: tags.length > 0 ? tags : plainListing.tags };

  // A description or tags that are just the plain listing follow the piece: when the plain
  // listing changes (a new colour, spot or words), the fields that held the old plain text
  // empty, so the new plain text shows and saves. Words a person or Claude wrote stay.
  const lastPlain = useRef<Listing | null>(null);
  const plainTagsKey = plainListing.tags.join("\n");
  useEffect(() => {
    const before = lastPlain.current;
    lastPlain.current = plainListing;
    if (!before) return;
    if (before.description !== plainListing.description)
      setBlurb((current) => (current && current === before.description ? "" : current));
    if (before.tags.join("\n") !== plainTagsKey)
      setTags((current) => (current.length > 0 && current.join("\n") === before.tags.join("\n") ? [] : current));
    // The description and tags key stand in for the listing object, which is new each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plainListing.description, plainTagsKey]);

  /** Puts a written listing in the fields, name included. */
  function applyListing(next: Listing) {
    setTitle(next.name);
    setBlurb(next.description);
    setTags(next.tags);
  }

  /**
   * Everything a save sends. Every spot with layers is kept, hidden ones too, so a
   * reopened piece comes back as it was left. The main spot travels with the save; every
   * other spot that prints sends its print file first, on its own, so no single request
   * carries more than one picture. A spot that prints nothing sends none.
   */
  async function savePayload() {
    const { plan, main } = savePlan();
    const printFile = await renderPrintFile(areaFor(main.placement), main.layers);
    const extra = [];
    for (const spot of plan?.rest ?? []) {
      let printFileId: string | null = null;
      if (spot.prints) {
        const file = await renderPrintFile(areaFor(spot.placement), spot.layers);
        printFileId = (await keepSpotFile({ data: { printFile: file } })).id;
      }
      extra.push({ placement: spot.placement, layers: spot.layers, printFileId });
    }
    return { placement: main.placement, layers: main.layers, printFile, spots: extra };
  }

  /** Which spots a save keeps, and the one that travels as the main spot. */
  function savePlan() {
    const plan = spotsToSave(keptSpots(product, placement, layers, spotLayers));
    return { plan, main: plan?.main ?? { placement, layers } };
  }

  /**
   * A save body that fits under Vercel's limit, or null with the too-big note set. A plain
   * save may drop a drawn mockup to fit; publish and cart keep theirs.
   */
  function weighed<T extends SaveBody>(body: T, dropMockup: boolean): T | null {
    const fitted = fitSave(body, { dropMockup });
    if (!fitted.weight.over) return fitted.body;
    setNote(
      tooBigNote(fitted.weight, (key) => product?.placements.find((item) => item.placement === key)?.title ?? key),
    );
    return null;
  }

  /**
   * The whole save body, weighed twice: first every spot's layers and the mockup alone, a
   * lower bound, so a piece that's already too big stores no spot's print file; then the
   * real body with its print files.
   */
  async function fittedBody(mockupUrl: string | null, dropMockup: boolean) {
    if (!product || !variant) return null;
    const head = { id: savedId || undefined, title, collectionId: collectionId || null, productId: product.id, variantId: variant.id };
    const { plan, main } = savePlan();
    const layersOnly = {
      ...head,
      placement: main.placement,
      layers: main.layers,
      spots: (plan?.rest ?? []).map((spot) => ({ placement: spot.placement, layers: spot.layers })),
      mockupUrl,
      ...listing,
    };
    if (!weighed(layersOnly, dropMockup)) return null;
    return weighed({ ...head, ...(await savePayload()), mockupUrl, ...listing }, dropMockup);
  }

  /** A save that came back with no id didn't land (a platform answer read as one), so it's a failure. */
  function keptId(saved: { id?: unknown } | null | undefined): string {
    if (typeof saved?.id === "string" && saved.id) return saved.id;
    // A non-Error reads as "That didn't go through", the plain sentence.
    throw null;
  }

  async function onSave() {
    if (!product || !variant) return;
    await flight.current(async () => {
      setBusy(true);
      setNote("Saving.");
      try {
        // A draft with no picture yet gets the drawn one, so Saved pieces shows it. It costs nothing.
        const mockupUrl = bestMockup() || (await drawMockup().catch(() => ""));
        const body = await fittedBody(mockupUrl || null, true);
        if (!body) return "";
        const saved = await savePiece({ data: body });
        const id = keptId(saved);
        setSavedId(id);
        setNeedSignIn(false);
        setNote(
          saved.warnings?.length
            ? saved.warnings.join(" ")
            : saved.status === "published"
              ? "Saved. The rack shows this version."
              : "Saved as a draft. Only you can see it. Publish to put it on the rack.",
        );
        return id;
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
        if (!canPublish(verdict, printOverride, issues)) {
          const block = issues.find(blocksPublish);
          setNote(
            !block
              ? "The print check failed. Read it, or say you are publishing anyway."
              : block.kind === "clash"
                ? `${block.say} Clear one to publish.`
                : block.say,
          );
          return;
        }
        // A stitched piece waits for its maker to agree the stitch file fee, before any save.
        if (stitchFeeCents > 0 && agreedFeeCents !== stitchFeeCents) {
          setNote(stitchFeeRefusal(stitchFeeCents));
          showStitchFee();
          return;
        }
        setNote("Putting it on the rack.");
        const key = designVisualKey({
          productId: product.id,
          variantId: variant.id,
          placement,
          layers,
        });
        let url = bestMockup();
        if (url && !photosCurrent && mockupStamp.current !== key) url = "";
        if (!url && photoReady) {
          setNote("Printful is shooting the piece for the rack.");
          url = (await shootPhotos())?.[0]?.url ?? "";
        }
        if (!url) url = await drawMockup();
        // A first publish needs its mockup, so a too-big one is refused whole.
        const body = await fittedBody(url, false);
        if (!body) return;
        const id = keptId(await savePiece({ data: body }));
        setSavedId(id);
        await publishPiece({ data: { designId: id, ...(stitchFeeCents > 0 ? { stitchFeeCents: agreedFeeCents } : {}) } });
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
          const body = await fittedBody(bestMockup() || null, false);
          if (!body) return;
          id = keptId(await savePiece({ data: body }));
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
    /** Printful's stitch file fee for this piece's stitched spots, 0 for a printed piece. */
    stitchFeeCents,
    agreedFeeCents,
    setAgreedFeeCents,
    /** The piece's id once saved, "" until then. */
    savedId,
  };
}

/**
 * Brings the stitch file fee notice into view and puts focus on its tick, when Publish was
 * pressed without it. The first one on screen: the landed bar's, else the Keep it panel's.
 * Its bottom, where the tick is, lands just above the phone's save bar: on a phone the
 * stage stays pinned at the top and covers anything brought to the middle.
 */
function showStitchFee() {
  if (typeof document === "undefined") return;
  // After the refusal note has rendered: on a phone it grows the pinned stage above.
  requestAnimationFrame(() => requestAnimationFrame(bringStitchFeeIntoView));
}

function bringStitchFeeIntoView() {
  const notices = [...document.querySelectorAll<HTMLElement>("[data-stitch-fee]")];
  const notice = notices.find((item) => item.getClientRects().length > 0) ?? notices[0];
  if (!notice) return;
  // Left where it is when its first line and its tick are already on screen and uncovered.
  const box = notice.getBoundingClientRect();
  const shows = (x: number, y: number) => notice.contains(document.elementFromPoint?.(x, y) ?? null);
  if (!(shows(box.left + 8, box.top + 8) && shows(box.left + 8, box.bottom - 8)))
    notice.scrollIntoView?.({ block: "end", behavior: "smooth" });
  notice.querySelector<HTMLInputElement>("input[type=checkbox]")?.focus({ preventScroll: true });
}

export type SaveState = ReturnType<typeof useSave>;
