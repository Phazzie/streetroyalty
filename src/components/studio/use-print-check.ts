import { useEffect, useMemo, useState } from "react";
import { areaSeams } from "@/lib/gfx/garments/seams";
import { designIssues, issuesVerdict, type SpotToCheck } from "@/lib/studio/design-check";
import { shownLayers } from "@/lib/studio/layers";
import { effectiveDpi, type ImageFacts } from "@/lib/studio/preflight";
import type { PrintedSpot } from "@/lib/studio/print-spots";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";

/**
 * The print check on every spot that prints: how big each picture really is, what will
 * print or read badly (each with a one-tap fix), and whether the piece can go to the rack.
 */
export function usePrintCheck({
  design,
  blank,
  spots,
}: {
  design: DesignState;
  blank: BlankState;
  spots: PrintedSpot[];
}) {
  const { layers, active, placement } = design;
  const { area, product, variant, areaFor } = blank;
  const [printOverride, setPrintOverride] = useState(false);
  const [imageFacts, setImageFacts] = useState<ImageFacts[]>([]);

  // Every picture on every printed spot, measured once per source.
  const pictures = useMemo(
    () =>
      [...spots.flatMap((spot) => spot.layers), ...layers].flatMap((layer) =>
        layer.type === "image" ? [{ id: layer.id, src: layer.src }] : [],
      ),
    [layers, spots],
  );
  const pictureKey = pictures.map((item) => `${item.id}:${item.src.length}:${item.src.slice(-24)}`).join("|");

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const facts: ImageFacts[] = [];
      const seen = new Set<string>();
      for (const picture of pictures) {
        if (seen.has(picture.id)) continue;
        seen.add(picture.id);
        const size = await readImageSize(picture.src);
        if (size) facts.push({ layerId: picture.id, widthPx: size.width, heightPx: size.height });
      }
      if (!cancel) setImageFacts(facts);
    })();
    return () => {
      cancel = true;
    };
    // The key stands in for the list: it changes exactly when a picture does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pictureKey]);

  const factsFor = (id: string) => imageFacts.find((item) => item.layerId === id);

  // The print check measures ink against the colour of the selected blank.
  const groundHex = variant?.colorHex || "#141414";
  const shape = product?.type ?? "";
  const toCheck = useMemo((): SpotToCheck[] => {
    const spotOf = (key: string) => product?.placements.find((item) => item.placement === key);
    const list = spots.length === 0 ? [{ placement, layers }] : spots;
    return list.map((spot) => {
      const spotArea = spot.placement === placement ? area : areaFor(spot.placement);
      const conflicts = spotOf(spot.placement)?.conflicts;
      return {
        placement: spot.placement,
        title: spotOf(spot.placement)?.title ?? spot.placement,
        layers: spot.layers,
        ...(conflicts ? { conflicts } : {}),
        area: spotArea,
        seams: areaSeams({
          shape,
          placement: spot.placement,
          printArea: { widthIn: spotArea.widthIn, heightIn: spotArea.heightIn },
        }),
      };
    });
  }, [area, areaFor, layers, placement, product?.placements, shape, spots]);
  const issues = useMemo(
    () => designIssues({ spots: toCheck, garmentHex: groundHex, images: imageFacts, shape }),
    [groundHex, imageFacts, shape, toCheck],
  );
  const verdict = issuesVerdict(issues);
  const want = area.dpi || 150;
  const softIds = useMemo(() => {
    const soft = new Set<string>();
    for (const layer of shownLayers(layers)) {
      const facts = imageFacts.find((item) => item.layerId === layer.id);
      if (layer.type === "image" && facts && effectiveDpi(facts, layer, area) < want * 0.6) soft.add(layer.id);
    }
    return soft;
  }, [area, imageFacts, layers, want]);
  const activeFacts = active?.type === "image" ? factsFor(active.id) : undefined;
  const activeDpi = active && activeFacts ? effectiveDpi(activeFacts, active, area) : undefined;
  const sharpUpTo = activeFacts ? activeFacts.widthPx / (want * 0.52 * Math.max(0.5, area.widthIn)) : undefined;

  return {
    issues,
    spotsChecked: toCheck,
    groundHex,
    imageFacts,
    verdict,
    softIds,
    factsFor,
    activeDpi,
    sharpUpTo,
    printOverride,
    setPrintOverride,
  };
}

export type PrintCheckState = ReturnType<typeof usePrintCheck>;

function readImageSize(src: string): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(null);
    image.src = src;
  });
}
