import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadMore } from "@/components/rack/load-more";
import { MakerLine } from "@/components/rack/maker-line";
import { RackCard } from "@/components/rack/rack-card";
import { StudioShell } from "@/components/studio/shell";
import { SignInCall } from "@/components/ai/sign-in-call";
import { useAiPrompt } from "@/components/ai/use-paid-ai";
import { filterByTerms, searchTerms } from "@/lib/ai/local";
import { vibeTerms } from "@/lib/ai/api";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createSingleFlight } from "@/lib/ui/single-flight";
import { rackList } from "@/lib/social/api";
import { appendNew } from "@/lib/social/paging";
import type { MakerRef, RackPiece, RackSort } from "@/lib/social/types";
import { pageTitle } from "@/lib/brand/platform";

const SORTS: { id: RackSort; label: string; hint: string }[] = [
  { id: "fresh", label: "Fresh", hint: "Newest first." },
  // The search value stays "crowned" so old links still pick it.
  { id: "crowned", label: "Most cosigned", hint: "Most cosigns first." },
  { id: "following", label: "Following", hint: "Only makers you follow." },
];

function sortOf(value: unknown): RackSort {
  return value === "crowned" || value === "following" ? value : "fresh";
}

export const Route = createFileRoute("/rack/")({
  head: () => ({
    meta: [
      { title: pageTitle("The rack") },
      {
        name: "description",
        content:
          "Pieces people designed in the studio and put up for sale. Each one is printed when you order it.",
      },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { sort?: RackSort } =>
    search.sort === "crowned" || search.sort === "following" ? { sort: search.sort } : {},
  component: RackPage,
});

function RackPage() {
  const navigate = useNavigate();
  const sort = sortOf(Route.useSearch().sort);
  const { user, isPending } = useCurrentUserState();
  const ai = useAiPrompt();
  const [pieces, setPieces] = useState<RackPiece[] | null>(null);
  // Where the next page starts, while there is one.
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [terms, setTerms] = useState<string[]>([]);
  const [source, setSource] = useState<"local" | "ai" | "">("");
  const flight = useRef(createSingleFlight());
  const searchBox = useRef<HTMLInputElement>(null);
  // Bumped on every fresh load, so a page that lands after the sort changed is dropped.
  const loadRun = useRef(0);
  const viewerId = user?.id ?? "";

  useEffect(() => {
    if (isPending) return;
    let live = true;
    const run = ++loadRun.current;
    setPieces(null);
    setNext(null);
    setLoadingMore(false);
    setMoreError("");
    setError("");
    void rackList({ data: { sort } })
      .then((page) => {
        if (!live || run !== loadRun.current) return;
        setPieces(page.pieces);
        setNext(page.more ? page.next : null);
      })
      .catch((reason: unknown) => {
        if (live) setError(reason instanceof Error ? reason.message : "The rack did not load.");
      });
    return () => {
      live = false;
    };
  }, [sort, viewerId, isPending]);

  // A search never ends on an empty grid: the AI's words, then the words typed, then the whole rack.
  const { shown, matched } = useMemo(() => {
    const rack = pieces ?? [];
    const match = (words: string[]) =>
      filterByTerms(
        rack,
        words,
        (piece) =>
          `${piece.title} ${piece.productName} ${piece.colorName} ${piece.maker.name} ${piece.maker.handle} ${piece.tags.join(" ")}`,
      );
    if (!query.trim() || rack.length === 0) return { shown: rack, matched: null };
    const byAi = source === "ai" && terms.length > 0 ? match(terms) : [];
    if (byAi.length > 0) return { shown: byAi, matched: "ai" as const };
    // Nothing searchable typed yet ("h", "XL"): leave the rack as it is, with no line.
    const words = searchTerms(query);
    if (words.length === 0) return { shown: rack, matched: null };
    const byWords = match(words);
    if (byWords.length > 0) return { shown: byWords, matched: "words" as const };
    return { shown: rack, matched: "all" as const };
  }, [pieces, query, terms, source]);

  const signedOutFollowing = sort === "following" && !isPending && !user;

  const loadMore = async () => {
    if (!next || loadingMore) return;
    const run = loadRun.current;
    setLoadingMore(true);
    setMoreError("");
    try {
      const page = await rackList({ data: { sort, after: next } });
      if (run !== loadRun.current) return;
      setPieces((current) => appendNew(current ?? [], page.pieces));
      setNext(page.more ? page.next : null);
    } catch {
      if (run === loadRun.current) setMoreError("More pieces did not load. Try again.");
    } finally {
      if (run === loadRun.current) setLoadingMore(false);
    }
  };

  // Everyone with a piece showing, most cosigned first, so the rack reads as people and not only products.
  const makers = useMemo(() => {
    const seen = new Map<string, { maker: MakerRef; pieces: number; crowns: number }>();
    for (const piece of pieces ?? []) {
      if (!piece.maker.handle) continue;
      const entry = seen.get(piece.maker.handle) ?? { maker: piece.maker, pieces: 0, crowns: 0 };
      entry.pieces += 1;
      entry.crowns += piece.crowns;
      seen.set(piece.maker.handle, entry);
    }
    return [...seen.values()].sort(
      (left, right) => right.crowns - left.crowns || right.pieces - left.pieces,
    );
  }, [pieces]);

  return (
    <StudioShell current="/rack">
      <p className="tag">Customs</p>
      <h1 className="mt-3 font-display text-4xl leading-none">The rack</h1>
      <p className="mt-2 mb-4 max-w-xl text-muted">
        Pieces made in the studio and published by their makers. Each one prints after checkout.
        Cosign the ones you rate.
      </p>
      <form
        className="mb-4 flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void flight.current(async () => {
            if (ai.blocked) {
              setTerms(searchTerms(query));
              setSource("local");
              return;
            }
            try {
              const result = await vibeTerms({ data: { query } });
              setTerms(result.terms);
              setSource(result.source);
            } catch (reason) {
              if (ai.refused(reason)) return;
              setTerms(searchTerms(query));
              setSource("local");
            }
          });
        }}
      >
        <Input
          ref={searchBox}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setTerms([]);
            setSource("");
          }}
          placeholder="Pink hoodie, or a rainy night"
          aria-label="Search the rack"
          className="min-w-0 flex-1 basis-48"
        />
        <Button type="submit" variant="ghost">
          Find
        </Button>
        <Button
          type="button"
          variant="ghost"
          disabled={!pieces || pieces.length === 0}
          onClick={() => {
            if (!pieces || pieces.length === 0) return;
            const pick = pieces[Math.floor(Math.random() * pieces.length)];
            if (pick) void navigate({ to: "/rack/$slug", params: { slug: pick.slug } });
          }}
        >
          Surprise me
        </Button>
      </form>
      {ai.showSignIn ? (
        <div className="mb-4">
          <SignInCall>Sign in and AI reads the search. The words you typed still match.</SignInCall>
        </div>
      ) : null}
      <div role="group" aria-label="Sort the rack" className="mb-2 flex flex-wrap gap-2">
        {SORTS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={sort === item.id}
            className={`chip ${sort === item.id ? "chip-on" : ""}`}
            onClick={() =>
              void navigate({
                to: "/rack",
                search: item.id === "fresh" ? {} : { sort: item.id },
                replace: true,
              })
            }
          >
            {item.label}
          </button>
        ))}
      </div>
      <p className="mb-5 text-sm text-muted">{SORTS.find((item) => item.id === sort)?.hint}</p>
      {makers.length > 1 || (user && !isPending) ? (
        <nav aria-label="Makers on the rack" className="mb-5 border-y-2 border-line py-2">
          <ul className="flex items-stretch gap-2 overflow-x-auto pb-1">
            <li className="flex shrink-0 items-center pr-1 font-display text-xs tracking-wide text-muted uppercase">
              Who made these
            </li>
            {user && !isPending ? (
              <li className="shrink-0">
                <Link to="/me" className="chip h-full whitespace-nowrap">
                  Your maker page
                </Link>
              </li>
            ) : null}
            {makers.map((entry) => (
              <li
                key={entry.maker.handle}
                className="max-w-56 shrink-0 border-2 border-line bg-surface px-2"
              >
                <MakerLine maker={entry.maker} />
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
      {matched === "all" || (source && matched) ? (
        <p className="mb-4 flex flex-wrap items-center gap-2 text-sm text-muted">
          {matched === "ai"
            ? "Matched by AI."
            : matched === "words"
              ? "Matched with the words you typed."
              : `Nothing matched “${query.trim()}”, so here is the whole rack.`}
          <button
            type="button"
            className="chip"
            onClick={() => {
              setQuery("");
              setTerms([]);
              setSource("");
              searchBox.current?.focus();
            }}
          >
            Clear
          </button>
        </p>
      ) : null}
      {next && query.trim() ? (
        <p className="mb-4 text-sm text-muted">
          Find looks through the pieces loaded so far. Load more to search further.
        </p>
      ) : null}
      {error ? <p className="border-2 border-accent p-4">{error}</p> : null}
      {signedOutFollowing ? (
        <div className="empty-state">
          <p>Sign in to follow makers. Their new pieces line up here.</p>
          <Button asChild className="mt-4">
            <Link to="/login">Sign in</Link>
          </Button>
        </div>
      ) : null}
      {!signedOutFollowing && pieces && pieces.length === 0 ? (
        sort === "following" ? (
          <div className="empty-state">
            <p>You follow nobody yet. Tap a maker's name on any piece, then Follow.</p>
            <Button asChild variant="ghost" className="mt-4">
              <Link to="/rack">See what is fresh</Link>
            </Button>
          </div>
        ) : (
          <p className="empty-state">The rack is empty. Publish a piece from the studio.</p>
        )
      ) : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((piece) => (
          <RackCard
            key={piece.id}
            piece={piece}
            onCrown={(next) =>
              setPieces(
                (current) =>
                  current?.map((item) =>
                    item.id === piece.id
                      ? { ...item, crowns: next.crowns, crownedByMe: next.crowned }
                      : item,
                  ) ?? current,
              )
            }
          />
        ))}
      </div>
      {next && pieces ? (
        <LoadMore
          shown={pieces.length}
          loading={loadingMore}
          error={moreError}
          onMore={() => void loadMore()}
        />
      ) : null}
    </StudioShell>
  );
}
