/**
 * A store's front: the fixed design its kit names, filled from its face. Each front owns the
 * piece sections too, so the page only hands over data and what to do on a tap.
 */
import type { ReactNode } from "react";
import type { StoreFrontId } from "@/lib/brand/fronts";
import type { StoreFace } from "@/lib/social/store-face";
import type { MakerProfile, RackPiece } from "@/lib/social/types";
import type { StoreLook } from "@/lib/stores/look";
import { CornerFront } from "./corner";
import { PosterFront } from "./poster";
import { WheatpasteFront } from "./wheatpaste";

/** The fronts that are drawn, with what the editor calls them. */
// eslint-disable-next-line react-refresh/only-export-components -- the editor (2.1b) lists fronts from here
export const FRONT_VIEWS: Partial<Record<StoreFrontId, { label: string; note: string }>> = {
  poster: {
    label: "Night poster",
    note: "Your name as a poster headline, a tape of your words, your pieces on cards in your colours.",
  },
  wheatpaste: {
    label: "Wheatpaste",
    note: "Your pieces pasted up like bills on a wall, taped at the corners.",
  },
  corner: {
    label: "Corner store",
    note: "A striped awning over a shop sign, the way every store looked before.",
  },
};

/** The front a store is drawn with: its own when it is drawn yet, else the poster. */
// eslint-disable-next-line react-refresh/only-export-components -- the page picks its shell by it
export function drawnFront(front: StoreFrontId): StoreFrontId {
  return FRONT_VIEWS[front] ? front : "poster";
}

export type StoreFrontProps = {
  face: StoreFace;
  look: StoreLook;
  maker: MakerProfile;
  pieces: RackPiece[];
  /** The follow button. */
  action: ReactNode;
  onCrown?: (pieceId: string, next: { crowned: boolean; crowns: number }) => void;
  /** "Style your store", for the owner. */
  ownerLink?: ReactNode;
  /** The report link, for visitors. */
  footer?: ReactNode;
  /** "Load more", under the pieces, while the maker has more than are showing. */
  more?: ReactNode;
  /** The editor's preview: no full-height hero, no entrance motion. */
  compact?: boolean;
};

/** What each front is given: the props, with the lead pieces picked out. */
export type FrontViewProps = StoreFrontProps & { lead: RackPiece[]; rest: RackPiece[] };

export function StoreFront(props: StoreFrontProps) {
  const leadIds = props.look.lead;
  const lead = leadIds.flatMap((id) => props.pieces.find((piece) => piece.id === id) ?? []);
  const rest = props.pieces.filter((piece) => !leadIds.includes(piece.id));
  const view = { ...props, lead, rest };
  const front = drawnFront(props.face.front);
  if (front === "corner") return <CornerFront {...view} />;
  if (front === "wheatpaste") return <WheatpasteFront {...view} />;
  return <PosterFront {...view} />;
}
