import { useEffect, useMemo, useRef, useState } from "react";
import { garmentFlatSvg } from "@/lib/gfx/garments";
import { formatMoney } from "@/lib/pod/money";
import type { PieceCard, PieceShelf } from "@/lib/pod/piece-cards";
import type { CatalogCard } from "@/lib/studio/blanks";
import { filterShelves, pickerRows, shelfCount } from "@/lib/studio/piece-filter";

/** About one screen of cards, in the side column or across a phone. */
const FIRST = 8;
const MORE = 16;

type Tile = {
  id: string;
  name: string;
  /** The small line above the name: the maker, or the kind of blank. */
  over: string;
  imageUrl?: string;
  shape?: string;
  colorHex?: string;
  fromCents?: number;
  house?: boolean;
};

function pieceTile(piece: PieceCard): Tile {
  return {
    id: piece.id,
    name: piece.name,
    over: piece.maker,
    imageUrl: piece.imageUrl,
    shape: piece.shape,
    colorHex: piece.colors[0]?.hex,
    fromCents: piece.fromCents,
    house: piece.house,
  };
}

function houseTile(item: CatalogCard): Tile {
  return { id: item.id, name: item.name, over: item.type, imageUrl: item.imageUrl };
}

/**
 * Every blank the shop prints on, house pieces first, on the same shelves as All pieces.
 * A search and the shelf chips narrow it; cards render a screen at a time as the list
 * scrolls. Until every piece is read (or if it can't be), it offers the house shelf.
 */
export function BlankPicker({
  shelves,
  house,
  currentId,
  onPick,
}: {
  shelves: PieceShelf[];
  /** The house shelf, which also carries the piece on screen when it is on no shelf. */
  house: CatalogCard[];
  currentId: string | undefined;
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("all");
  const [limit, setLimit] = useState(FIRST);
  const list = useRef<HTMLUListElement>(null);
  const more = useRef<HTMLLIElement>(null);

  const total = shelfCount(shelves);
  const shown = useMemo(() => filterShelves(shelves, { query, group }), [shelves, query, group]);
  const matches = shelfCount(shown);
  const rows = useMemo(() => pickerRows(shown, limit), [shown, limit]);
  const left = matches - Math.min(limit, matches);
  const browsing = query.trim() === "" && group === "all";

  // The piece on screen, pinned on top while it is not drawn yet, so a piece opened from
  // All pieces is never lost down the list. One picked from the list is already drawn.
  const pinned = useMemo<Tile | null>(() => {
    if (!currentId || !browsing || total === 0) return null;
    if (rows.some((row) => row.kind === "piece" && row.piece.id === currentId)) return null;
    const piece = shelves.flatMap((shelf) => shelf.pieces).find((item) => item.id === currentId);
    if (piece) return pieceTile(piece);
    const item = house.find((entry) => entry.id === currentId);
    return item ? houseTile(item) : null;
  }, [browsing, currentId, house, rows, shelves, total]);

  // A new search or shelf starts back at the top.
  useEffect(() => {
    setLimit(FIRST);
    list.current?.scrollTo?.({ top: 0, left: 0 });
  }, [query, group]);

  // Near the end of what's drawn, draw the next lot.
  useEffect(() => {
    const target = more.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setLimit((now) => now + MORE);
      },
      { root: list.current, rootMargin: "240px" },
    );
    watch.observe(target);
    return () => watch.disconnect();
  }, [left, rows.length]);

  const listClass =
    "flex w-full min-w-0 snap-x gap-2 overflow-x-auto pb-1 [scrollbar-width:thin] lg:max-h-[min(34rem,62vh)] lg:snap-none lg:flex-col lg:gap-1.5 lg:overflow-x-hidden lg:overflow-y-auto lg:pr-1 lg:pb-0";

  if (total === 0) {
    return (
      <ul aria-label="Blanks" className={listClass}>
        {house.map((item) => (
          <li key={item.id} className="shrink-0 snap-start">
            <PickerCard tile={houseTile(item)} on={item.id === currentId} onPick={onPick} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="min-w-0">
      <label className="sr-only" htmlFor="blank-search">
        Find a blank
      </label>
      <div className="relative">
        <input
          id="blank-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Hoodie, crop, Gildan…"
          autoComplete="off"
          className="h-11 w-full border-2 border-ink bg-bg pr-11 pl-3 font-sans text-base text-fg lg:text-sm placeholder:text-subtle focus:border-accent focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear the search"
            onClick={() => setQuery("")}
            className="absolute top-0 right-0 grid size-11 place-items-center sm:top-0.5 sm:right-0.5 sm:size-10 font-display text-lg text-muted hover:text-fg"
          >
            ×
          </button>
        ) : null}
      </div>
      <div
        role="group"
        aria-label="Kinds of blank"
        className="-mx-4 mt-2 mb-3 flex gap-1.5 overflow-x-auto px-4 pb-1 [mask-image:linear-gradient(to_right,black_calc(100%-2.5rem),transparent)] [scrollbar-width:none] lg:[scrollbar-width:thin]"
      >
        <ShelfChip on={group === "all"} onClick={() => setGroup("all")} label="All" count={total} />
        {shelves.map((shelf) => (
          <ShelfChip
            key={shelf.key}
            on={group === shelf.key}
            onClick={() => setGroup(shelf.key)}
            label={shelf.title}
            count={shelf.pieces.length}
          />
        ))}
      </div>
      <p aria-live="polite" className="sr-only">
        {matches === 1 ? "1 piece" : `${matches} pieces`}
      </p>

      {matches === 0 ? (
        <div className="border-2 border-line bg-bg p-3 text-sm text-muted">
          <p>Nothing here matches “{query.trim()}”.</p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setGroup("all");
            }}
            className="chip mt-2"
          >
            Show every piece
          </button>
        </div>
      ) : null}

      {matches > 0 ? (
        <ul ref={list} aria-label="Blanks" className={listClass}>
          {pinned ? (
            <>
              <Spine title="On it now" />
              <li className="shrink-0 snap-start">
                <PickerCard tile={pinned} on onPick={onPick} />
              </li>
            </>
          ) : null}
          {rows.map((row) =>
            row.kind === "shelf" ? (
              <Spine
                key={`shelf-${row.shelf.key}`}
                title={row.shelf.title}
                count={row.shelf.pieces.length}
              />
            ) : (
              <li key={row.piece.id} className="shrink-0 snap-start">
                <PickerCard
                  tile={pieceTile(row.piece)}
                  on={row.piece.id === currentId}
                  onPick={onPick}
                />
              </li>
            ),
          )}
          {left > 0 ? (
            <li ref={more} className="flex shrink-0">
              <button
                type="button"
                onClick={() => setLimit((now) => now + MORE)}
                className="flex w-24 flex-col items-center justify-center gap-1 border-2 border-dashed border-line px-2 text-center font-display text-xs tracking-wide text-muted uppercase hover:border-ink hover:text-fg lg:min-h-11 lg:w-full lg:flex-row"
              >
                More pieces{" "}
                <span className="font-sans text-[0.7rem] tracking-normal text-subtle normal-case">
                  {left} left
                </span>
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

function ShelfChip({
  on,
  onClick,
  label,
  count,
}: {
  on: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`chip shrink-0 gap-1.5 px-3 ${on ? "chip-on" : ""}`}
    >
      {label} <span className="font-sans text-[0.7rem] opacity-70">{count}</span>
    </button>
  );
}

/**
 * A shelf's name. Across a phone it stands on end between the cards, like a divider in
 * a crate of records; in the side column it is a heading that sticks while its shelf scrolls.
 */
function Spine({ title, count }: { title: string; count?: number }) {
  return (
    <li className="flex w-8 shrink-0 snap-start lg:sticky lg:top-0 lg:z-10 lg:w-full lg:bg-surface">
      <h3 className="flex flex-1 rotate-180 items-center justify-between gap-2 border-l-2 border-accent py-2 pl-1 font-display text-[0.7rem] tracking-[0.16em] whitespace-nowrap uppercase [writing-mode:vertical-rl] lg:rotate-0 lg:border-b-2 lg:border-l-0 lg:border-line lg:py-1.5 lg:pl-0 lg:[writing-mode:horizontal-tb]">
        {title}
        {count != null ? (
          <span className="font-sans text-[0.68rem] tracking-normal text-subtle">{count}</span>
        ) : null}
      </h3>
    </li>
  );
}

function PickerCard({
  tile,
  on,
  onPick,
}: {
  tile: Tile;
  on: boolean;
  onPick: (id: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  const drawn = useMemo(
    () => (tile.shape ? garmentFlatSvg(tile.shape, tile.colorHex) : ""),
    [tile.shape, tile.colorHex],
  );
  const src = tile.imageUrl && !broken ? tile.imageUrl : drawn;
  return (
    <button
      type="button"
      data-piece-id={tile.id}
      aria-pressed={on}
      onClick={() => onPick(tile.id)}
      className={`studio-card flex h-full w-32 flex-col border-2 bg-surface p-1.5 text-left focus-visible:outline-3 focus-visible:outline-accent lg:w-full lg:flex-row lg:items-center lg:gap-2.5 ${on ? "border-accent" : "border-line"}`}
    >
      <span className="relative mb-1 block aspect-square w-full shrink-0 overflow-hidden bg-paper lg:mb-0 lg:size-14">
        {src ? (
          <img
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            onError={() => setBroken(true)}
            className="h-full w-full object-cover"
          />
        ) : null}
        {tile.house ? (
          <span className="absolute top-1 left-1 border border-ink bg-accent px-1 font-display text-[0.55rem] leading-4 tracking-widest text-accent-fg uppercase">
            House
          </span>
        ) : null}
      </span>
      <span className="min-w-0 flex-1">
        {tile.over ? (
          <span className="block truncate font-display text-[0.62rem] tracking-wide text-subtle uppercase">
            {tile.over}
          </span>
        ) : null}
        <span className="line-clamp-2 block text-sm leading-tight text-fg">{tile.name}</span>
        {tile.fromCents != null ? (
          <span className="mt-0.5 block text-[0.7rem] text-muted">
            from {formatMoney(tile.fromCents)}
          </span>
        ) : null}
      </span>
      {on ? (
        <span className="mt-1 self-start border border-accent px-1 font-display text-[0.55rem] leading-4 tracking-widest text-accent uppercase lg:mt-0 lg:self-center">
          On it
        </span>
      ) : null}
    </button>
  );
}
