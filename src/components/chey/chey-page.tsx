import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { SiteShell } from "@/components/site/shell";
import { CHEY_MAKER, CHEY_PIECES } from "@/lib/label/launch";
import { formatMoney } from "@/lib/pod/money";
import { makerPage } from "@/lib/social/api";
import type { RackPiece } from "@/lib/social/types";
import { CheyMark, CheySkyline } from "./art";
import "./chey.css";

/** Styled shots of Cheyenne. Mood only: what can be ordered is in the shop above them. */
const LOOKS = [
  {
    src: "/chey/look-hoodie.webp",
    alt: "Cheyenne in a black cropped hoodie and black cargo joggers",
  },
  { src: "/chey/look-moto.webp", alt: "Cheyenne in a black moto jacket over a black turtleneck" },
  { src: "/chey/look-dress.webp", alt: "Cheyenne in a black fitted one-shoulder dress" },
  { src: "/chey/look-blazer.webp", alt: "Cheyenne in a black tailored blazer and trousers" },
  {
    src: "/chey/look-performance.webp",
    alt: "Cheyenne in a black zip jacket, crop top and leggings",
  },
] as const;

const TAPE = ["Black", "Red", "Made to order", "Chey Society"];

type State =
  | { status: "loading" }
  | { status: "ready"; pieces: RackPiece[] }
  | { status: "error"; message: string };

function useCheyPieces(): State {
  const [state, setState] = useState<State>({ status: "loading" });
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (triesLeft: number) =>
      makerPage({ data: { handle: CHEY_MAKER.handle } })
        .then((shop) => {
          if (!live) return;
          // Her launch order first (hoodie, tee, crew, joggers), anything newer after.
          const rank = (piece: RackPiece) => {
            const at = CHEY_PIECES.findIndex((item) => item.title === piece.title);
            return at === -1 ? CHEY_PIECES.length : at;
          };
          setState({ status: "ready", pieces: [...shop.pieces].sort((a, b) => rank(a) - rank(b)) });
          // Her shop may still be stocking on a brand-new server. Look again until it's all there.
          const missing = CHEY_PIECES.some(
            (item) => !shop.pieces.some((piece) => piece.title === item.title),
          );
          if (missing && triesLeft > 0) timer = setTimeout(() => void load(triesLeft - 1), 10_000);
        })
        .catch((reason: unknown) => {
          if (live)
            setState({
              status: "error",
              message: reason instanceof Error ? reason.message : "Her pieces did not load.",
            });
        });
    void load(3);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, []);
  return state;
}

export function CheyHero() {
  return (
    <section className="relative isolate min-h-[100svh] overflow-hidden pt-16">
      <div className="mx-auto grid w-full max-w-7xl gap-8 px-4 pt-10 pb-56 sm:px-6 md:grid-cols-[1.15fr_1fr] md:items-center md:pt-16 md:pb-64">
        <div className="relative z-10 min-w-0">
          <p
            className="chey-kicker chey-rise text-sm"
            style={{ "--d": "60ms" } as React.CSSProperties}
          >
            Made to order · Printed when you buy
          </p>
          <h1 className="mt-5">
            <span
              className="chey-shout chey-rise block text-[clamp(5.5rem,22vw,13rem)]"
              style={{ "--d": "140ms" } as React.CSSProperties}
            >
              Chey
            </span>
            <span
              className="chey-hush chey-rise -mt-[0.12em] block text-[clamp(4.6rem,18vw,11rem)] leading-[0.9]"
              style={{ "--d": "260ms" } as React.CSSProperties}
            >
              Society
            </span>
          </h1>
          <p
            className="chey-shout chey-rise mt-8 text-[clamp(1.9rem,5vw,3rem)] leading-[0.9]"
            style={{ "--d": "420ms" } as React.CSSProperties}
          >
            Black. Red. <span className="chey-hush">Hers.</span>
          </p>
          <div
            className="chey-rise mt-9 flex flex-wrap gap-3"
            style={{ "--d": "560ms" } as React.CSSProperties}
          >
            <a href="#chey-shop" className="chey-btn">
              Shop her pieces <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </a>
            <a href="#chey-looks" className="chey-btn chey-btn-ghost">
              The looks
            </a>
          </div>
        </div>
        <div
          className="chey-rise relative min-w-0"
          style={{ "--d": "200ms" } as React.CSSProperties}
        >
          <div className="chey-photo mx-auto aspect-[4/5] w-full max-w-md">
            <img
              src="/chey/look-hoodie-close.webp"
              alt="Cheyenne in a black hoodie with the Chey Society mark on the chest"
              className="h-full w-full object-cover object-top"
              fetchPriority="high"
            />
            <span className="chey-kicker absolute top-3 right-3 z-10 bg-[var(--chey-night)]/70 px-2 py-1 text-[0.65rem] text-[var(--chey-bone)]">
              AI image
            </span>
          </div>
          <CheyMark className="absolute -bottom-10 -left-4 w-36 drop-shadow-[0_10px_30px_rgba(0,0,0,0.9)] sm:w-48 md:-left-16" />
        </div>
      </div>
      <CheySkyline className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-64 w-full md:h-80" />
    </section>
  );
}

export function CheyTape() {
  const words = [...TAPE, ...TAPE, ...TAPE];
  return (
    <div
      className="overflow-hidden border-y border-[var(--chey-line)] bg-[var(--chey-red)] py-3"
      aria-hidden="true"
    >
      <div className="chey-marquee flex w-max gap-8 whitespace-nowrap">
        {words.map((word, index) => (
          <span key={index} className="chey-shout text-2xl leading-none text-[var(--chey-bone)]">
            {word} <span className="chey-hush text-[var(--chey-night)]">·</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function PieceCard({ piece }: { piece: RackPiece }) {
  return (
    <Link
      to="/rack/$slug"
      params={{ slug: piece.slug }}
      className="chey-card group flex min-w-0 flex-col bg-[var(--chey-asphalt)] outline-offset-4 focus-visible:outline-2 focus-visible:outline-[var(--chey-red)]"
    >
      <div className="aspect-square overflow-hidden bg-[#1c1c20]">
        {piece.mockupUrl ? (
          <img
            src={piece.mockupUrl}
            alt={`${piece.title}, ${piece.colorName}`}
            className="h-full w-full object-contain"
            loading="lazy"
          />
        ) : null}
      </div>
      <div className="flex items-end justify-between gap-3 border-t border-[var(--chey-line)] p-4">
        <div className="min-w-0">
          <h3 className="chey-shout text-2xl leading-none">
            {piece.title.replace(/^Chey Society /, "")}
          </h3>
          <p className="mt-1.5 text-sm text-[var(--chey-steel)]">
            {piece.productName} · {piece.colorName}
          </p>
        </div>
        <span className="chey-shout shrink-0 text-2xl leading-none text-[var(--chey-red)]">
          {formatMoney(piece.retailCents, piece.currency)}
        </span>
      </div>
    </Link>
  );
}

export function CheyShop() {
  const state = useCheyPieces();
  return (
    <section
      id="chey-shop"
      className="mx-auto w-full max-w-7xl scroll-mt-20 px-4 py-20 sm:px-6 md:py-28"
    >
      <div className="flex flex-wrap items-end justify-between gap-6">
        <h2 className="chey-shout text-[clamp(3.2rem,9vw,6rem)]">
          Her <span className="chey-hush">pieces</span>
        </h2>
        <p className="max-w-sm text-[var(--chey-steel)]">
          Her mark on heavy black blanks. Each one is printed when you order it and ships to your
          door.
        </p>
      </div>
      {state.status === "loading" ? (
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
          {[0, 1, 2, 3].map((key) => (
            <div key={key} className="aspect-[4/5] animate-pulse bg-[var(--chey-asphalt)]" />
          ))}
        </div>
      ) : null}
      {state.status === "error" ? (
        <p className="mt-10 border border-[var(--chey-line)] p-5 text-[var(--chey-steel)]">
          {state.message} Try again in a moment.
        </p>
      ) : null}
      {state.status === "ready" ? (
        state.pieces.length > 0 ? (
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {state.pieces.map((piece) => (
              <PieceCard key={piece.id} piece={piece} />
            ))}
          </div>
        ) : (
          <p className="mt-10 border border-[var(--chey-line)] p-5 text-[var(--chey-steel)]">
            Her pieces are being printed onto the rack. Check back in a minute.
          </p>
        )
      ) : null}
    </section>
  );
}

export function CheyLooks() {
  return (
    <section
      id="chey-looks"
      className="scroll-mt-20 border-t border-[var(--chey-line)] py-20 md:py-28"
    >
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-end justify-between gap-6 px-4 sm:px-6">
        <h2 className="chey-shout text-[clamp(3.2rem,9vw,6rem)]">
          The <span className="chey-hush">looks</span>
        </h2>
        <p className="max-w-sm text-[var(--chey-steel)]">
          How she wears it. These shots are AI generated; her pieces are up top.
        </p>
      </div>
      <div
        tabIndex={0}
        role="region"
        aria-label="The looks, scroll sideways"
        className="chey-strip mt-10 flex gap-4 overflow-x-auto px-4 pb-4 sm:px-6 md:px-[max(1.5rem,calc((100vw-80rem)/2+1.5rem))]"
      >
        {LOOKS.map((look, index) => (
          <figure
            key={look.src}
            className="chey-photo w-[72vw] max-w-[22rem] shrink-0 sm:w-[18rem]"
          >
            <img
              src={look.src}
              alt={look.alt}
              className="aspect-[2/3] w-full object-cover"
              loading="lazy"
            />
            <figcaption className="chey-kicker absolute inset-x-3 bottom-3 z-10 flex justify-between text-xs text-[var(--chey-bone)]">
              <span>Look {String(index + 1).padStart(2, "0")}</span>
              <span className="text-[var(--chey-steel)]">AI image</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

function Outro() {
  return (
    <section className="relative isolate overflow-hidden border-t border-[var(--chey-line)]">
      <div className="mx-auto flex w-full max-w-7xl flex-col items-start gap-8 px-4 py-20 sm:px-6 md:flex-row md:items-center md:justify-between md:py-24">
        <div className="flex items-center gap-6">
          <CheyMark className="w-24 shrink-0 sm:w-32" />
          <p className="chey-shout text-[clamp(2.4rem,7vw,4.5rem)]">
            Chey <span className="chey-hush">Society</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a href="#chey-shop" className="chey-btn">
            Shop her pieces
          </a>
          <Link
            to="/m/$handle"
            params={{ handle: CHEY_MAKER.handle }}
            className="chey-btn chey-btn-ghost"
          >
            Her shop window
          </Link>
        </div>
      </div>
    </section>
  );
}

export function CheyPage() {
  return (
    <SiteShell overlayHeader>
      <div className="chey">
        <CheyHero />
        <CheyTape />
        <CheyShop />
        <CheyLooks />
        <Outro />
      </div>
    </SiteShell>
  );
}
