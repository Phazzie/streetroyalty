import type { CSSProperties, ReactNode } from "react";
import { Tee } from "@/components/stores/sheet-parts";
import { PLATFORM } from "@/lib/brand/platform";
import {
  FACES,
  chipType,
  faceCount,
  guideVars,
  rgbOf,
  typeOnLine,
  type GuideColour,
  type GuideData,
} from "@/lib/brand/guide";
import "./brand-guide.css";

/**
 * A brand's guide as a line sheet: the ruled document a label sends to buyers and press.
 * Numbered sections like the brand sheet it was filled in on, every colour on a drawdown
 * card with its name and codes, the type set out as specimens. On screen it wears the kit;
 * on paper (brand-guide.css) it turns to paper and ink, and only the colours keep theirs.
 */
export function BrandGuide({ guide }: { guide: GuideData }) {
  const sections: { title: string; readout: string; body: ReactNode }[] = [
    {
      title: "The mark",
      readout: `On ${guide.markCard.name}`,
      body: <MarkSection guide={guide} />,
    },
    {
      title: "Colours",
      readout: count(guide.colours.length, "colour"),
      body: <ColourSection guide={guide} />,
    },
    {
      title: "Type",
      readout: count(faceCount(guide.face), "face"),
      body: <TypeSection guide={guide} />,
    },
    {
      title: "Pieces",
      readout: count(guide.pieceCount, "piece"),
      body: <PieceSection guide={guide} />,
    },
    {
      title: "Where the mark goes",
      readout: guide.spots.length ? count(guide.spots.length, "spot") : "None set",
      body: <SpotSection guide={guide} />,
    },
  ];

  return (
    <article
      className="gd"
      style={guideVars(guide.face) as CSSProperties}
      aria-labelledby="gd-name"
    >
      <div className="gd-sheet">
        <header className="gd-head">
          <div className="gd-slug">
            <Registration />
            <p className="gd-label">
              Brand guide <span aria-hidden="true">·</span> @{guide.handle}{" "}
              <span aria-hidden="true">·</span> {PLATFORM.name}
            </p>
            <span aria-hidden="true" className="gd-leader" />
            <Registration />
          </div>
          <div className="gd-title">
            <div className="min-w-0">
              <h1 id="gd-name" className="gd-name gd-display">
                {guide.name}
              </h1>
              {guide.tagline ? <p className="gd-tagline">{guide.tagline}</p> : null}
            </div>
            <div className="gd-save">
              <button type="button" className="gd-save-button" onClick={() => window.print()}>
                Save as PDF
              </button>
              <p className="gd-save-hint">Opens your browser's print window. Pick Save as PDF.</p>
            </div>
          </div>
        </header>

        {sections.map((section, index) => {
          const n = String(index + 1).padStart(2, "0");
          return (
            <section key={section.title} className="gd-section" aria-labelledby={`gd-s${n}`}>
              <div className="gd-section-head">
                <h2 id={`gd-s${n}`} className="gd-section-title">
                  <span className="gd-section-n gd-display">{n}</span> <span>{section.title}</span>
                </h2>
                <span aria-hidden="true" className="gd-leader" />
                <span className="gd-label">{section.readout}</span>
              </div>
              {section.body}
            </section>
          );
        })}

        <footer className="gd-foot">
          <Registration />
          <p className="gd-label">Match colours to the codes, not to a screen.</p>
          <span aria-hidden="true" className="gd-leader" />
          {/* The job line, as a press sheet's slug: the brand as it writes its own name. */}
          <p className="gd-code gd-job">
            {guide.name} · @{guide.handle}
          </p>
        </footer>
      </div>
    </article>
  );
}

function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** A printer's registration target: a ring and a cross, the way press sheets line up. */
function Registration() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="gd-reg">
      <circle cx="10" cy="10" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 0v20M0 10h20" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

const SIZES = [96, 48, 24];

function MarkSection({ guide }: { guide: GuideData }) {
  const card = { "--card": guide.markCard.hex } as CSSProperties;
  return (
    <div className="gd-mark">
      <figure className="gd-crop">
        <div className="gd-crop-frame">
          <div className="gd-mark-card gd-keep" style={card}>
            <img src={guide.mark} alt={`${guide.name} mark`} className="gd-mark-big" />
          </div>
        </div>
      </figure>
      <div className="gd-mark-side">
        <dl className="gd-specs">
          <div>
            <dt className="gd-label">Card</dt>
            <dd>{guide.markCard.name}</dd>
          </div>
          <div>
            <dt className="gd-label">Hex</dt>
            <dd className="gd-code">{guide.markCard.hex}</dd>
          </div>
          <div>
            <dt className="gd-label">RGB</dt>
            <dd className="gd-code">{rgbOf(guide.markCard.hex)}</dd>
          </div>
        </dl>
        <ul className="gd-ladder" aria-label="The mark at three sizes">
          {SIZES.map((size) => (
            <li key={size} className="gd-rung">
              <span aria-hidden="true" className="gd-dim" style={{ width: size }} />
              <span className="gd-mark-card gd-keep gd-rung-card" style={card}>
                <img src={guide.mark} alt="" width={size} height={size} />
              </span>
              <span className="gd-code">{size} px</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ColourSection({ guide }: { guide: GuideData }) {
  return (
    <>
      <ul className="gd-chips">
        {guide.colours.map((colour, index) => (
          <Chip key={`${colour.role}-${colour.hex}`} colour={colour} n={index + 1} guide={guide} />
        ))}
      </ul>
      <div className="gd-comes">
        <p className="gd-label">Comes in</p>
        {guide.garments.length > 0 ? (
          <ul className="gd-tees">
            {guide.garments.map((garment) => (
              <li key={garment.hex + garment.name} className="gd-tee">
                <Tee hex={garment.hex} className="gd-keep h-10 w-11 shrink-0" />
                <span>{garment.name}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="gd-note">Every colour the pieces come in.</p>
        )}
      </div>
    </>
  );
}

/**
 * An ink drawdown card: the colour pulled down the card stock, thick then thin, with its
 * name and codes printed under it. A label goes on the colour only where it reads as body
 * text; type that only reads big is shown big.
 */
function Chip({ colour, n, guide }: { colour: GuideColour; n: number; guide: GuideData }) {
  const drawn = chipType(colour, guide.face.ground, guide.face.ink);
  const big = colour.typeOn.level === "big";
  const sample =
    drawn ?? (big ? (colour.typeOn.on === "ink" ? guide.face.ink : guide.face.ground) : null);
  return (
    <li className="gd-chip">
      <div className="gd-chip-draw gd-keep" style={{ "--chip": colour.hex } as CSSProperties}>
        <span aria-hidden="true" className="gd-chip-film" />
        {drawn ? (
          <span className="gd-chip-tag gd-label" style={{ color: drawn }}>
            {colour.role}
          </span>
        ) : null}
        {sample ? (
          <span aria-hidden="true" className="gd-chip-aa gd-display" style={{ color: sample }}>
            Aa
          </span>
        ) : null}
      </div>
      <div className="gd-chip-card">
        <p className="gd-chip-row">
          <span className="gd-label">{colour.role}</span>
          <span className="gd-code">No. {String(n).padStart(2, "0")}</span>
        </p>
        <p className="gd-chip-name">{colour.name}</p>
        <p className="gd-code">{colour.hex}</p>
        <p className="gd-code">{colour.rgb}</p>
        <p className="gd-chip-type">{typeOnLine(colour, guide.colours)}</p>
      </div>
    </li>
  );
}

const ALPHABET = ["ABCDEFGHIJKLM", "NOPQRSTUVWXYZ", "0123456789"];
const BODY_SIZES = [24, 18, 15];

function PieceSection({ guide }: { guide: GuideData }) {
  if (guide.pieces.length === 0) {
    return <p className="gd-note">Nothing on the rack yet.</p>;
  }
  return (
    <>
      {guide.pieceCount > guide.pieces.length ? (
        <p className="gd-note gd-pieces-more">
          The newest {guide.pieces.length} of {guide.pieceCount} on the rack.
        </p>
      ) : null}
      <ul className="gd-pieces">
        {guide.pieces.map((piece) => (
          <li key={piece.slug} className="gd-piece">
            <a href={`/rack/${encodeURIComponent(piece.slug)}`} className="gd-piece-link">
              {piece.picture ? (
                <img src={piece.picture} alt="" className="gd-piece-pic gd-keep" />
              ) : (
                <span aria-hidden="true" className="gd-piece-pic" />
              )}
              <span className="gd-piece-name">{piece.title}</span>
              <span className="gd-note">
                {piece.product} · {piece.colour} · {piece.spot}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

function SpotSection({ guide }: { guide: GuideData }) {
  if (guide.spots.length === 0) return <p className="gd-note">No spots set.</p>;
  const loud = guide.spots.filter((spot) => spot.loud);
  const quiet = guide.spots.filter((spot) => !spot.loud);
  const group = (label: string, list: typeof guide.spots) =>
    list.length > 0 ? (
      <div role="group" aria-label={label} className="gd-spots">
        <p className="gd-label">{label}</p>
        <ul className="gd-spot-list">
          {list.map((spot, index) => (
            <li key={`${spot.title}-${index}`} className="gd-spot">
              {spot.title}
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  return (
    <div className="gd-spot-groups">
      {group("Out loud", loud)}
      {group("Quiet", quiet)}
    </div>
  );
}

function TypeSection({ guide }: { guide: GuideData }) {
  const line = guide.tagline || "Made to order. Printed when you buy.";
  return (
    <div className="gd-type">
      <figure className="gd-specimen gd-specimen-head">
        <figcaption className="gd-specimen-cap">
          <span className="gd-label">Headline</span>
          <span className="gd-code">{FACES[guide.face.display]}</span>
        </figcaption>
        <p className="gd-spec-name gd-display">{guide.name}</p>
        <div className="gd-spec-rows">
          <p aria-hidden="true" className="gd-spec-aa gd-display">
            Aa
          </p>
          <div className="min-w-0">
            {ALPHABET.map((row) => (
              <p key={row} className="gd-spec-row gd-display">
                {row}
              </p>
            ))}
          </div>
        </div>
      </figure>
      <figure className="gd-specimen">
        <figcaption className="gd-specimen-cap">
          <span className="gd-label">Body</span>
          <span className="gd-code">{FACES[guide.face.body]}</span>
        </figcaption>
        <ol className="gd-waterfall">
          {BODY_SIZES.map((size) => (
            <li key={size} className="gd-fall">
              <span className="gd-code gd-fall-size">{size} px</span>
              <span className="gd-spec-body" style={{ fontSize: size }}>
                {line}
              </span>
            </li>
          ))}
        </ol>
      </figure>
    </div>
  );
}
