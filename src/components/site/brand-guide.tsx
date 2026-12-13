import type { CSSProperties, ReactNode } from "react";
import { Tee } from "@/components/stores/sheet-parts";
import { PLATFORM } from "@/lib/brand/platform";
import {
  FACES,
  chipType,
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
      readout: guide.face.display === guide.face.body ? "1 face" : "2 faces",
      body: <TypeSection guide={guide} />,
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
              <h1 id="gd-name" className="gd-name">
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
          <ColourBar colours={guide.colours} />
        </header>

        {sections.map((section, index) => {
          const n = String(index + 1).padStart(2, "0");
          return (
            <section key={section.title} className="gd-section" aria-labelledby={`gd-s${n}`}>
              <div className="gd-section-head">
                <h2 id={`gd-s${n}`} className="gd-section-title">
                  <span className="gd-section-n">{n}</span> <span>{section.title}</span>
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

/** A press sheet's colour bar: every colour solid, then at half and a quarter. */
function ColourBar({ colours }: { colours: GuideColour[] }) {
  return (
    <div aria-hidden="true" className="gd-bar">
      {colours.map((colour) => (
        <span key={`${colour.role}-${colour.hex}`} className="gd-bar-group">
          {["100%", "50%", "25%"].map((share) => (
            <span
              key={share}
              className="gd-bar-cell gd-keep"
              style={{ "--chip": colour.hex, "--share": share } as CSSProperties}
            />
          ))}
        </span>
      ))}
    </div>
  );
}

const SIZES = [96, 48, 24];

function MarkSection({ guide }: { guide: GuideData }) {
  const card = { "--card": guide.markCard.hex } as CSSProperties;
  return (
    <div className="gd-mark">
      <figure className="gd-crop">
        <div className="gd-crop-frame">
          <span aria-hidden="true" className="gd-crop-corner gd-crop-tl" />
          <span aria-hidden="true" className="gd-crop-corner gd-crop-tr" />
          <span aria-hidden="true" className="gd-crop-corner gd-crop-bl" />
          <span aria-hidden="true" className="gd-crop-corner gd-crop-br" />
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
          <span className="gd-chip-tag" style={{ color: drawn }}>
            {colour.role}
          </span>
        ) : null}
        {sample ? (
          <span aria-hidden="true" className="gd-chip-aa" style={{ color: sample }}>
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

function TypeSection({ guide }: { guide: GuideData }) {
  const line = guide.tagline || "Made to order. Printed when you buy.";
  return (
    <div className="gd-type">
      <figure className="gd-specimen gd-specimen-head">
        <figcaption className="gd-specimen-cap">
          <span className="gd-label">Headline</span>
          <span className="gd-code">{FACES[guide.face.display]}</span>
        </figcaption>
        <p className="gd-spec-name">{guide.name}</p>
        <div className="gd-spec-rows">
          <p aria-hidden="true" className="gd-spec-aa">
            Aa
          </p>
          <div className="min-w-0">
            {ALPHABET.map((row) => (
              <p key={row} className="gd-spec-row">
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
