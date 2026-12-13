import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ClaudeMeter } from "@/components/ai/claude-meter";
import { useClaudeDayState } from "@/components/ai/use-claude-day";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useAiPrompt } from "@/components/ai/use-paid-ai";
import { LookDeck, type DeckCard } from "@/components/studio/look-deck";
import { useStudioKit } from "@/components/studio/use-studio-kit";
import { Button } from "@/components/ui/button";
import { fitPng, loadPixels } from "@/lib/gfx/canvas";
import { logoFacts } from "@/lib/gfx/logo-facts";
import { compressDataUrl, readFileAsDataUrl } from "@/lib/images";
import type { PieceShelf } from "@/lib/pod/piece-cards";
import {
  houseIdeas,
  logoCards,
  MAX_CARDS,
  type IdeaPiece,
  type StudioStart,
} from "@/lib/studio/ideas";
import { ideaCards } from "@/lib/studio/ideas-api";
import { studioErrorText } from "@/lib/studio/notes";
import { loadAllPieces } from "@/lib/studio/pieces-cache";

type Deck = { mode: "ideas"; words: string; seed: number } | { mode: "logo"; src: string };

/**
 * The last deck, so "Other looks" from the studio comes back to the same cards instead of
 * asking again. Kept for this visit only.
 */
type DeckMemo = { deck: Deck; cards: DeckCard[]; note: string; lock: string };
let lastDeck: DeckMemo | null = null;
const DECK_KEY = "studio:last-deck";

/** Kept in the tab too, so the deck survives the full reload of signing in. A logo is stored once. */
function keepDeck(memo: DeckMemo | null) {
  lastDeck = memo;
  try {
    if (!memo) window.sessionStorage.removeItem(DECK_KEY);
    else
      window.sessionStorage.setItem(
        DECK_KEY,
        JSON.stringify({
          ...memo,
          cards: memo.cards.map((card) => (card.kind === "logo" ? { ...card, src: "" } : card)),
        }),
      );
  } catch {
    // Too big or blocked: the deck is still kept for this page.
  }
}

function keptDeck(): DeckMemo | null {
  try {
    const raw = window.sessionStorage.getItem(DECK_KEY);
    if (!raw) return null;
    const memo = JSON.parse(raw) as DeckMemo;
    if (!memo?.deck || !Array.isArray(memo.cards)) return null;
    const src = memo.deck.mode === "logo" ? memo.deck.src : "";
    return {
      ...memo,
      cards: memo.cards.map((card) => (card.kind === "logo" ? { ...card, src } : card)),
    };
  } catch {
    return null;
  }
}

/** The most looks "Show me more" asks for before it says that's plenty. */
const MAX_SEED = 20;

/** Talk-to-type, where the browser has it. */
type Listener = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function speechListener(): Listener | null {
  if (typeof window === "undefined") return null;
  const host = window as unknown as {
    SpeechRecognition?: new () => Listener;
    webkitSpeechRecognition?: new () => Listener;
  };
  const Make = host.SpeechRecognition ?? host.webkitSpeechRecognition;
  return Make ? new Make() : null;
}

/**
 * The phone-first way into the studio. Three ways in: a logo they already have, an idea in
 * their own words (typed or said), or nothing at all. Each ends on a deck of finished looks
 * on real pieces; one tap on a card opens the studio with it on.
 */
export function StartScreen({
  onPick,
  onSkip,
}: {
  onPick: (start: StudioStart) => void;
  onSkip: () => void;
}) {
  const ai = useAiPrompt();
  // Read when the house looks are made, so a kit that lands mid-request is used.
  const studioKit = useStudioKit();
  const kit = useRef(studioKit);
  kit.current = studioKit;
  const [shelves, setShelves] = useState<PieceShelf[]>([]);
  const pieces = useRef<Promise<IdeaPiece[]> | null>(null);
  const [lock, setLock] = useState(lastDeck?.lock ?? "");
  const [writing, setWriting] = useState(false);
  const [words, setWords] = useState(lastDeck?.deck.mode === "ideas" ? lastDeck.deck.words : "");
  const [deck, setDeck] = useState<Deck | null>(lastDeck?.deck ?? null);
  const [cards, setCards] = useState<DeckCard[]>(lastDeck?.cards ?? []);
  const [loading, setLoading] = useState(false);
  const [note, setNote] = useState(lastDeck?.note ?? "");
  const { user } = useCurrentUserState();
  const { day: claudeDay, showDay: setClaudeDay } = useClaudeDayState(user?.id ?? null);
  const [canTalk, setCanTalk] = useState(false);
  const [talking, setTalking] = useState(false);
  const listener = useRef<Listener | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const wordsRef = useRef<HTMLTextAreaElement>(null);
  const ask = useRef(0);

  // Every piece the shop prints, once. The looks wait on it.
  useEffect(() => {
    const load = loadAllPieces()
      .then((result) => {
        setShelves(result.shelves);
        return result.shelves.flatMap((shelf) => shelf.pieces);
      })
      .catch(() => [] as IdeaPiece[]);
    pieces.current = load;
    setCanTalk(speechListener() !== null);
    // Back from a full page load (signing in): the deck kept in the tab. Read after the
    // first paint, so it matches the server's.
    if (!lastDeck) {
      const kept = keptDeck();
      if (kept) {
        lastDeck = kept;
        setLock(kept.lock);
        setDeck(kept.deck);
        setCards(kept.cards);
        setNote(kept.note);
        if (kept.deck.mode === "ideas") setWords(kept.deck.words);
      }
    }
    return () => listener.current?.stop();
  }, []);

  async function showIdeas(next: Deck & { mode: "ideas" }) {
    const id = (ask.current += 1);
    setDeck(next);
    setCards([]);
    setNote("");
    setLoading(true);
    const list = (await pieces.current) ?? [];
    const fallback = (why: string) => {
      if (id !== ask.current) return;
      setCards(
        houseIdeas(list, next.words, next.seed, lock, kit.current).map((card) => ({ kind: "idea", card })),
      );
      setNote(why);
    };
    try {
      if (ai.signedOut) {
        fallback("These are the house looks. Sign in and Claude draws up looks just for you.");
        return;
      }
      const result = await ideaCards({
        data: { idea: next.words, pieceId: lock, seed: next.seed },
      });
      if (id !== ask.current) return;
      if (result.claudeDay) setClaudeDay(result.claudeDay);
      if (!result.ok) {
        fallback(
          result.kind === "limit"
            ? "That's today's AI ideas used up, so these are the house looks. More tomorrow."
            : result.kind === "unavailable"
              ? "These are the house looks while the AI is switched off."
              : "Claude came back empty that time, so these are the house looks. Try again for fresh ones.",
        );
        return;
      }
      setCards(result.cards.map((card) => ({ kind: "idea", card })));
      setNote(result.claudeDay || result.textLeft > 3 ? "" : `${result.textLeft} more AI asks left today.`);
    } catch (error) {
      if (ai.refused(error))
        fallback("These are the house looks. Sign in and Claude draws up looks just for you.");
      else fallback(`These are the house looks (${studioErrorText(error)}).`);
    } finally {
      if (id === ask.current) setLoading(false);
    }
  }

  async function onLogo(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setNote("That is not a picture. Use a PNG, JPEG or WebP.");
      return;
    }
    const id = (ask.current += 1);
    setNote("");
    setLoading(true);
    setDeck({ mode: "logo", src: "" });
    setCards([]);
    try {
      const raw = await readFileAsDataUrl(file);
      // The same keeping as the studio's own upload: a see-through backdrop stays see-through.
      const keepsAlpha = /^image\/(png|webp|gif)$/.test(file.type);
      const src = keepsAlpha
        ? fitPng(await loadPixels(raw, 2400))
        : await compressDataUrl(raw, 2400, 0.9);
      const facts = logoFacts(await loadPixels(src, 160));
      const list = (await pieces.current) ?? [];
      if (id !== ask.current) return;
      setDeck({ mode: "logo", src });
      setCards(
        logoCards(list, facts.inks, facts.clear, lock).map((card) => ({ kind: "logo", card, src })),
      );
      if (!facts.clear)
        setNote(
          "Your logo has a solid backdrop, so it's on light colours. Clean it up in the studio to put it on anything.",
        );
    } catch (error) {
      if (id !== ask.current) return;
      setDeck(null);
      setNote(studioErrorText(error));
    } finally {
      if (id === ask.current) setLoading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function talk() {
    if (talking) {
      listener.current?.stop();
      return;
    }
    const next = speechListener();
    if (!next) return;
    listener.current = next;
    next.lang = "en-US";
    next.interimResults = false;
    next.onresult = (event) => {
      const said = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? "")
        .join(" ")
        .trim();
      if (said) setWords((current) => `${current} ${said}`.trim().slice(0, 300));
    };
    next.onend = () => setTalking(false);
    next.onerror = () => setTalking(false);
    setTalking(true);
    next.start();
  }

  function use(item: DeckCard) {
    if (deck) keepDeck({ deck, cards, note, lock });
    onPick(
      item.kind === "logo"
        ? { kind: "logo", card: item.card, src: item.src }
        : { kind: "idea", card: item.card },
    );
  }

  const lockName = shelves
    .flatMap((shelf) => shelf.pieces)
    .find((piece) => piece.id === lock)?.name;

  if (deck) {
    const heading =
      deck.mode === "logo"
        ? "Where's it going?"
        : deck.words
          ? `Looks for “${deck.words.length > 40 ? `${deck.words.slice(0, 38)}…` : deck.words}”`
          : "Looks to start from";
    return (
      <section aria-labelledby="deck-heading" className="mx-auto max-w-3xl">
        <button
          type="button"
          onClick={() => {
            ask.current += 1;
            keepDeck(null);
            setDeck(null);
            setCards([]);
            setLoading(false);
            setNote("");
          }}
          className="mb-3 text-sm font-bold text-muted underline-offset-4 hover:underline"
        >
          ← Start over
        </button>
        <h2
          id="deck-heading"
          className="font-display text-3xl leading-none tracking-tight uppercase sm:text-5xl"
        >
          {heading}
        </h2>
        <p className="mt-2 mb-4 text-sm text-muted">
          {loading
            ? deck.mode === "logo"
              ? "Reading your logo."
              : ai.signedOut
                ? "Laying out the house looks."
                : "Claude is sketching looks on real pieces."
            : `Swipe through ${cards.length}. Tap the one you like${deck.mode === "logo" ? "." : " and it opens in the studio ready to go."}`}
        </p>
        {note ? (
          <p
            role="status"
            className="mb-4 border-2 border-pipe bg-surface px-3 py-2 text-sm text-fg"
          >
            {note}
          </p>
        ) : null}
        <ClaudeMeter day={claudeDay} />
        <LookDeck
          cards={cards}
          loading={loading}
          onUse={use}
          {...(deck.mode === "ideas" && deck.seed < MAX_SEED
            ? {
                onMore: () => void showIdeas({ ...deck, seed: deck.seed + 1 }),
                moreLabel: `Show me ${MAX_CARDS} more`,
              }
            : {})}
        />
      </section>
    );
  }

  return (
    <section aria-labelledby="start-heading" className="mx-auto max-w-xl">
      <p className="tag mb-3">Design studio</p>
      <h1
        id="start-heading"
        className="font-display text-[2.6rem] leading-[0.9] tracking-tight uppercase sm:text-6xl"
      >
        Start with what you&rsquo;ve got.
      </h1>
      <p className="mt-3 text-muted">
        A logo, a few words, or nothing at all. You&rsquo;ll be looking at a finished piece in
        seconds.
      </p>

      {note ? (
        <p role="status" className="mt-4 border-2 border-pipe bg-surface px-3 py-2 text-sm text-fg">
          {note}
        </p>
      ) : null}
      <ClaudeMeter day={claudeDay} />

      <div className="mt-6 grid gap-3">
        <input
          ref={fileRef}
          id="start-logo"
          type="file"
          tabIndex={-1}
          aria-label="Your logo"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          onChange={(event) => void onLogo(event.target.files?.[0])}
        />
        <Choice
          mark="◎"
          title="I have a logo"
          line="Drop it on a piece and see it for real."
          tone="bg-accent text-accent-fg"
          onClick={() => fileRef.current?.click()}
        />

        {writing ? (
          <div className="border-2 border-ink bg-surface p-3 sticker-shadow">
            <label htmlFor="start-words" className="font-display text-lg uppercase">
              What&rsquo;s the idea?
            </label>
            <div className="mt-2 flex gap-2">
              <textarea
                ref={wordsRef}
                id="start-words"
                value={words}
                maxLength={300}
                rows={3}
                onChange={(event) => setWords(event.target.value)}
                placeholder="A crown made of city lights. Or just three words for the front."
                className="min-h-24 w-full resize-none border-2 border-ink bg-cream px-3 py-2 text-base text-fg placeholder:text-subtle"
              />
              {canTalk ? (
                <button
                  type="button"
                  onClick={talk}
                  aria-pressed={talking}
                  aria-label={talking ? "Stop listening" : "Say it instead"}
                  className={`flex w-12 shrink-0 items-center justify-center border-2 border-ink text-xl ${talking ? "pending-pulse bg-pipe text-accent-fg" : "bg-cream text-fg"}`}
                >
                  <MicMark />
                </button>
              ) : null}
            </div>
            <Button
              className="mt-3 w-full"
              disabled={!words.trim()}
              onClick={() => {
                listener.current?.stop();
                void showIdeas({ mode: "ideas", words: words.trim(), seed: 0 });
              }}
            >
              Show me looks
            </Button>
          </div>
        ) : (
          <Choice
            mark="✎"
            title="I have an idea"
            line={
              canTalk
                ? "Type it or say it. Claude draws up the looks."
                : "Type it. Claude draws up the looks."
            }
            tone="bg-pipe text-accent-fg"
            onClick={() => {
              setWriting(true);
              window.setTimeout(() => wordsRef.current?.focus(), 30);
            }}
          />
        )}

        <Choice
          mark="✦"
          title="Surprise me"
          line="Six finished looks on real pieces. Pick one and go."
          tone="bg-lilac text-fg"
          onClick={() => void showIdeas({ mode: "ideas", words: "", seed: 0 })}
        />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t-2 border-line pt-4 text-sm">
        <label className="flex min-w-0 items-center gap-2 text-muted">
          <span className="shrink-0">On</span>
          <select
            value={lock}
            onChange={(event) => setLock(event.target.value)}
            aria-label="Which piece the looks go on"
            className="h-11 min-w-0 max-w-56 border-2 border-ink bg-cream px-2 text-fg sm:h-10"
          >
            <option value="">any piece</option>
            {shelves.map((shelf) => (
              <optgroup key={shelf.key} label={shelf.title}>
                {shelf.pieces.map((piece) => (
                  <option key={piece.id} value={piece.id}>
                    {piece.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={onSkip}
          className="font-bold text-fg underline underline-offset-4 max-sm:min-h-11"
        >
          Open the full studio →
        </button>
      </div>
      {lockName ? (
        <p className="mt-2 text-xs text-subtle">Every look goes on the {lockName}.</p>
      ) : null}
      <p className="mt-4 text-xs text-subtle">
        Want to browse first?{" "}
        <Link to="/pieces" className="underline underline-offset-4">
          See every piece
        </Link>
        .
      </p>
    </section>
  );
}

function Choice({
  mark,
  title,
  line,
  tone,
  onClick,
}: {
  mark: string;
  title: string;
  line: string;
  tone: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="studio-card flex w-full items-center gap-4 border-2 border-ink bg-surface p-3 active:scale-[0.99]"
    >
      <span
        aria-hidden="true"
        className={`flex size-14 shrink-0 items-center justify-center border-2 border-ink text-2xl ${tone}`}
      >
        {mark}
      </span>
      <span className="min-w-0 text-left">
        <span className="block font-display text-xl leading-none uppercase">{title}</span>
        <span className="mt-1 block text-sm text-muted">{line}</span>
      </span>
      <span aria-hidden="true" className="ml-auto text-xl text-subtle">
        →
      </span>
    </button>
  );
}

function MicMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="22"
      height="22"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
    >
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}
