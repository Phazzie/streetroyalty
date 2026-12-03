import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useBlank } from "@/components/studio/use-blank";
import { useChatLink } from "@/components/studio/use-chat-link";
import { useDesign } from "@/components/studio/use-design";
import { useLayerActions, useStudioKeys } from "@/components/studio/use-layer-actions";
import { useLookOver } from "@/components/studio/use-look-over";
import { usePhotos } from "@/components/studio/use-photos";
import { usePrintCheck } from "@/components/studio/use-print-check";
import { useSave } from "@/components/studio/use-save";
import { useStudioStatus } from "@/components/studio/use-studio-status";
import { extraSpotCents, printedSpots } from "@/lib/studio/print-spots";

export type StudioTab = "design" | "photo" | "worn";

/**
 * The whole studio with no layout: the design and its undo memory, the blank, the layer
 * actions, the print check and Claude's look over it, photos, saving, and the AI design
 * partner's link. The desktop screen in editor.tsx draws it; a phone screen, or an
 * agent, can drive the same model.
 */
export function useStudio(designId: string, pieceId = "") {
  const navigate = useNavigate();
  const design = useDesign();
  const status = useStudioStatus();
  const blank = useBlank({ designId, pieceId, design, onNote: status.setNote });
  // Every spot of this product that has art, in the product's own order.
  const spots = printedSpots(blank.product, design.placement, design.layers, design.spotLayers);
  const check = usePrintCheck({ design, blank, spots });
  const actions = useLayerActions({
    design,
    area: blank.area,
    factsFor: check.factsFor,
    onNote: status.setNote,
    hasSpot: (spot) => blank.product?.placements.some((item) => item.placement === spot) ?? false,
  });
  useStudioKeys({ design, actions });
  // Which picture of the piece is showing: the design itself, photos of it, or it worn.
  const [tab, setTab] = useState<StudioTab>("design");
  const photos = usePhotos({ design, blank, status, spots, onShowPhoto: () => setTab("photo") });
  const keep = useSave({
    designId,
    design,
    blank,
    status,
    photos,
    spots,
    verdict: check.verdict,
    printOverride: check.printOverride,
    goTo: (to) => void navigate({ to }),
  });
  const chat = useChatLink({ design, blank, onApplied: () => setTab("design") });
  const lookOver = useLookOver({ blank, check, keep });

  return {
    design,
    status,
    blank,
    check,
    actions,
    photos,
    keep,
    chat,
    lookOver,
    tab,
    setTab,
    spots,
    spotExtra: extraSpotCents(blank.product, spots, blank.aop, "extraRetailCents"),
    spotWholesale: extraSpotCents(blank.product, spots, blank.aop, "extraWholesaleCents"),
  };
}

export type Studio = ReturnType<typeof useStudio>;
