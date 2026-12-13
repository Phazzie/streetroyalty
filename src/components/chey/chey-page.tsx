import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import {
  PosterCard,
  PosterGrid,
  PosterGridLoading,
  PosterHeading,
  PosterHero,
  PosterNote,
  PosterTape,
} from "@/components/makers/fronts/poster";
import { SiteShell } from "@/components/site/shell";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { CHEY_PIECES } from "@/lib/label/launch";
import { makerShopUpTo } from "@/lib/social/maker-pages";
import { posterVars, splitName, storeFace } from "@/lib/social/store-face";
import type { RackPiece } from "@/lib/social/types";
import { CheyMark, CheySkyline } from "./art";
import "./chey.css";

const NAME = splitName(CHEY_KIT.name);
const MARK = CHEY_KIT.marks.primary;

/**
 * Her kit's colours and faces as the poster's variables on .chey. A hoisted style rather
 * than a style prop, so the home page's own .chey wrapper gets them too. Every section
 * that reads them renders it, so each works alone. Her prices stay in her decoration red
 * and her buttons and tape in bone, as they always were: her red is a near tie between
 * night and bone, so the computed pick could flip on a tiny palette change.
 */
const KIT_VARS = {
  ...posterVars(storeFace(CHEY_KIT)),
  "--pf-accent-text": CHEY_KIT.palette.accent,
  "--pf-on-accent": CHEY_KIT.palette.ink,
};
const KIT_RULE = `.chey{${Object.entries(KIT_VARS)
  .map(([name, value]) => `${name}:${value}`)
  .join(";")}}`;

function CheyKit() {
  return (
    <style href="chey-kit" precedence="default">
      {KIT_RULE}
    </style>
  );
}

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
      // Every piece of hers, up to the 60 a single read gave before pages came in.
      makerShopUpTo(CHEY_KIT.handle, 60)
        .then((shop) => {
          if (!live) return;
          if ("moved" in shop) throw new Error("Her pieces did not load.");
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
    <>
      <CheyKit />
      <PosterHero
        kicker="Made to order · Printed when you buy"
        name={NAME}
        line={
          <>
            Black. Red. <span className="pf-hush">Hers.</span>
          </>
        }
        actions={
          <>
            <a href="#chey-shop" className="pf-btn">
              Shop her pieces <ArrowRight className="h-5 w-5" aria-hidden="true" />
            </a>
            <a href="#chey-looks" className="pf-btn pf-btn-ghost">
              The looks
            </a>
          </>
        }
        art={
          <>
            <div className="chey-photo mx-auto aspect-[4/5] w-full max-w-md">
              <img
                src="/chey/look-hoodie-close.webp"
                alt="Cheyenne in a black hoodie with the Chey Society mark on the chest"
                className="h-full w-full object-cover object-top"
                fetchPriority="high"
              />
              <span className="pf-kicker absolute top-3 right-3 z-10 bg-[var(--chey-night)]/70 px-2 py-1 text-[0.65rem] text-[var(--chey-bone)]">
                AI image
              </span>
            </div>
            <CheyMark
              src={MARK}
              title={CHEY_KIT.name}
              className="absolute -bottom-10 -left-4 w-36 drop-shadow-[0_10px_30px_rgba(0,0,0,0.9)] sm:w-48 md:-left-16"
            />
          </>
        }
        backdrop={
          <CheySkyline className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-64 w-full md:h-80" />
        }
      />
    </>
  );
}

export function CheyTape() {
  return (
    <>
      <CheyKit />
      <PosterTape words={TAPE} />
    </>
  );
}

export function CheyShop() {
  const state = useCheyPieces();
  return (
    <section
      id="chey-shop"
      className="mx-auto w-full max-w-7xl scroll-mt-20 px-4 py-20 sm:px-6 md:py-28"
    >
      <CheyKit />
      <PosterHeading
        first="Her"
        last="pieces"
        note="Her mark on heavy black blanks. Each one is printed when you order it and ships to your door."
      />
      {state.status === "loading" ? <PosterGridLoading /> : null}
      {state.status === "error" ? (
        <PosterNote>{state.message} Try again in a moment.</PosterNote>
      ) : null}
      {state.status === "ready" ? (
        state.pieces.length > 0 ? (
          <PosterGrid>
            {state.pieces.map((piece) => (
              <PosterCard
                key={piece.id}
                piece={piece}
                title={piece.title.replace(/^Chey Society /, "")}
              />
            ))}
          </PosterGrid>
        ) : (
          <PosterNote>
            Her pieces are being printed onto the rack. Check back in a minute.
          </PosterNote>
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
      <CheyKit />
      <PosterHeading
        first="The"
        last="looks"
        note="How she wears it. These shots are AI generated; her pieces are up top."
        className="mx-auto w-full max-w-7xl px-4 sm:px-6"
      />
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
            <figcaption className="pf-kicker absolute inset-x-3 bottom-3 z-10 flex justify-between text-xs text-[var(--chey-bone)]">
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
      <CheyKit />
      <div className="mx-auto flex w-full max-w-7xl flex-col items-start gap-8 px-4 py-20 sm:px-6 md:flex-row md:items-center md:justify-between md:py-24">
        <div className="flex items-center gap-6">
          <CheyMark src={MARK} title={CHEY_KIT.name} className="w-24 shrink-0 sm:w-32" />
          <p className="pf-shout text-[clamp(2.4rem,7vw,4.5rem)]">
            {`${NAME[0]} `}
            <span className="pf-hush">{NAME[1]}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a href="#chey-shop" className="pf-btn">
            Shop her pieces
          </a>
          <Link
            to="/m/$handle"
            params={{ handle: CHEY_KIT.handle }}
            className="pf-btn pf-btn-ghost"
          >
            Her shop window
          </Link>
          <Link
            to="/guide/$handle"
            params={{ handle: CHEY_KIT.handle }}
            className="pf-btn pf-btn-ghost"
          >
            Her brand guide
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
