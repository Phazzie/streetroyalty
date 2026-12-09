import { useRef } from "react";
import type { RunResult } from "@/components/studio/design-chat";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";
import { isUnauthorized } from "@/lib/ai/access";
import { renderStamp } from "@/lib/gfx/stamps";
import type { DesignLayer } from "@/lib/pod/types";
import { chatBlanks, demoHoodieId, keepPlacement, namedColors } from "@/lib/studio/blanks";
import {
  applyOps,
  briefLayer,
  matchGarmentColor,
  resolveWordRefs,
  stampKey,
  stampsNeeded,
  type Canvas,
  type ChatContext,
  type ChatOp,
  type LocalDesign,
} from "@/lib/studio/chat";
import { newId } from "@/lib/studio/layer-edits";
import { makePrintArt } from "@/lib/studio/print-art";
import { MAX_LAYERS } from "@/lib/studio/validate";

export type ArtAsk = Extract<ChatOp, { op: "make_art" }>;

/**
 * The bridge between the AI design partner and the design. The partner reads the piece
 * through `context` (for the AI) and `local` (for the free word rules), and every edit it
 * makes lands through `applyDesignOps`: one list of ChatOps, put on the piece as one undo
 * step. The one op it leaves out is new AI art, which costs money, so it waits for the
 * designer's yes and then goes through `drawArt`.
 */
export function useChatLink({
  design,
  blank,
  onApplied,
}: {
  design: DesignState;
  blank: BlankState;
  /** Called once a chat's edits are on the piece, so the screen can show the design. */
  onApplied: () => void;
}) {
  const { placement, layers, spotLayers, selected, setSpotLayers, setLayers, setPlacement, setSelected } = design;
  const { originals, switchSpot, arm, settle } = design;
  const { catalog, product, variant, chooseProduct, setVariantId } = blank;

  // The latest design, for chat edits that finish after an await.
  const live = useRef({ placement, layers, spotLayers, selected, product, variant });
  live.current = { placement, layers, spotLayers, selected, product, variant };

  function chatCanvas(): Canvas {
    const now = live.current;
    return { placement: now.placement, spots: { ...now.spotLayers, [now.placement]: now.layers }, selected: now.selected };
  }

  /** The piece as the AI reads it. Null until a blank is picked. */
  function context(): ChatContext | null {
    const now = live.current;
    if (!now.product) return null;
    const canvas = chatCanvas();
    return {
      blank: { id: now.product.id, name: now.product.name, type: now.product.type },
      blanks: chatBlanks(catalog),
      color: now.variant?.color ?? "",
      colors: namedColors(now.product).map((color) => color.name),
      placement: canvas.placement,
      spots: now.product.placements.map((item) => ({ placement: item.placement, title: item.title })),
      selected: canvas.selected,
      layers: Object.fromEntries(
        now.product.placements.map((item) => [item.placement, (canvas.spots[item.placement] ?? []).map(briefLayer)]),
      ),
    };
  }

  /** The piece as the free, no-AI word rules read it. Null until a blank is picked. */
  function local(): LocalDesign | null {
    const now = live.current;
    if (!now.product) return null;
    return {
      canvas: chatCanvas(),
      blank: { id: now.product.id, name: now.product.name, type: now.product.type },
      blanks: chatBlanks(catalog),
      colors: namedColors(now.product),
      ...(now.variant ? { color: { name: now.variant.color, hex: now.variant.colorHex } } : {}),
    };
  }

  /**
   * The one way an AI edit reaches the piece. Puts a chat's edits on: blank and colour
   * first, then the layers, as one undo step. Says how many landed and why any did not.
   */
  async function applyDesignOps(ops: ChatOp[]): Promise<RunResult> {
    arm();
    settle();
    const skipped: string[] = [];
    let changed = 0;
    let detail = live.current.product;
    let placementNow = live.current.placement;
    const blankOp = ops.find((op): op is Extract<ChatOp, { op: "set_blank" }> => op.op === "set_blank");
    if (blankOp && blankOp.blank !== detail?.id) {
      const wanted = blankOp.blank.toLowerCase();
      const card =
        catalog.find((item) => item.id === blankOp.blank) ??
        catalog.find((item) => `${item.name} ${item.type}`.toLowerCase().includes(wanted));
      if (!card || card.construction === "aop") skipped.push("That blank isn't one the shop prints on.");
      else {
        detail = await chooseProduct(card.id, undefined);
        placementNow = keepPlacement(detail, placementNow);
        changed++;
      }
    }
    if (!detail) return { changed, skipped: [...skipped, "Pick a blank first."] };
    const colorOp = [...ops].reverse().find((op): op is Extract<ChatOp, { op: "set_color" }> => op.op === "set_color");
    if (colorOp) {
      const match = matchGarmentColor(colorOp.color, namedColors(detail));
      const size = live.current.variant?.size;
      const pick = match
        ? (detail.variants.find((item) => item.color === match.name && item.size === size) ??
          detail.variants.find((item) => item.color === match.name))
        : null;
      if (pick) {
        setVariantId(pick.id);
        changed++;
      } else {
        skipped.push(
          `The ${detail.name} doesn't come in ${colorOp.color.toLowerCase()}. It comes in ${namedColors(detail).map((color) => color.name).join(", ")}.`,
        );
      }
    }
    const stamps: Record<string, string> = {};
    for (const need of stampsNeeded(ops)) {
      try {
        stamps[stampKey(need.stamp, need.color)] = await renderStamp(need.stamp, need.color);
      } catch {
        skipped.push("The stamp didn't draw. Try again.");
      }
    }
    const start = { ...chatCanvas(), placement: placementNow };
    const applied = applyOps(start, resolveWordRefs(ops, start), {
      placements: detail.placements.map((item) => item.placement),
      stamps,
      newId,
    });
    const { canvas } = applied;
    const { [canvas.placement]: onScreen, ...rest } = canvas.spots;
    setSpotLayers(Object.fromEntries(Object.entries(rest).filter(([, list]) => list.length > 0)));
    setLayers(onScreen ?? []);
    setPlacement(canvas.placement);
    setSelected(canvas.selected);
    onApplied();
    return { changed: changed + applied.changed, skipped: [...skipped, ...applied.skipped] };
  }

  /** Paid art, only after the designer said yes. Null when it landed, else what went wrong. */
  async function drawArt(ask: ArtAsk): Promise<string | null> {
    try {
      const result = await makePrintArt({ idea: ask.idea, style: ask.style });
      if (!result.ok) {
        if (result.kind === "limit") return "That's today's AI pictures used up. They come back tomorrow.";
        if (result.kind === "unavailable") return "AI art isn't switched on yet. Upload a picture instead.";
        return "That picture didn't come out. Try describing it another way.";
      }
      const cut = result.png;
      const spot = ask.spot ?? live.current.placement;
      arm();
      const id = newId("img");
      originals.current.set(id, cut);
      const layer: DesignLayer = { id, type: "image", src: cut, x: ask.x ?? 0.5, y: ask.y ?? 0.45, scale: ask.scale ?? 1, rotation: 0 };
      const now = live.current;
      const known = now.product?.placements.some((item) => item.placement === spot);
      const target = known ? spot : now.placement;
      if (target === now.placement) {
        if (now.layers.length >= MAX_LAYERS) return "Eight layers is the limit. Drop one first.";
        setLayers((current) => [...current, layer]);
      } else {
        const list = now.spotLayers[target] ?? [];
        if (list.length >= MAX_LAYERS) return "Eight layers is the limit on that spot.";
        switchSpot(target);
        setLayers([...list, layer]);
      }
      setSelected(id);
      return null;
    } catch (error) {
      if (isUnauthorized(error)) return "Sign in to draw. It uses the studio's daily allowance.";
      return error instanceof Error ? error.message : "That picture didn't come out.";
    }
  }

  return {
    ready: Boolean(product && variant),
    context,
    local,
    applyDesignOps,
    drawArt,
    demoBlankId: demoHoodieId(catalog),
  };
}

export type ChatLink = ReturnType<typeof useChatLink>;
