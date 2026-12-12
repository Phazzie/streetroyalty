/**
 * The Night poster: a store's name as a poster headline, a tape of its words, its pieces on
 * cards. Lifted from Chey Society's page, which is one use of these parts. Every colour and
 * face comes from the --pf-* variables (posterVars in src/lib/social/store-face.ts).
 */
import type { CSSProperties, ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { formatMoney } from "@/lib/pod/money";
import type { RackPiece } from "@/lib/social/types";
import "./poster.css";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/** The hero: kicker, the name in two faces, a line, the buttons, and art beside it. */
export function PosterHero({
  kicker,
  name,
  line,
  actions,
  art,
  backdrop,
}: {
  kicker: ReactNode;
  /** The name, split by splitName: shouted, then hushed. */
  name: [string, string];
  line?: ReactNode;
  actions?: ReactNode;
  art?: ReactNode;
  /** Drawn behind the bottom of the hero, like Chey's skyline. */
  backdrop?: ReactNode;
}) {
  const [first, last] = name;
  return (
    <section className="relative isolate min-h-[100svh] overflow-hidden pt-16">
      <div className="mx-auto grid w-full max-w-7xl gap-8 px-4 pt-10 pb-56 sm:px-6 md:grid-cols-[1.15fr_1fr] md:items-center md:pt-16 md:pb-64">
        <div className="relative z-10 min-w-0">
          <p className="pf-kicker pf-rise text-sm" style={delay(60)}>
            {kicker}
          </p>
          <h1 className="mt-5">
            <span
              className="pf-shout pf-rise block text-[clamp(5.5rem,22vw,13rem)]"
              style={delay(140)}
            >
              {first}
            </span>
            {last ? (
              <span
                className="pf-hush pf-rise -mt-[0.12em] block text-[clamp(4.6rem,18vw,11rem)] leading-[0.9]"
                style={delay(260)}
              >
                {last}
              </span>
            ) : null}
          </h1>
          {line ? (
            <p
              className="pf-shout pf-rise mt-8 text-[clamp(1.9rem,5vw,3rem)] leading-[0.9]"
              style={delay(420)}
            >
              {line}
            </p>
          ) : null}
          {actions ? (
            <div className="pf-rise mt-9 flex flex-wrap gap-3" style={delay(560)}>
              {actions}
            </div>
          ) : null}
        </div>
        {art ? (
          <div className="pf-rise relative min-w-0" style={delay(200)}>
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
            {word} <span className="pf-hush text-[var(--pf-ground)]">·</span>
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
}: {
  first: string;
  last: string;
  note?: ReactNode;
  className?: string;
}) {
  return (
    <div className={["flex flex-wrap items-end justify-between gap-6", className].join(" ").trim()}>
      <h2 className="pf-shout text-[clamp(3.2rem,9vw,6rem)]">
        {/* One text node with its space, so it is set exactly as plain text would be. */}
        {`${first} `}
        <span className="pf-hush">{last}</span>
      </h2>
      {note ? <p className="max-w-sm text-[var(--pf-muted)]">{note}</p> : null}
    </div>
  );
}

export function PosterGrid({ children }: { children: ReactNode }) {
  return <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{children}</div>;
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

/** A piece on a card: its mockup, its title, what it is, and its real price. */
export function PosterCard({ piece, title = piece.title }: { piece: RackPiece; title?: string }) {
  return (
    <Link
      to="/rack/$slug"
      params={{ slug: piece.slug }}
      className="pf-card group flex min-w-0 flex-col bg-[var(--pf-surface)] outline-offset-4 focus-visible:outline-2 focus-visible:outline-[var(--pf-accent)]"
    >
      <div className="aspect-square overflow-hidden bg-raised">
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
          <h3 className="pf-shout text-2xl leading-none">{title}</h3>
          <p className="mt-1.5 text-sm text-[var(--pf-muted)]">
            {piece.productName} · {piece.colorName}
          </p>
        </div>
        <span className="pf-shout shrink-0 text-2xl leading-none text-[var(--pf-accent-text)]">
          {formatMoney(piece.retailCents, piece.currency)}
        </span>
      </div>
    </Link>
  );
}
