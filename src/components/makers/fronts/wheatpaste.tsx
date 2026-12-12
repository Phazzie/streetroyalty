/**
 * The Wheatpaste front: a store's pieces pasted up like bills on a wall, taped at the
 * corners. The wall is the store's ground; the paper is mostly its ink. Every colour and face
 * comes from variables (posterVars, wheatpasteVars); every turn, tear and tape corner comes
 * from a hash of the piece id, so the server and the browser hang the same wall.
 */
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { MakerCrown } from "@/components/makers/maker-crown";
import { CrownButton } from "@/components/rack/crown-button";
import { formatMoney } from "@/lib/pod/money";
import { nameFit, posterVars } from "@/lib/social/store-face";
import type { RackPiece } from "@/lib/social/types";
import { useNameFit } from "./name-fit";
import {
  billFor,
  nameStrips,
  stripScale,
  stripTurns,
  WALL_SHAPES,
  wheatpasteVars,
} from "./paste-up";
import type { FrontViewProps } from "./store-front";
import "./wheatpaste.css";

/** Only the first few bills paste up on arrival; the rest are simply there. */
const PASTE_MAX = 8;

const vars = (values: Record<string, string | number>) => values as CSSProperties;

/** A strip of tape over a corner. Decoration only. */
function Tape({ corner }: { corner: string }) {
  return <span aria-hidden="true" className={`wp-tape wp-tape-${corner}`} />;
}

/** A piece as a bill: its mockup on paper, its title, what it is, its real price, a cosign. */
function Bill({
  piece,
  order,
  paste,
  big,
  onCrown,
}: {
  piece: RackPiece;
  /** Its place on the wall, for the paste-up's stagger. */
  order: number;
  paste: boolean;
  big: boolean;
  onCrown?: (next: { crowned: boolean; crowns: number }) => void;
}) {
  const { turn, edge, tape, under } = billFor(piece.id);
  const classes = [
    "wp-bill relative min-w-0",
    paste && order < PASTE_MAX ? "wp-paste" : "",
    under ? "wp-under" : "",
    big ? "wp-big" : "",
  ];
  return (
    <article
      className={classes.join(" ").trim()}
      style={vars({ "--wp-turn": `${turn}deg`, "--wp-i": order })}
      data-turn={turn}
      data-edge={edge}
    >
      <Link
        to="/rack/$slug"
        params={{ slug: piece.slug }}
        className={`wp-paper wp-edge-${edge} flex min-w-0 flex-col px-2.5 pt-2.5 pb-7 sm:px-3 sm:pt-3`}
      >
        <div className="wp-shot aspect-square overflow-hidden">
          {piece.mockupUrl ? (
            <img
              src={piece.mockupUrl}
              alt={`${piece.title}, ${piece.colorName}`}
              className="h-full w-full object-contain"
              loading="lazy"
            />
          ) : null}
        </div>
        <h3 className="wp-title mt-3 break-words">{piece.title}</h3>
        <p className="wp-meta mt-1">
          {piece.productName} · {piece.colorName}
        </p>
        <span className="wp-price mt-2">{formatMoney(piece.retailCents, piece.currency)}</span>
      </Link>
      {tape.map((corner) => (
        <Tape key={corner} corner={corner} />
      ))}
      {onCrown ? (
        <CrownButton
          designId={piece.id}
          crowns={piece.crowns}
          crowned={piece.crownedByMe}
          handle={piece.maker.handle}
          onChange={onCrown}
          className="absolute top-4 right-4 z-10"
        />
      ) : null}
    </article>
  );
}

/** A section heading pasted up as a strip: the first words shouted, the last hushed. */
function StripHeading({ id, first, last }: { id: string; first: string; last: string }) {
  return (
    <h2 id={id} className="wp-heading">
      {`${first} `}
      <span className="wp-heading-last">{last}</span>
    </h2>
  );
}

/** A line pasted where the pieces would be. */
function PastedNote({ children }: { children: ReactNode }) {
  return (
    <div className="wp-note relative mt-10 max-w-md">
      <div className="wp-paper wp-edge-1 p-5">{children}</div>
      <Tape corner="tl" />
      <Tape corner="br" />
    </div>
  );
}

/** The store's mark pasted on its own sheet: the logo, else the maker's crown. */
function MarkSheet({
  mark,
  handle,
  paste,
}: {
  mark: string | null;
  handle: string;
  paste: boolean;
}) {
  return (
    <div
      data-hero-art
      className={`wp-marksheet relative mr-3 ml-auto w-fit md:mx-auto ${paste ? "wp-paste" : ""}`}
      style={vars({ "--wp-turn": "3deg", "--wp-i": 2 })}
    >
      <div className="wp-paper wp-edge-2 grid place-items-center p-4 sm:p-7">
        {mark ? (
          <img src={mark} alt="" className="h-24 w-24 object-contain sm:h-44 sm:w-44" />
        ) : (
          <MakerCrown handle={handle} size={120} />
        )}
      </div>
      <Tape corner="tl" />
      <Tape corner="tr" />
    </div>
  );
}

const LABELS = {
  pieces: ["Piece", "Pieces"],
  followers: ["Follower", "Followers"],
  crowns: ["Cosign", "Cosigns"],
} as const;

export function WheatpasteFront({
  face,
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
  compact = false,
}: FrontViewProps) {
  const paste = !compact;
  const words = nameStrips(maker.name);
  const turns = stripTurns(words.length);
  // One size for every strip, from the longest strip (its spaces count as letters), smaller
  // when there are many; the fit pass shrinks one that still won't fit.
  const longest = words.map((strip) => strip.replace(/\s/g, "x")).join(" ");
  const guess = nameFit([longest, ""], face.display, face.body).first;
  const scale = stripScale(words.length);
  const size = scale === 1 ? guess : `calc(${guess} * ${scale.toFixed(2)})`;
  const nameRef = useNameFit(size, undefined, maker.name);
  const bill = (start: number, big: boolean) => (piece: RackPiece, index: number) => (
    <Bill
      key={piece.id}
      piece={piece}
      order={start + index}
      paste={paste}
      big={big}
      onCrown={onCrown ? (next) => onCrown(piece.id, next) : undefined}
    />
  );
  const counts = [
    ["pieces", maker.pieces],
    ["followers", maker.followers],
    ["crowns", maker.crowns],
  ] as const;
  return (
    <div
      className="pf wp relative overflow-x-clip"
      data-front="wheatpaste"
      style={vars({ ...posterVars(face), ...wheatpasteVars(face), ...WALL_SHAPES })}
    >
      <section className="wp-room relative isolate overflow-hidden">
        <div className="wp-stencil" aria-hidden="true">
          {[0, 1, 2, 3].map((row) => (
            <span key={row}>{maker.name}</span>
          ))}
        </div>
        <div
          className={`relative z-10 mx-auto grid w-full max-w-7xl gap-10 px-4 sm:px-6 md:grid-cols-[1.25fr_0.75fr] md:items-center ${compact ? "pt-6 pb-8" : "pt-8 pb-10 md:pt-14 md:pb-14"}`}
        >
          <div className="min-w-0">
            <p className="pf-kicker text-sm">
              {look.banner || "Made to order · Printed when you buy"}
            </p>
            <h1 ref={nameRef} className="pf-fit mt-6">
              <span
                className="flex flex-col items-start gap-2"
                data-name-size={size}
                style={{ fontSize: size }}
              >
                {words.map((word, index) => (
                  <Fragment key={index}>
                    {index > 0 ? " " : null}
                    <span
                      data-name-word=""
                      className={`wp-strip wp-rag-${index % 2} ${paste ? "wp-paste" : ""}`}
                      style={vars({ "--wp-turn": `${turns[index]}deg`, "--wp-i": index })}
                    >
                      {word}
                    </span>
                  </Fragment>
                ))}
              </span>
            </h1>
            {face.tagline ? <p className="wp-tagline">{face.tagline}</p> : null}
            {maker.bio && maker.bio !== face.tagline ? (
              <p className="mt-7 max-w-xl text-lg leading-snug break-words">{maker.bio}</p>
            ) : maker.bio ? null : maker.isMe ? (
              <p className="mt-7 max-w-xl text-[var(--pf-muted)]">
                No bio yet. Say what you make in a line or two.
              </p>
            ) : null}
            <div className="mt-6 flex flex-wrap items-center gap-x-7 gap-y-4">
              <dl className="flex gap-6">
                {counts.map(([key, value]) => (
                  <div key={key} className="flex flex-col-reverse">
                    <dt className="pf-kicker mt-1.5 text-[0.65rem] tracking-[0.2em]">
                      {LABELS[key][value === 1 ? 0 : 1]}
                    </dt>
                    <dd className="pf-shout text-4xl tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {action}
            </div>
            {pieces.length > 0 || ownerLink ? (
              <div className="mt-8 flex flex-wrap gap-3">
                {pieces.length > 0 ? (
                  <a href="#store-pieces" className="pf-btn">
                    Shop the pieces <ArrowRight className="h-5 w-5" aria-hidden="true" />
                  </a>
                ) : null}
                {ownerLink}
              </div>
            ) : null}
          </div>
          <MarkSheet mark={face.mark} handle={maker.handle} paste={paste} />
        </div>
      </section>
      <div
        id="store-pieces"
        className="wp-room mx-auto w-full max-w-7xl scroll-mt-20 px-4 pt-8 pb-14 sm:px-6 md:pt-10 md:pb-20"
      >
        {lead.length > 0 ? (
          <section aria-labelledby="wp-lead" className="mb-20">
            <StripHeading id="wp-lead" first="In the" last="window" />
            <div className="wp-wall mt-10 grid grid-cols-1 gap-x-6 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {lead.map(bill(0, true))}
            </div>
          </section>
        ) : null}
        <section aria-labelledby="wp-rack">
          <StripHeading
            id="wp-rack"
            first={lead.length > 0 ? "Everything" : "On the"}
            last={lead.length > 0 ? "else" : "rack"}
          />
          {pieces.length === 0 ? (
            <PastedNote>
              <p>
                {maker.isMe
                  ? "Your window is empty. Publish a piece from the studio and it hangs here."
                  : "Nothing in the window yet."}
              </p>
              {maker.isMe ? (
                <Link to="/studio" className="pf-btn mt-4 flex w-fit">
                  Open the studio
                </Link>
              ) : null}
            </PastedNote>
          ) : rest.length === 0 ? (
            <PastedNote>
              <p>Everything is in the window.</p>
            </PastedNote>
          ) : (
            <div className="wp-wall mt-10 grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-6 lg:grid-cols-4">
              {rest.map(bill(lead.length, false))}
            </div>
          )}
          {more}
        </section>
        {footer ? (
          <div className="mt-16 flex justify-end border-t border-[var(--pf-line)] pt-3">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
