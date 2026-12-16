/**
 * The Night poster: a store's name as a poster headline, a tape of its words, its pieces on
 * cards. Lifted from Chey Society's page, which is one use of these parts. Every colour and
 * face comes from the --pf-* variables (posterVars in src/lib/social/store-face.ts).
 */
import { Fragment, type CSSProperties, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { MakerCrown } from "@/components/makers/maker-crown";
import { CrownButton } from "@/components/rack/crown-button";
import { formatMoney } from "@/lib/pod/money";
import { nameFit, posterVars, splitName, tapeWords } from "@/lib/social/store-face";
import type { RackPiece } from "@/lib/social/types";
import { useNameFit } from "./name-fit";
import type { FrontViewProps } from "./store-front";
import "./poster.css";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * How tall the hero stands: a full screen under an overlaid header (Chey's page), a store
 * page's own height (never a full screen on a phone), or the editor's small preview.
 */
type HeroSize = "screen" | "page" | "compact";

const HERO = {
  screen: {
    section: "relative isolate min-h-[820px] overflow-hidden pt-16",
    inner: "grid min-h-[756px] content-center pt-2 pb-6 md:pt-4 md:pb-8",
  },
  page: {
    section: "relative isolate overflow-hidden md:min-h-[82svh]",
    inner: "pt-8 pb-20 md:pt-14 md:pb-24",
  },
  compact: { section: "relative isolate overflow-hidden", inner: "pt-6 pb-14" },
} as const;

/** A store's name half, a span per word, so the fit pass can measure each one. */
function Words({ text }: { text: string }) {
  return text.split(/\s+/).map((word, index) => (
    <Fragment key={index}>
      {index > 0 ? " " : null}
      <span data-name-word="">{word}</span>
    </Fragment>
  ));
}

/** The hero: kicker, the name in two faces, a line, the buttons, and art beside it. */
export function PosterHero({
  kicker,
  name,
  line,
  lede,
  extra,
  actions,
  art,
  backdrop,
  size = "screen",
  fit,
}: {
  kicker?: ReactNode;
  /** The name, split by splitName: shouted, then hushed. */
  name: [string, string];
  line?: ReactNode;
  /** One sentence under the name, in the body face. */
  lede?: ReactNode;
  /** Under the line, above the buttons: a store's bio and counts. */
  extra?: ReactNode;
  actions?: ReactNode;
  art?: ReactNode;
  /** Drawn behind the bottom of the hero, like Chey's skyline. */
  backdrop?: ReactNode;
  size?: HeroSize;
  /** Font sizes for each half of a store's name (nameFit), in place of Chey's own. */
  fit?: { first: string; last: string };
}) {
  const [first, last] = name;
  const hero = HERO[size];
  // The editor's preview shows the page as it settles, without the entrance.
  const rise = size === "compact" ? "" : "pf-rise ";
  const nameRef = useNameFit(fit?.first, fit?.last, name.join(" "));
  return (
    <section className={hero.section}>
      <div
        className={`mx-auto grid w-full max-w-7xl gap-8 px-4 sm:px-6 md:grid-cols-[1.15fr_1fr] md:items-center ${hero.inner}`}
      >
        <div className="relative z-10 min-w-0">
          {kicker ? (
            <p className={`pf-note ${rise}text-base`} style={delay(60)}>
              {kicker}
            </p>
          ) : null}
          <h1 ref={nameRef} className={fit ? "pf-fit mt-2" : "mt-2"}>
            <span
              className={`pf-shout ${rise}min-w-0 ${fit ? "block" : "text-[clamp(4.75rem,7.2vw,7.25rem)]"}`}
              style={fit ? { ...delay(140), fontSize: fit.first } : delay(140)}
              data-name-size={fit?.first}
            >
              {fit ? <Words text={first} /> : first}
            </span>
            {/* A space between the halves for anything reading the text; blocks don't show it. */}
            {last ? " " : null}
            {last ? (
              <span
                className={
                  fit
                    ? `pf-hush ${rise}mt-[0.04em] block leading-none`
                    : `pf-hush ${rise}text-[clamp(4.75rem,7.2vw,7.25rem)] leading-none`
                }
                style={fit ? { ...delay(260), fontSize: fit.last } : delay(260)}
                data-name-size={fit?.last}
              >
                {fit ? <Words text={last} /> : last}
              </span>
            ) : null}
          </h1>
          {line ? (
            <p
              className={`pf-shout ${rise}mt-6 text-[clamp(1.9rem,5vw,3rem)] leading-none`}
              style={delay(420)}
            >
              {line}
            </p>
          ) : null}
          {lede ? (
            <p className={`${rise}mt-4 max-w-[36rem] text-lg`} style={delay(460)}>
              {lede}
            </p>
          ) : null}
          {extra ? (
            <div className={`${rise}mt-6`} style={delay(490)}>
              {extra}
            </div>
          ) : null}
          {actions ? (
            <div className={`${rise}mt-9 flex flex-wrap gap-3`} style={delay(560)}>
              {actions}
            </div>
          ) : null}
        </div>
        {art ? (
          <div className={`${rise}relative min-w-0`} style={delay(200)}>
            {art}
          </div>
        ) : null}
      </div>
      {backdrop}
    </section>
  );
}

/** An accent band of words, scrolling. Decoration only, so screen readers skip it. */
export function PosterTape({ words }: { words: readonly string[] }) {
  const run = [...words, ...words, ...words];
  return (
    <div
      className="overflow-hidden border-y border-[var(--pf-line)] bg-[var(--pf-accent)] py-3"
      aria-hidden="true"
    >
      <div className="pf-marquee flex w-max gap-8 whitespace-nowrap">
        {run.map((word, index) => (
          <span key={index} className="pf-shout text-2xl leading-none text-[var(--pf-on-accent)]">
            {word} <span className="pf-hush pf-tape-dot">·</span>
          </span>
        ))}
      </div>
    </div>
  );
}

/** A section heading in two faces, with a short note beside it. */
export function PosterHeading({
  first,
  last,
  note,
  className = "",
  id,
  hush = true,
}: {
  first: string;
  last: string;
  note?: ReactNode;
  className?: string;
  id?: string;
  /** The second word in the body face. Off when the head should be one voice. */
  hush?: boolean;
}) {
  return (
    <div className={["flex flex-wrap items-end justify-between gap-6", className].join(" ").trim()}>
      <h2 id={id} className="pf-shout min-w-0 break-words text-[clamp(3.2rem,9vw,6rem)] leading-none">
        {/* One text node with its space, so it is set exactly as plain text would be. */}
        {hush ? (
          <>
            {`${first} `}
            <span className="pf-hush">{last}</span>
          </>
        ) : (
          `${first} ${last}`
        )}
      </h2>
      {note ? <p className="max-w-sm text-[var(--pf-muted)]">{note}</p> : null}
    </div>
  );
}

/** Pieces in a grid: four across on a laptop, or three bigger ones for the window. */
export function PosterGrid({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div
      className={`mt-10 grid gap-4 sm:grid-cols-2 ${wide ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}
    >
      {children}
    </div>
  );
}

/** Four empty cards while the pieces load. */
export function PosterGridLoading() {
  return (
    <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
      {[0, 1, 2, 3].map((key) => (
        <div key={key} className="aspect-[4/5] animate-pulse bg-[var(--pf-surface)]" />
      ))}
    </div>
  );
}

/** A boxed line where the pieces would be: still loading, failed, or none yet. */
export function PosterNote({ children }: { children: ReactNode }) {
  return (
    <p className="mt-10 border border-[var(--pf-line)] p-5 text-[var(--pf-muted)]">{children}</p>
  );
}

/**
 * A piece on a card: its mockup, its title, what it is, and its real price. With onCrown it
 * also wears the cosign button, beside the link rather than inside it.
 */
export function PosterCard({
  piece,
  title = piece.title,
  onCrown,
}: {
  piece: RackPiece;
  title?: string;
  onCrown?: (next: { crowned: boolean; crowns: number }) => void;
}) {
  const focus = "outline-offset-4 focus-visible:outline-2 focus-visible:outline-[var(--pf-accent)]";
  const body = (
    <>
      <div className="aspect-square overflow-hidden bg-[var(--pf-raised)]">
        {piece.mockupUrl ? (
          <img
            src={piece.mockupUrl}
            alt={`${piece.title}, ${piece.colorName}`}
            className="h-full w-full object-contain"
            loading="lazy"
          />
        ) : null}
      </div>
      <div className="flex items-end justify-between gap-3 border-t border-[var(--pf-line)] p-4">
        <div className="min-w-0">
          <h3 className="pf-shout text-2xl leading-none break-words">{title}</h3>
          <p className="mt-1.5 text-sm text-[var(--pf-muted)]">
            {piece.productName} · {piece.colorName}
          </p>
        </div>
        <span className="pf-shout shrink-0 text-2xl leading-none text-[var(--pf-accent-text)]">
          {formatMoney(piece.retailCents, piece.currency)}
        </span>
      </div>
    </>
  );
  if (!onCrown) {
    return (
      <Link
        to="/rack/$slug"
        params={{ slug: piece.slug }}
        className={`pf-card group flex min-w-0 flex-col bg-[var(--pf-surface)] ${focus}`}
      >
        {body}
      </Link>
    );
  }
  return (
    <article className="pf-card group relative flex min-w-0 flex-col bg-[var(--pf-surface)]">
      <Link
        to="/rack/$slug"
        params={{ slug: piece.slug }}
        className={`flex min-w-0 flex-1 flex-col ${focus}`}
      >
        {body}
      </Link>
      <CrownButton
        designId={piece.id}
        crowns={piece.crowns}
        crowned={piece.crownedByMe}
        handle={piece.maker.handle}
        onChange={onCrown}
        className="absolute top-3 right-3 z-10"
      />
    </article>
  );
}

const LABELS = {
  pieces: ["Piece", "Pieces"],
  followers: ["Follower", "Followers"],
  crowns: ["Cosign", "Cosigns"],
} as const;

/** The store's mark on its own card: the logo, else the maker's crown. Decorative. */
function PosterMark({ mark, handle }: { mark: string | null; handle: string }) {
  return (
    <span className="pf-mark inline-grid place-items-center">
      {mark ? (
        <img src={mark} alt="" className="h-28 w-28 object-contain p-2 sm:h-36 sm:w-36" />
      ) : (
        <MakerCrown handle={handle} size={144} />
      )}
    </span>
  );
}

/** The hero's art: a piece in the photo frame with the mark over its corner, or the mark alone. */
function PosterArt({
  piece,
  mark,
  handle,
}: {
  piece: RackPiece | undefined;
  mark: string | null;
  handle: string;
}) {
  if (!piece) {
    return (
      <div data-hero-art className="flex justify-center py-4 md:py-0">
        <PosterMark mark={mark} handle={handle} />
      </div>
    );
  }
  return (
    <div data-hero-art className="relative mr-0 ml-auto w-[84%] max-w-md md:mx-auto md:w-full">
      <div className="pf-frame aspect-[4/5]">
        {piece.mockupUrl ? (
          <img
            src={piece.mockupUrl}
            alt={`${piece.title}, ${piece.colorName}`}
            className="h-full w-full object-contain"
            fetchPriority="high"
          />
        ) : null}
      </div>
      <div className="absolute -bottom-8 -left-[12%] md:-left-14">
        <PosterMark mark={mark} handle={handle} />
      </div>
    </div>
  );
}

/**
 * The Night poster as a store's front: the name as a headline in the store's faces, its
 * banner line above, its tagline under, a piece and its mark beside, the tape of its words,
 * then its pieces on cards.
 */
export function PosterFront({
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
  const name = splitName(maker.name);
  const card = (piece: RackPiece) => (
    <PosterCard
      key={piece.id}
      piece={piece}
      onCrown={onCrown ? (next) => onCrown(piece.id, next) : undefined}
    />
  );
  const counts = [
    ["pieces", maker.pieces],
    ["followers", maker.followers],
    ["crowns", maker.crowns],
  ] as const;
  return (
    <div className="pf" data-front="poster" style={posterVars(face) as CSSProperties}>
      <PosterHero
        size={compact ? "compact" : "page"}
        kicker={look.banner || "Made to order, printed when you buy"}
        name={name}
        fit={nameFit(name, face.display, face.body)}
        line={face.tagline ? <span className="pf-tagline">{face.tagline}</span> : undefined}
        extra={
          <>
            {maker.bio && maker.bio !== face.tagline ? (
              <p className="max-w-xl text-lg leading-snug break-words">{maker.bio}</p>
            ) : maker.bio ? null : maker.isMe ? (
              <p className="max-w-xl text-[var(--pf-muted)]">
                No bio yet. Say what you make in a line or two.
              </p>
            ) : null}
            <div className="mt-6 flex flex-wrap items-center gap-x-7 gap-y-4">
              <dl className="flex gap-6">
                {counts.map(([key, value]) => (
                  <div key={key} className="flex flex-col-reverse">
                    <dt className="pf-note mt-1.5 text-sm">
                      {LABELS[key][value === 1 ? 0 : 1]}
                    </dt>
                    <dd className="pf-shout text-4xl tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {action}
            </div>
          </>
        }
        actions={
          pieces.length > 0 || ownerLink ? (
            <>
              {pieces.length > 0 ? (
                <a href="#store-pieces" className="pf-btn">
                  Shop the pieces
                </a>
              ) : null}
              {ownerLink}
            </>
          ) : undefined
        }
        art={<PosterArt piece={lead[0] ?? pieces[0]} mark={face.mark} handle={maker.handle} />}
      />
      <PosterTape words={tapeWords(maker.name)} />
      <div
        id="store-pieces"
        className="mx-auto w-full max-w-7xl scroll-mt-20 px-4 py-16 sm:px-6 md:py-24"
      >
        {lead.length > 0 ? (
          <section aria-labelledby="pf-lead" className="mb-20">
            <PosterHeading id="pf-lead" first="In the" last="window" />
            <PosterGrid wide>{lead.map(card)}</PosterGrid>
          </section>
        ) : null}
        <section aria-labelledby="pf-rack">
          <PosterHeading
            id="pf-rack"
            first={lead.length > 0 ? "Everything" : "On the"}
            last={lead.length > 0 ? "else" : "rack"}
          />
          {pieces.length === 0 ? (
            <PosterNote>
              {maker.isMe
                ? "Your window is empty. Publish a piece from the studio and it hangs here."
                : "Nothing in the window yet."}
              {maker.isMe ? (
                <Link to="/studio" className="pf-btn mt-4 flex w-fit">
                  Open the studio
                </Link>
              ) : null}
            </PosterNote>
          ) : rest.length === 0 ? (
            <PosterNote>Everything is in the window.</PosterNote>
          ) : (
            <PosterGrid>{rest.map(card)}</PosterGrid>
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
