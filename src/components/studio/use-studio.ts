import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useBlank } from "@/components/studio/use-blank";
import { useChatLink } from "@/components/studio/use-chat-link";
import { useDesign, type DesignState } from "@/components/studio/use-design";
import { useLayerActions, useStudioKeys } from "@/components/studio/use-layer-actions";
import { useLookOver } from "@/components/studio/use-look-over";
import { usePhotos } from "@/components/studio/use-photos";
import { usePrintCheck } from "@/components/studio/use-print-check";
import { useSave } from "@/components/studio/use-save";
import { useStudioKit } from "@/components/studio/use-studio-kit";
import { useStudioStatus } from "@/components/studio/use-studio-status";
import { extraSpotCents, printedSpots } from "@/lib/studio/print-spots";
import { starterText, type StudioKit } from "@/lib/studio/studio-kit";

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
  // The designer's kit: their stamps, worked example and the words a fresh piece opens with.
  const kit = useStudioKit();
  useStarterName(design, kit, designId);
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
    issues: check.issues,
    goTo: (to) => void navigate({ to }),
  });
  const chat = useChatLink({ design, blank, onApplied: () => setTab("design") });
  const lookOver = useLookOver({ blank, check, keep });

  return {
    design,
    kit,
    // The brand's inks and garment colours, first in the pickers (my-colours.tsx).
    colours: kit?.colours,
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
    spotExtra: extraSpotCents(blank.product, spots, "extraRetailCents"),
    spotWholesale: extraSpotCents(blank.product, spots, "extraWholesaleCents"),
  };
}

export type Studio = ReturnType<typeof useStudio>;

/** A fresh piece takes the designer's brand name on its starter words once the kit lands, if still untouched. */
export function useStarterName(design: Pick<DesignState, "nameStarter">, kit: StudioKit | null, designId: string) {
  const { nameStarter } = design;
  useEffect(() => {
    if (!designId && kit?.name) nameStarter(starterText(kit));
    // nameStarter reads the design as it stands when the kit lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [designId, kit]);
}
