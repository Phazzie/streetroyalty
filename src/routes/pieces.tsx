import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { StudioShell } from "@/components/studio/shell";
import { garmentFlatSvg } from "@/lib/gfx/garments";
import type { PieceCard, PieceShelf } from "@/lib/pod/piece-cards";
import { allPieces, catalogReport, refreshCatalog } from "@/lib/studio/pieces-api";
import { formatMoney } from "@/lib/pod/money";
import { studioAccess } from "@/lib/studio/api";
import { pageTitle } from "@/lib/brand/platform";

type Loaded = { shelves: PieceShelf[]; count: number };

export const Route = createFileRoute("/pieces")({
  loader: async (): Promise<Loaded> => {
    try {
      return await allPieces();
    } catch {
      return { shelves: [], count: 0 };
    }
  },
  head: () => ({
    meta: [
      { title: pageTitle("All pieces") },
      { name: "description", content: "Every piece the studio prints, with the spots you can design on, colours, sizes and price." },
    ],
  }),
  component: PiecesPage,
});

const SWATCHES = 7;

function PiecesPage() {
  const { shelves, count } = Route.useLoaderData();
  const [group, setGroup] = useState<string>("all");
  const [query, setQuery] = useState("");

  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return shelves
      .filter((shelf) => group === "all" || shelf.key === group)
      .map((shelf) => ({
        ...shelf,
        pieces: shelf.pieces.filter((piece) => {
          const text = `${piece.name} ${piece.maker}`.toLowerCase();
          return words.every((word) => text.includes(word));
        }),
      }))
      .filter((shelf) => shelf.pieces.length > 0);
  }, [shelves, group, query]);

  const showing = shown.reduce((sum, shelf) => sum + shelf.pieces.length, 0);

  return (
    <StudioShell current="/pieces">
      <header className="mb-4 sm:mb-5">
        <div className="max-sm:hidden">
          <p className="tag">All pieces</p>
        </div>
        <h1 className="font-display text-3xl leading-[0.95] tracking-tight sm:mt-3 sm:text-6xl">
          <span className="text-accent">{count}</span> pieces.
          <br />
          Every one prints.
        </h1>
        <p className="mt-3 max-w-xl text-muted max-sm:hidden">
          Pick a blank, see every spot you can put art on and what each spot adds, then take it into the studio.
        </p>
      </header>

      <div className="sticky top-16 z-30 -mx-4 mb-5 border-y border-line bg-night/95 px-4 py-3 backdrop-blur-md">
        <label className="sr-only" htmlFor="piece-search">
          Find a piece
        </label>
        <input
          id="piece-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a piece: heavyweight, crop, Gildan…"
          className="mb-3 h-11 w-full border-2 border-ink bg-surface px-3 font-sans text-base text-fg placeholder:text-subtle focus:border-accent focus:outline-none"
        />
        <nav aria-label="Kinds of piece" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
          <GroupChip on={group === "all"} onClick={() => setGroup("all")} label="All" count={count} />
          {shelves.map((shelf) => (
            <GroupChip
              key={shelf.key}
              on={group === shelf.key}
              onClick={() => setGroup(shelf.key)}
              label={shelf.title}
              count={shelf.pieces.length}
            />
          ))}
        </nav>
      </div>

      <AdminCatalog />

      {showing === 0 ? (
        <p className="border-2 border-line bg-surface p-4 text-muted">
          Nothing matches “{query}”. Try a brand, a fabric or a kind of piece.
        </p>
      ) : null}

      {shown.map((shelf) => (
        <section key={shelf.key} className="mb-10" aria-labelledby={`shelf-${shelf.key}`}>
          <h2 id={`shelf-${shelf.key}`} className="mb-3 flex items-baseline gap-3 font-display text-2xl tracking-tight uppercase">
            {shelf.title}
            <span className="font-sans text-sm tracking-normal text-subtle normal-case">{shelf.pieces.length}</span>
          </h2>
          <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
            {shelf.pieces.map((piece) => (
              <li key={piece.id}>
                <PieceTile piece={piece} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </StudioShell>
  );
}

function GroupChip({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={`chip shrink-0 gap-1.5 ${on ? "chip-on" : ""}`}>
      {label}
      <span className="font-sans text-[0.7rem] opacity-70">{count}</span>
    </button>
  );
}

function PieceTile({ piece }: { piece: PieceCard }) {
  const [broken, setBroken] = useState(false);
  const photo = useRef<HTMLImageElement>(null);
  // A photo that failed before the page came alive never fired onError, so look once.
  useEffect(() => {
    const img = photo.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, []);
  const fallback = useMemo(() => garmentFlatSvg(piece.shape, piece.colors[0]?.hex ?? "#f4f4f4"), [piece.shape, piece.colors]);
  const src = piece.imageUrl && !broken ? piece.imageUrl : fallback;
  const extra = piece.colors.length - SWATCHES;

  return (
    // A plain link so the id reads ?piece=71, not the quoted form a typed search writes.
    <a
      href={`/studio?piece=${encodeURIComponent(piece.id)}`}
      className="studio-card group flex h-full flex-col border-2 border-ink bg-surface focus-visible:outline-3 focus-visible:outline-accent"
    >
      <div className="relative aspect-square overflow-hidden border-b-2 border-ink bg-paper">
        <img
          ref={photo}
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(true)}
          className={`h-full w-full transition-transform duration-300 group-hover:scale-[1.04] ${src === fallback ? "object-cover" : "object-contain p-2"}`}
        />
        {piece.house ? (
          <span className="absolute top-2 left-2 border-2 border-ink bg-accent px-1.5 py-0.5 font-display text-[0.62rem] tracking-widest text-accent-fg uppercase">
            House
          </span>
        ) : null}
        <span className="absolute right-2 bottom-2 border-2 border-ink bg-night px-1.5 py-0.5 font-display text-xs text-fg">
          from {formatMoney(piece.fromCents)}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-2.5 sm:p-3">
        <div>
          <h3 className="line-clamp-2 text-sm leading-snug font-semibold text-fg">{piece.name}</h3>
          {piece.maker ? <p className="truncate text-xs text-subtle">{piece.maker}</p> : null}
        </div>
        <ul className="flex flex-wrap gap-1" aria-label="Spots you can print">
          {piece.spots.map((spot) => (
            <li key={spot.placement} className="border border-line px-1.5 py-0.5 text-[0.68rem] leading-tight text-muted">
              {spot.title}
              {spot.extraCents > 0 ? <span className="text-accent"> +{formatMoney(spot.extraCents)}</span> : null}
            </li>
          ))}
        </ul>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <ul className="flex -space-x-1" aria-label={`${piece.colors.length} colours`}>
            {piece.colors.slice(0, SWATCHES).map((color) => (
              <li
                key={`${color.name}-${color.hex}`}
                title={color.name}
                className="h-4 w-4 rounded-full border border-night ring-1 ring-line"
                style={{ background: color.hex }}
              />
            ))}
            {extra > 0 ? <li className="pl-2 text-[0.68rem] text-subtle">+{extra}</li> : null}
          </ul>
          <span className="shrink-0 text-[0.68rem] text-subtle">{piece.sizes}</span>
        </div>
      </div>
    </a>
  );
}

type Report = Awaited<ReturnType<typeof catalogReport>>;

/** Only the store owner sees this: the count against Printful's, and why each left-out piece is out. */
function AdminCatalog() {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    void studioAccess()
      .then((access) => (access.admin ? catalogReport().then(setReport) : null))
      .catch(() => setReport(null));
  }, []);

  if (!report) return null;

  async function refresh() {
    setBusy(true);
    setNote("Reading Printful's catalog. This takes a few minutes…");
    try {
      const result = await refreshCatalog();
      setNote(
        result.error
          ? `Stopped early: ${result.error}`
          : result.skipped === "no-key"
            ? "No Printful key on this site, so the catalog can't be read."
            : result.skipped === "running"
              ? "A refresh is already running. Check back in a few minutes."
              : `Read ${result.listed} products and the details of ${result.detailed}. Reload to see them.`,
      );
      setReport(await catalogReport());
    } catch (reason) {
      setNote(reason instanceof Error ? reason.message : "Refresh failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="mb-8 border-2 border-accent bg-surface p-3 text-sm">
      <summary className="cursor-pointer font-display tracking-wide uppercase">
        Owner: catalog check · {report.shown} shown of Printful's {report.printfulTotal || "?"}
      </summary>
      <div className="mt-3 space-y-3 text-muted">
        <p>
          {report.shown} pieces shown. {report.waiting} waiting for their prices and sizes (each run reads up to 150).{" "}
          {report.leftOut.reduce((sum, item) => sum + item.count, 0)} left out.
          {report.lastRunAt ? ` Last read ${new Date(report.lastRunAt).toLocaleString()}.` : " Never read yet."}
        </p>
        {report.leftOut.length > 0 ? (
          <ul className="space-y-1">
            {report.leftOut.map((item) => (
              <li key={item.reason}>
                <details>
                  <summary className="cursor-pointer">
                    <span className="text-fg">{item.count}</span> {item.reason}
                  </summary>
                  <p className="mt-1 pl-4 text-xs text-subtle">{item.names.join(" · ")}</p>
                </details>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="chip chip-on" disabled={busy} onClick={() => void refresh()}>
            {busy ? "Reading…" : "Refresh now"}
          </button>
          {note ? <span role="status">{note}</span> : null}
        </div>
      </div>
    </details>
  );
}
