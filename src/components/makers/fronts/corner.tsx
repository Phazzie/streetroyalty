/** The corner store: the awning shop front every store page had before the fronts. */
import type { CSSProperties } from "react";
import { Link } from "@tanstack/react-router";
import { ShopWindow } from "@/components/makers/shop-window";
import { RackCard } from "@/components/rack/rack-card";
import type { RackPiece } from "@/lib/social/types";
import { isPlainLook, lookVars } from "@/lib/stores/look";
import type { FrontViewProps } from "./store-front";

export function CornerFront({
  look,
  maker,
  pieces,
  lead,
  rest,
  action,
  onCrown,
  ownerLink,
  footer,
  more,
}: FrontViewProps) {
  const dressed = !isPlainLook(look);
  const card = (piece: RackPiece) => (
    <RackCard
      key={piece.id}
      piece={piece}
      showMaker={false}
      onCrown={onCrown ? (next) => onCrown(piece.id, next) : undefined}
    />
  );
  return (
    <div
      className={dressed ? "store-page" : undefined}
      style={dressed ? (lookVars(look) as CSSProperties) : undefined}
    >
      <ShopWindow maker={maker} pieces={pieces} look={look} action={action} />
      {ownerLink ? <p className="mt-4 flex flex-wrap gap-2">{ownerLink}</p> : null}
      {lead.length > 0 ? (
        <section className="mt-8" aria-labelledby="maker-lead">
          <h2 id="maker-lead" className="mb-3 font-display text-xl leading-none uppercase">
            In the window
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">{lead.map(card)}</div>
        </section>
      ) : null}
      <section className="mt-8" aria-labelledby="maker-rack">
        <h2 id="maker-rack" className="mb-3 font-display text-xl leading-none uppercase">
          {lead.length > 0 ? "Everything else" : "On the rack"}
        </h2>
        {pieces.length === 0 ? (
          <div className="empty-state">
            <p>
              {maker.isMe
                ? "Your window is empty. Publish a piece from the studio and it hangs here."
                : "Nothing in the window yet."}
            </p>
            {maker.isMe ? (
              <p className="mt-4">
                <Link to="/studio" className="chip chip-on">
                  Open the studio
                </Link>
              </p>
            ) : null}
          </div>
        ) : rest.length === 0 ? (
          <p className="text-muted">Everything is in the window.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {rest.map(card)}
          </div>
        )}
        {more}
      </section>
      {footer ? (
        <div className="mt-10 flex justify-end border-t border-line pt-3">{footer}</div>
      ) : null}
    </div>
  );
}
