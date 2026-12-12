import { isShapeKind, shapeCommands, shapeStretch, toSvgPath, type ShapeLayer } from "@/lib/studio/shapes";

/**
 * A shape drawn small, in its ink, with a bone kiss-cut edge round it so a Black or Royal
 * shape still shows on the night backing. Same geometry as the print file.
 */
export function ShapeGlyph({
  layer,
  className = "size-full",
}: {
  layer: Pick<ShapeLayer, "shape" | "color" | "stretch" | "outline">;
  className?: string;
}) {
  const kind = isShapeKind(layer.shape) ? layer.shape : "rect";
  // Its own proportions, the long side 76 of the 100 view so the edge has room.
  const stretch = shapeStretch(kind, layer.stretch);
  const w = stretch >= 1 ? 76 : 76 * stretch;
  const d = toSvgPath(shapeCommands(kind, w, w / stretch), 50, 50);
  const solid = layer.outline !== true || kind === "line";
  return (
    <svg viewBox="0 0 100 100" className={className} style={{ color: layer.color }} aria-hidden="true" focusable="false">
      <path d={d} className="fill-none stroke-paper" strokeWidth={10} strokeLinejoin="round" />
      <path
        d={d}
        fill={solid ? "currentColor" : "none"}
        stroke={solid ? "none" : "currentColor"}
        strokeWidth={solid ? 0 : 9}
        strokeLinejoin="round"
      />
    </svg>
  );
}
