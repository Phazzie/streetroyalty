import { Link } from "@tanstack/react-router";
import { CheyHero, CheyLooks, CheyShop, CheyTape } from "@/components/chey/chey-page";
import { Reveal } from "@/components/site/reveal";
import { SiteShell } from "@/components/site/shell";
import { garmentMockupSvg } from "@/lib/gfx/garments";
import { blankDrawShape, houseBlank } from "@/lib/pod/house-blanks";
import { COLOR } from "@/lib/tokens";

function rackPiece(id: string, colorCode: string, text: string, ink: string) {
  const blank = houseBlank(id);
  const color = blank?.colors.find((item) => item.code === colorCode) ?? blank?.colors[0];
  return {
    alt: `${blank?.name ?? "Blank"} in ${color?.name ?? "black"}, with ${text} printed on the front`,
    src: garmentMockupSvg({
      shape: blank ? blankDrawShape(blank) : "hoodie",
      // Never drawn: each of the three blanks below has a black (home.test.ts).
      colorHex: color?.hex ?? COLOR.garment.fallback,
      placement: "front",
      layers: [
        {
          id: "print",
          type: "text",
          text,
          font: "Archivo Black",
          color: ink,
          x: 0.5,
          y: 0.32,
          scale: 1,
          rotation: 0,
        },
      ],
    }),
  };
}

/** Two real pieces a person could try on from the rack and then order. */
const STUDIO_PIECE = rackPiece("tee-heavy", "black", "YOUR ART", COLOR.paper);

const FITTING_PIECES = [
  rackPiece("hoodie-pullover", "black", "CHEY", COLOR.accentDeco),
  rackPiece("jogger-court", "black", "SOCIETY", COLOR.paper),
];


const FITTING_STEPS = [
  {
    n: "01",
    title: "Pick a piece",
    body: "Anything on the rack. Only pieces you can really order.",
  },
  {
    n: "02",
    title: "Hold it up to the mirror",
    body: "Ask to try it on. It asks before it spends, because every picture costs.",
  },
  {
    n: "03",
    title: "See it worn",
    body: "A generated picture of the piece on a person. Not a photo and not a print proof.",
  },
];

const PROCESS = [
  {
    n: "01",
    title: "Pick a real blank",
    body: "A tee, hoodie, crewneck, long-sleeve, sweatpants or tote. Only the colours and sizes Printful really has.",
  },
  {
    n: "02",
    title: "Art on every spot",
    body: "Front, back, sleeves, down each leg. Each spot holds its own art, and each extra one shows what it adds to the price.",
  },
  {
    n: "03",
    title: "Printed after you pay",
    body: "Nothing is made until it is bought. Printful prints it straight onto the blank and ships it.",
  },
];

/** The newer rooms, listed like the back of a record. */
const SIDE_B = [
  {
    to: "/rack",
    title: "Makers",
    line: "Every piece on the rack carries its maker's name. Follow the ones you rate.",
  },
  {
    to: "/me",
    title: "Your page",
    line: "Pick a maker name. Every piece you put up carries it.",
  },
  {
    to: "/gallery",
    title: "Saved pieces",
    line: "Everything you saved in the studio, waiting for you.",
  },
  {
    to: "/made",
    title: "How it's made",
    line: "Printing, in plain words. And where the money goes.",
  },
] as const;

const GO =
  "inline-flex h-14 items-center bg-accent px-6 font-sans text-lg text-accent-fg";
const GO_GHOST =
  "inline-flex h-14 items-center border-2 border-fg/70 px-6 font-sans text-lg text-fg";

function SectionHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Reveal className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <h2 className="display min-w-0 text-5xl break-words sm:text-6xl lg:text-7xl">{title}</h2>
      {children}
    </Reveal>
  );
}

export function HomePage() {
  return (
    <SiteShell overlayHeader>
      <div className="chey">
        <CheyHero />
        <CheyTape />
        <CheyShop />
        <CheyLooks />
      </div>

      <section className="night relative overflow-hidden">
        <div className="mx-auto grid w-full max-w-7xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-16 lg:py-28">
          <div>
            <Reveal>
              <h2 className="display min-w-0 text-5xl break-words sm:text-6xl lg:text-7xl">
                See it worn first.
              </h2>
              <p className="mt-6 max-w-[36rem] text-lg text-muted">
                See it worn on a person before a single piece is made.
              </p>
            </Reveal>
            <ol className="mt-10 flex flex-col">
              {FITTING_STEPS.map((step, index) => (
                <Reveal
                  as="li"
                  key={step.n}
                  delay={index * 90}
                  className="flex gap-5 border-t border-line py-5"
                >
                  <span className="display text-3xl text-accent">{step.n}</span>
                  <div>
                    <p className="font-display text-lg uppercase">{step.title}</p>
                    <p className="mt-1 text-muted">{step.body}</p>
                  </div>
                </Reveal>
              ))}
            </ol>
            <Reveal className="mt-8">
              <Link to="/rack" className={GO}>
                Go to the rack
              </Link>
            </Reveal>
          </div>
          <Reveal className="relative mx-auto grid w-full max-w-md grid-cols-2 gap-3 sm:gap-4 lg:max-w-none">
            {FITTING_PIECES.map((piece, index) => (
              <img
                key={piece.alt}
                src={piece.src}
                alt={piece.alt}
                width={400}
                height={400}
                decoding="async"
                className={`aspect-2/3 w-full border-2 bg-surface object-contain ${index === 0 ? "translate-y-8 border-accent-soft" : "border-bone-soft"}`}
              />
            ))}
          </Reveal>
        </div>
      </section>

      <section className="paper">
        <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <SectionHead title="No mystery">
            <Link
              to="/made"
              className="font-sans text-base underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
            >
              How it’s made, in plain words
            </Link>
          </SectionHead>
          <ol className="mt-12 grid gap-10 md:grid-cols-3 md:gap-8">
            {PROCESS.map((step, index) => (
              <Reveal
                as="li"
                key={step.n}
                delay={index * 90}
                className="min-w-0 border-t-2 border-ink pt-5"
              >
                <span className="display text-5xl text-subtle">{step.n}</span>
                <h3 className="display mt-3 text-4xl break-words">{step.title}</h3>
                <p className="mt-2 max-w-[36rem] text-muted">{step.body}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <section className="night">
        <div className="mx-auto w-full max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <SectionHead title="Deep cuts">
            <p className="max-w-sm text-muted">
              Four more doors. Every one works without knowing a thing about design.
            </p>
          </SectionHead>
          <ol className="mt-10 border-t-2 border-ink">
            {SIDE_B.map((track, index) => (
              <Reveal as="li" key={track.to} delay={index * 50}>
                <Link
                  to={track.to}
                  className="group grid grid-cols-[2.75rem_minmax(0,1fr)] items-baseline gap-x-3 border-b-2 border-ink py-4 transition-colors duration-150 hover:bg-fg hover:text-bg focus-visible:bg-fg focus-visible:text-bg sm:grid-cols-[4rem_minmax(0,22rem)_1fr] sm:px-3 sm:py-5"
                >
                  <span className="font-sans text-base text-subtle tabular-nums group-hover:text-bg group-focus-visible:text-bg">
                    B{index + 1}
                  </span>
                  <span className="display text-4xl break-words sm:text-5xl">{track.title}</span>
                  <span className="col-start-2 text-muted group-hover:text-bg group-focus-visible:text-bg sm:col-start-3">
                    {track.line}
                  </span>
                </Link>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <section className="paper border-t border-ink">
        <div className="mx-auto grid w-full max-w-7xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:items-center lg:py-28">
          <Reveal>
            <img
              src={STUDIO_PIECE.src}
              alt={STUDIO_PIECE.alt}
              width={600}
              height={600}
              decoding="async"
              className="aspect-square w-full max-w-lg border border-line bg-surface object-contain"
            />
          </Reveal>
          <Reveal delay={100}>
            <h2 className="display min-w-0 text-5xl break-words sm:text-6xl">Make your own piece.</h2>
            <p className="mt-6 max-w-[36rem] text-lg text-muted">
              Pick a blank, place your art and type inside the print area, and pull a mockup before
              it goes on the rack.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/studio" className={GO}>
                Open the studio
              </Link>
              <Link to="/rack" className={GO_GHOST}>
                See the rack
              </Link>
            </div>
          </Reveal>
        </div>
      </section>
    </SiteShell>
  );
}
