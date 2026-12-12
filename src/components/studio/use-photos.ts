import { useEffect, useRef, useState } from "react";
import { renderPreview, renderPrintFile } from "@/components/studio/print-file";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";
import type { StudioStatus } from "@/components/studio/use-studio-status";
import { garmentMockupSvg } from "@/lib/gfx/garments";
import { getStudioConfig, keepSpotFile, photoMockup, photoMockupStatus } from "@/lib/studio/api";
import { designVisualKey } from "@/lib/studio/design-key";
import type { PrintedSpot } from "@/lib/studio/print-spots";

export type ShotPhoto = { placement: string; url: string };
type Photos = { key: string; photos: ShotPhoto[] };

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pictures of the piece: Printful's real photos when the shop has its key, the drawn
 * mockup otherwise, and the print file for the spot on screen. Each picture remembers
 * the design it shows, so a stale one is never sold as current.
 */
export function usePhotos({
  design,
  blank,
  status,
  spots,
  onShowPhoto,
}: {
  design: DesignState;
  blank: BlankState;
  status: StudioStatus;
  spots: PrintedSpot[];
  /** Called when the designer asks for photos, so the screen can show them. */
  onShowPhoto: () => void;
}) {
  const { placement, layers } = design;
  const { product, variant, variantId, area, areaFor } = blank;
  const { setNote, flight, failed } = status;
  const [photoReady, setPhotoReady] = useState(false);
  const [photos, setPhotos] = useState<Photos | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [mockupUrl, setMockupUrl] = useState("");
  // The design the drawn mockup shows, so a change can drop it.
  const mockupStamp = useRef("");

  useEffect(() => {
    void Promise.resolve()
      .then(() => getStudioConfig())
      .then((config) => setPhotoReady(Boolean(config?.photoMockups)))
      .catch(() => setPhotoReady(false));
  }, []);

  useEffect(() => {
    if (!mockupUrl) return;
    const key = designVisualKey({
      productId: product?.id ?? "",
      variantId,
      placement,
      layers,
    });
    if (mockupStamp.current !== key) {
      mockupStamp.current = "";
      setMockupUrl("");
    }
  }, [layers, mockupUrl, placement, product?.id, variantId]);

  /** The print file of the spot on screen. */
  async function exportPrint() {
    return renderPrintFile(area, layers);
  }

  const photoKey = JSON.stringify({
    product: product?.id,
    variantId,
    spots: spots.map((spot) => designVisualKey({ productId: "", variantId: "", placement: spot.placement, layers: spot.layers })),
  });
  const photosCurrent = photos != null && photos.key === photoKey;

  /** Printful's own photos of every printed spot. Null when Printful is still busy. */
  async function shootPhotos(): Promise<ShotPhoto[] | null> {
    if (!product || !variant) return null;
    const sent = [];
    for (const spot of spots) {
      const file = await renderPrintFile(areaFor(spot.placement), spot.layers);
      const kept = await keepSpotFile({ data: { printFile: file } });
      sent.push({ placement: spot.placement, printFileId: kept.id });
    }
    let result = await photoMockup({
      data: { productId: product.id, variantId: variant.id, spots: sent },
    });
    // Every 5 s for half a minute. Only the person who asked can check, so the ticket goes too.
    for (let tries = 0; result.status === "pending" && tries < 6; tries += 1) {
      await wait(5000);
      result = await photoMockupStatus({ data: { taskId: result.taskId, ticket: result.ticket } });
    }
    if (result.photos.length === 0) return null;
    // The spot on screen first, so the rack shows what the maker was looking at.
    const photos = [...result.photos].sort(
      (a, b) => Number(b.placement === spots[0]?.placement) - Number(a.placement === spots[0]?.placement),
    );
    setPhotos({ key: photoKey, photos });
    return photos;
  }

  /** The drawn mockup, from the same paint as the print file, so the type is the type that prints. */
  async function drawMockup(): Promise<string> {
    if (!product || !variant) return "";
    const front = spots[0] ?? { placement, layers };
    const print = await renderPreview(areaFor(front.placement), front.layers);
    const url = garmentMockupSvg({
      shape: product.type,
      colorHex: variant.colorHex,
      placement: front.placement,
      printArea: areaFor(front.placement),
      layers: [{ id: "print", type: "image", src: print, x: 0.5, y: 0.5, scale: 1 / 0.52, rotation: 0 }],
    });
    mockupStamp.current = designVisualKey({
      productId: product.id,
      variantId: variant.id,
      placement,
      layers,
    });
    setMockupUrl(url);
    return url;
  }

  /** Real photos from Printful when the shop has its key; the drawn mockup otherwise. */
  async function onPhotos() {
    if (!product || !variant) return;
    onShowPhoto();
    if (spots.length === 0) {
      setNote("Put art on a spot first.");
      return;
    }
    await flight.current(async () => {
      setPhotoBusy(true);
      try {
        if (!photoReady) {
          await drawMockup();
          setNote("");
          return;
        }
        setNote("Printful is shooting the piece. This takes up to half a minute.");
        const photos = await shootPhotos();
        setNote(photos ? "" : "Printful is still working on it. Try again in a minute.");
      } catch (error) {
        failed(error);
      } finally {
        setPhotoBusy(false);
      }
    });
  }

  /** The picture the rack shows: Printful's photo of the front when there is one. */
  function bestMockup(): string {
    if (photosCurrent && photos.photos[0]) return photos.photos[0].url;
    return mockupUrl;
  }

  return {
    photoReady,
    photos: photosCurrent ? photos.photos : null,
    photosStale: photos != null && !photosCurrent,
    photosCurrent,
    photoBusy,
    mockupUrl,
    setMockupUrl,
    mockupStamp,
    exportPrint,
    shootPhotos,
    drawMockup,
    onPhotos,
    bestMockup,
  };
}

export type PhotoState = ReturnType<typeof usePhotos>;
