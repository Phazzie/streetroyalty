import { useEffect, useMemo, useState } from "react";
import { IMAGE_SHARE, renderPreview } from "@/components/studio/print-file";
import { garmentStage } from "@/lib/gfx/garments";
import { renderStamp } from "@/lib/gfx/stamps";
import type { DesignLayer } from "@/lib/pod/types";
import { applyOps, stampKey, stampsNeeded, type ChatOp } from "@/lib/studio/chat";
import type { IdeaArt, SpotArea } from "@/lib/studio/ideas";
import { newImageLayer } from "@/lib/studio/layer-edits";
import "@/components/studio/studio-fonts.css";

/** How far the card zooms in on the garment drawing. */
const ZOOM = 1.35;

let serial = 0;
const previewId = (kind: string) => `${kind}-look-${(serial += 1)}`;

/** The layers a card's edits make on an empty spot, with its stamps drawn small. */
async function cardLayers(placement: string, ops: ChatOp[]): Promise<DesignLayer[]> {
  const stamps: Record<string, string> = {};
  for (const need of stampsNeeded(ops)) {
    stamps[stampKey(need.stamp, need.color)] = await renderStamp(need.stamp, need.color, 600);
  }
  const { canvas } = applyOps({ placement, spots: {}, selected: "" }, ops, {
    placements: [placement],
    stamps,
    newId: previewId,
  });
  return canvas.spots[placement] ?? [];
}

/**
 * One look on its drawn garment, the way the studio will show it once picked: the bare
 * piece in the card's colour, and the card's words, stamps or logo painted over its print
 * area. A picture still to be drawn shows as a dashed box where it will go.
 */
export function LookPreview({
  shape,
  colorHex,
  placement,
  ops = [],
  logo,
  art,
  label,
  printArea,
}: {
  shape: string;
  colorHex: string;
  placement: string;
  /** The spot's real print area, when known. Without it the drawing's own window stands in. */
  printArea?: SpotArea;
  ops?: ChatOp[];
  logo?: string;
  art?: IdeaArt | null;
  label: string;
}) {
  const widthIn = printArea?.widthIn;
  const heightIn = printArea?.heightIn;
  // The same stage the studio draws, shaped to the real print area when the card knows it.
  const stage = useMemo(
    () =>
      garmentStage({
        shape,
        colorHex,
        placement,
        ...(widthIn && heightIn ? { printArea: { widthIn, heightIn } } : {}),
      }),
    [colorHex, heightIn, placement, shape, widthIn],
  );
  const { box } = stage;
  // The print area in inches: the real one, else its shape from the box it fills on the drawing.
  const area = useMemo(() => {
    if (widthIn && heightIn) return { placement, widthIn, heightIn, dpi: 150 };
    const ratio = (box.w * 480) / Math.max(1, box.h * 600);
    return { placement, widthIn: 12, heightIn: 12 / Math.max(0.2, ratio), dpi: 150 };
  }, [box.h, box.w, heightIn, placement, widthIn]);
  const [overlay, setOverlay] = useState("");

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const layers = logo
          ? [newImageLayer(previewId("img"), logo)]
          : await cardLayers(placement, ops);
        const png = layers.length > 0 ? await renderPreview(area, layers, 360) : "";
        if (live) setOverlay(png);
      } catch {
        if (live) setOverlay("");
      }
    })();
    return () => {
      live = false;
    };
  }, [area, logo, ops, placement]);

  const artSide = art ? Math.min(0.9, IMAGE_SHARE * (art.scale ?? 1)) : 0;

  // The card is square and close in: the drawing (4 by 5) is shown larger, slid so the print
  // area sits just above the middle, and never so far that an edge of it shows.
  const left = Math.min(0, Math.max(1 - ZOOM, 0.5 - box.cx * ZOOM));
  const top = Math.min(0, Math.max(1 - ZOOM * 1.25, 0.46 - box.cy * ZOOM * 1.25));

  return (
    <div role="img" aria-label={label} className="relative aspect-square w-full overflow-hidden">
      <div
        className="absolute aspect-[4/5]"
        style={{ left: `${left * 100}%`, top: `${top * 100}%`, width: `${ZOOM * 100}%` }}
      >
        <img src={stage.src} alt="" className="absolute inset-0 h-full w-full" draggable={false} />
        <div
          className="absolute"
          style={{
            left: `${(box.cx - box.w / 2) * 100}%`,
            top: `${(box.cy - box.h / 2) * 100}%`,
            width: `${box.w * 100}%`,
            height: `${box.h * 100}%`,
            transform: `rotate(${box.rot}deg)`,
          }}
        >
          {art ? (
            <div
              className="absolute flex items-center justify-center border-2 border-dashed border-accent bg-accent/10 p-1 text-center text-[0.6rem] leading-tight font-bold tracking-wide text-accent uppercase"
              style={{
                left: `${((art.x ?? 0.5) - artSide / 2) * 100}%`,
                top: `${(art.y ?? 0.4) * 100}%`,
                width: `${artSide * 100}%`,
                aspectRatio: "1",
                transform: "translateY(-50%)",
              }}
            >
              AI picture
            </div>
          ) : null}
          {overlay ? (
            <img
              src={overlay}
              alt=""
              className="clean-reveal absolute inset-0 h-full w-full"
              draggable={false}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}
