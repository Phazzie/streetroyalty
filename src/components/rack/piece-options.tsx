import { houseBlank, houseBlankByPrintfulId } from "@/lib/pod/house-blanks";
import type { ShopPiece } from "@/lib/studio/models";

/** "leg_front_left" reads "left leg, front", the way the studio names the spot. */
function spotTitles(piece: ShopPiece): string {
  const blank = houseBlank(piece.templateId) ?? houseBlankByPrintfulId(piece.productId);
  const spots = piece.placements?.length ? piece.placements : [piece.placement];
  const titles = spots.map((key) =>
    (blank?.placements.find((spot) => spot.placement === key)?.title ?? key.replaceAll("_", " ")).toLowerCase(),
  );
  if (titles.length === 1) return `${titles[0]} print`;
  return `printed on ${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}`;
}

/** The blank, its colour and where it prints, under a rack piece's title. */
export function PieceOptions({ piece }: { piece: ShopPiece }) {
  return (
    <p className="mt-2 text-muted">
      {piece.productName} · {piece.colorName} · {spotTitles(piece)}
    </p>
  );
}
