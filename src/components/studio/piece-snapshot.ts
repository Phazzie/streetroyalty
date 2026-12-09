import { renderPreview } from "@/components/studio/print-file";
import { garmentStage } from "@/lib/gfx/garments";
import type { DesignLayer, PrintArea } from "@/lib/pod/types";

/** How big the picture Claude sees is: under a thousand pixels a side keeps it cheap. */
const WIDTH = 600;
const HEIGHT = 750;

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not draw the piece."));
    image.src = src;
  });
}

/**
 * One printed spot as a shopper would see it: the garment drawn in its colour with the
 * art where it prints, and the print area's edge dashed in, as a JPEG data URL.
 */
export async function pieceSnapshot(input: {
  shape: string;
  colorHex: string;
  placement: string;
  area: PrintArea;
  layers: DesignLayer[];
}): Promise<string> {
  const stage = garmentStage({
    shape: input.shape,
    colorHex: input.colorHex,
    placement: input.placement,
    printArea: { widthIn: input.area.widthIn, heightIn: input.area.heightIn },
  });
  const [garment, art] = await Promise.all([
    load(stage.src),
    renderPreview(input.area, input.layers, 700).then(load),
  ]);
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not draw the piece.");
  context.drawImage(garment, 0, 0, WIDTH, HEIGHT);
  const { box } = stage;
  const w = box.w * WIDTH;
  const h = box.h * HEIGHT;
  context.save();
  context.translate(box.cx * WIDTH, box.cy * HEIGHT);
  context.rotate((box.rot * Math.PI) / 180);
  context.drawImage(art, -w / 2, -h / 2, w, h);
  context.setLineDash([6, 5]);
  context.lineWidth = 1.5;
  context.strokeStyle = "rgba(128,128,128,0.8)";
  context.strokeRect(-w / 2, -h / 2, w, h);
  context.restore();
  return canvas.toDataURL("image/jpeg", 0.85);
}
