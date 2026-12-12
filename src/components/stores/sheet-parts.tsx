/**
 * The brand sheet's parts: numbered sections like a garment spec sheet, ink tubs, blank
 * tees, the swatch strip and the hang tag. Flat blocks with the site's 2px borders; the
 * only colours that aren't role tokens are the swatches', and those come from data.
 */
import { useContext, useState, type ReactNode } from "react";
import { FONTS, type Font } from "@/lib/stores/look";
import { Locked, WORDS_MAX, WORD_MAX, cleanWord, type KitDraft } from "./brand-draft";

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

/** A named group of chips inside a field. */
export function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="grid gap-1.5">
      <p className="text-sm text-muted">{label}</p>
      {children}
    </div>
  );
}

/** A flat tee in a blank's colour. */
export function Tee({ hex, className }: { hex: string; className: string }) {
  return (
    <svg viewBox="0 0 40 36" aria-hidden="true" className={className}>
      <path
        d="M13 2 4 7 1 15l6 2 2-4v21h22V13l2 4 6-2-3-8-9-5q-7 5-14 0Z"
        className="stroke-ink"
        strokeWidth="2"
        strokeLinejoin="round"
        style={{ fill: hex }}
      />
    </svg>
  );
}

/**
 * A colour to pick: an ink as a round tub seen from above, a blank colour as a small tee.
 * A colour that can't be picked here is struck through, with the reason under its name.
 */
export function Swatch({
  colour,
  kind,
  on,
  reason,
  onPick,
}: {
  colour: { name: string; hex: string };
  kind: "ink" | "cloth";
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
        {kind === "ink" ? (
          <span className="grid size-11 place-items-center rounded-full border-2 border-ink bg-sunk p-1">
            <span className="block size-full rounded-full" style={{ background: colour.hex }} />
          </span>
        ) : (
          <Tee hex={colour.hex} className="h-9 w-10" />
        )}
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

/** The palette as one printed colour bar, each block named underneath. */
export function SwatchStrip({ items }: { items: { role?: string; name: string; hex: string }[] }) {
  return (
    <ol data-testid="swatch-strip" className="flex flex-wrap gap-0.5 border-2 border-ink bg-ink">
      {items.map((item, index) => (
        <li key={`${item.hex}-${index}`} className="min-w-0 grow basis-[22%] bg-surface sm:basis-0">
          <span className="block h-12" style={{ background: item.hex }} />
          <span
            className={`${LABEL} block px-1.5 py-1 leading-tight tracking-[0.06em] break-words`}
          >
            {item.role ? `${item.role} · ` : ""}
            {item.name}
          </span>
        </li>
      ))}
    </ol>
  );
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

/** A toggle chip for a list, like a print spot. */
export function Toggle({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const locked = useContext(Locked);
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={locked}
      onClick={onClick}
      className={`chip ${on ? "chip-on" : ""} ${locked ? "cursor-not-allowed" : ""}`}
    >
      {children}
    </button>
  );
}

/** A plain refusal, said once, in words. */
export function Refusal({ text }: { text: string }) {
  return text ? (
    <p role="status" className="border-l-4 border-accent-deco pl-2 text-sm">
      {text}
    </p>
  ) : null;
}

/** The words a brand never says, struck through; a tap lets one back in. */
export function Words({
  draft,
  setDraft,
  typed,
  setTyped,
}: {
  draft: KitDraft;
  setDraft: (patch: Partial<KitDraft>) => void;
  /** The word in the box. The sheet holds it, so Save keeps one never added. */
  typed: string;
  setTyped: (typed: string) => void;
}) {
  const locked = useContext(Locked);
  const [refusal, setRefusal] = useState("");
  const add = () => {
    const word = cleanWord(typed);
    if (!word) return;
    setTyped("");
    if (draft.avoidWords.some((w) => w.toLowerCase() === word.toLowerCase())) return;
    if (draft.avoidWords.length >= WORDS_MAX)
      return setRefusal("Twenty is the most. Drop one first.");
    setRefusal("");
    setDraft({ avoidWords: [...draft.avoidWords, word] });
  };
  return (
    <>
      {draft.avoidWords.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {draft.avoidWords.map((word, index) => (
            <li key={`${index}-${word}`}>
              <button
                type="button"
                disabled={locked}
                aria-label={`Remove ${word}`}
                onClick={() =>
                  setDraft({ avoidWords: draft.avoidWords.filter((_, i) => i !== index) })
                }
                className="min-h-11 border-2 border-ink bg-sunk px-3 font-display text-sm uppercase line-through decoration-accent-deco decoration-[3px]"
              >
                {word}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-2">
        <input
          value={typed}
          disabled={locked}
          maxLength={WORD_MAX}
          aria-label="A word we never say"
          placeholder="hustle"
          onChange={(event) => setTyped(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
          className="h-12 min-w-0 flex-1 rounded-md border-2 border-ink bg-sunk px-3 text-base text-fg"
        />
        <button type="button" disabled={locked || !typed.trim()} onClick={add} className="chip">
          Add
        </button>
      </div>
      <Refusal text={refusal} />
    </>
  );
}
