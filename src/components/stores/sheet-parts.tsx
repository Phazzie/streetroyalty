/**
 * The brand sheet's parts: numbered sections like a garment spec sheet, ink tubs and the
 * hang tag. Flat blocks with the site's 2px borders; the
 * only colours that aren't role tokens are the swatches', and those come from data.
 */
import { useContext, type ReactNode } from "react";
import { FONTS, type Font } from "@/lib/stores/look";
import { Locked } from "./brand-draft";

const LABEL = "font-display text-[0.68rem] tracking-[0.16em] uppercase";

/**
 * A numbered section's head, ruled across the sheet like a spec sheet's index line: number,
 * title, a dotted leader and a short readout.
 */
export function SectionHead({
  n,
  title,
  summary,
  first = false,
}: {
  n: string;
  title: string;
  summary?: string;
  first?: boolean;
}) {
  return (
    <div
      className={`-mx-4 flex min-w-0 items-end gap-3 px-4 sm:-mx-5 sm:px-5 ${first ? "pt-1" : "mt-3 border-t-2 border-ink pt-5"}`}
    >
      <h3 className="flex shrink-0 items-baseline gap-2.5">
        <span className="font-display text-4xl leading-none tabular-nums">{n}</span>{" "}
        <span className="font-display text-sm tracking-wide uppercase">{title}</span>
      </h3>
      <span
        aria-hidden="true"
        className="mb-1.5 min-w-3 flex-1 border-b-2 border-dotted border-line"
      />
      {summary ? (
        <span className={`${LABEL} mb-0.5 min-w-0 truncate text-muted`}>{summary}</span>
      ) : null}
    </div>
  );
}

/**
 * A colour to pick, as a round ink tub seen from above. One that can't be picked here is
 * struck through, with the reason under its name.
 */
export function Swatch({
  colour,
  on,
  reason,
  onPick,
}: {
  colour: { name: string; hex: string };
  on: boolean;
  reason?: string;
  onPick: () => void;
}) {
  const locked = useContext(Locked);
  const off = locked || Boolean(reason);
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={off}
      onClick={onPick}
      className={`grid min-h-11 min-w-0 content-start justify-items-center gap-1 border-2 px-1 py-1.5 text-center ${on ? "border-fg bg-raised" : "border-transparent"} ${off ? "cursor-not-allowed" : "hover:border-line"}`}
    >
      <span className="relative grid size-11 place-items-center">
        <span className="grid size-11 place-items-center rounded-full border-2 border-ink bg-sunk p-1">
          <span className="block size-full rounded-full" style={{ background: colour.hex }} />
        </span>
        {reason ? (
          <span aria-hidden="true" className="absolute h-0.5 w-14 -rotate-45 bg-fg" />
        ) : null}
      </span>
      <span className={`${LABEL} leading-tight tracking-[0.06em] break-words`}>{colour.name}</span>
      {reason ? <span className="text-[0.68rem] leading-tight text-muted">{reason}</span> : null}
    </button>
  );
}

/** A grid of swatches, at least four across on a phone. */
export function SwatchGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-4 gap-1 sm:grid-cols-6">{children}</div>;
}

/** The mark on a hang tag: hole, mark, name in the headline face, a QR-sized square. */
export function HangTag({ name, mark, font }: { name: string; mark: string | null; font: Font }) {
  const initials = name
    .split(/\s+/)
    .map((word) => word[0] ?? "")
    .join("")
    .slice(0, 2);
  return (
    <div className="grid w-40 shrink-0 justify-items-center gap-2 border-2 border-ink bg-tag-card px-3 pt-3 text-tag-ink">
      <span
        aria-hidden="true"
        className="size-3.5 rounded-full border-2 border-tag-ink bg-tag-hole"
      />
      <span className="grid size-16 place-items-center">
        {mark ? (
          <img src={mark} alt="Your mark" className="max-h-16 max-w-16 object-contain" />
        ) : (
          <span className="font-display text-4xl leading-none uppercase">{initials}</span>
        )}
      </span>
      <p
        className="w-full text-center text-lg leading-none break-words uppercase"
        style={{ fontFamily: FONTS[font].stack }}
      >
        {name}
      </p>
      <div className="flex w-full items-end justify-between gap-2 border-t-2 border-dashed border-tag-stripe py-2">
        <span className={`${LABEL} text-[0.55rem] text-tag-quiet`}>Made to order</span>
        <span aria-hidden="true" className="relative block size-9 shrink-0 border-2 border-tag-ink">
          <span className="absolute top-0.5 left-0.5 size-2.5 bg-tag-ink" />
          <span className="absolute top-0.5 right-0.5 size-2.5 bg-tag-ink" />
          <span className="absolute bottom-0.5 left-0.5 size-2.5 bg-tag-ink" />
          <span className="absolute right-1 bottom-1 size-1.5 bg-tag-ink" />
          <span className="absolute top-3.5 left-3.5 size-1 bg-tag-ink" />
        </span>
      </div>
    </div>
  );
}
