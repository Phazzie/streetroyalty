import { useEffect, useMemo, useState } from "react";
import { printGround } from "@/lib/studio/ink";
import { effectiveDpi, preflightVerdict, runPrintChecks, type ImageFacts } from "@/lib/studio/preflight";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";

/**
 * The print check on the spot on screen: how big each picture really is, which ones
 * print soft, and whether the piece can go to the rack.
 */
export function usePrintCheck({ design, blank }: { design: DesignState; blank: BlankState }) {
  const { layers, active } = design;
  const { area, aop, product, variant, garment } = blank;
  const [printOverride, setPrintOverride] = useState(false);
  const [imageFacts, setImageFacts] = useState<ImageFacts[]>([]);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const facts: ImageFacts[] = [];
      for (const layer of layers) {
        if (layer.type !== "image") continue;
        const size = await readImageSize(layer.src);
        if (size) facts.push({ layerId: layer.id, widthPx: size.width, heightPx: size.height });
      }
      if (!cancel) setImageFacts(facts);
    })();
    return () => {
      cancel = true;
    };
  }, [layers]);

  const factsFor = (id: string) => imageFacts.find((item) => item.layerId === id);

  // The print check measures ink against the garment actually selected, never one left over from an all-over visit.
  const groundHex = printGround({
    aopTemplateId: aop ? product?.aopTemplateId : null,
    garment,
    variantHex: variant?.colorHex,
  });
  const checks = useMemo(
    () => runPrintChecks({ layers, area, garmentHex: groundHex, images: imageFacts }),
    [area, groundHex, imageFacts, layers],
  );
  const verdict = preflightVerdict(checks);
  const want = area.dpi || 150;
  const softIds = useMemo(() => {
    const soft = new Set<string>();
    for (const layer of layers) {
      const facts = imageFacts.find((item) => item.layerId === layer.id);
      if (layer.type === "image" && facts && effectiveDpi(facts, layer, area) < want * 0.6) soft.add(layer.id);
    }
    return soft;
  }, [area, imageFacts, layers, want]);
  const activeFacts = active?.type === "image" ? factsFor(active.id) : undefined;
  const activeDpi = active && activeFacts ? effectiveDpi(activeFacts, active, area) : undefined;
  const sharpUpTo = activeFacts ? activeFacts.widthPx / (want * 0.52 * Math.max(0.5, area.widthIn)) : undefined;

  return { checks, verdict, softIds, factsFor, activeDpi, sharpUpTo, printOverride, setPrintOverride };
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
