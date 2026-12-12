import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useAiPrompt } from "@/components/ai/use-paid-ai";
import { Button } from "@/components/ui/button";
import { IssueList, ListingFields, LookOverButton, PublishAnyway } from "@/components/studio/design-check";
import { verdictLine } from "@/lib/studio/design-check";
import { StitchFee } from "@/components/studio/stitch-fee";
import type { Studio } from "@/components/studio/use-studio";
import type { StudioStart } from "@/lib/studio/ideas";
import { savePendingLook } from "@/lib/studio/pending-look";

/**
 * The short way to finish on a phone: the look's name, the one AI picture it may still
 * need, what will print badly with its fixes, Claude's look and the listing, and
 * Publish, all above the piece. The full studio stays below for anything else.
 */
export function LandedBar({
  studio,
  start,
  onBack,
}: {
  studio: Studio;
  start: StudioStart;
  onBack: () => void;
}) {
  const ai = useAiPrompt();
  const { title, setTitle, onPublish } = studio.keep;
  const { busy, note } = studio.status;
  const { issues, level: verdict } = studio.lookOver;
  const art = start.kind === "idea" ? start.card.art : null;
  const [drawing, setDrawing] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [artNote, setArtNote] = useState("");

  async function draw() {
    if (!art || drawing) return;
    setDrawing(true);
    setArtNote("");
    const failed = await studio.chat.drawArt(art);
    setDrawing(false);
    if (failed) setArtNote(failed);
    else setDrawn(true);
  }

  return (
    <section
      aria-label="Your look"
      className="border-2 border-ink bg-surface p-3 sticker-shadow lg:col-span-3 lg:flex lg:items-end lg:gap-4"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <p className="tag">Your look</p>
          <button
            type="button"
            onClick={onBack}
            className="text-sm font-bold text-muted underline-offset-4 hover:underline"
          >
            ← Other looks
          </button>
        </div>
        <label htmlFor="landed-title" className="sr-only">
          Name
        </label>
        <input
          id="landed-title"
          value={title}
          maxLength={60}
          onChange={(event) => setTitle(event.target.value)}
          className="mt-2 w-full border-b-2 border-line bg-transparent pb-1 font-display text-2xl leading-none tracking-tight uppercase focus:border-accent focus:outline-none"
        />
        {start.kind === "idea" ? (
          <p className="mt-2 text-sm text-muted">{start.card.pitch}</p>
        ) : null}
        {start.kind === "logo" ? (
          <p className="mt-2 text-sm text-muted">
            Your logo is on. Drag it, pinch it, or clean it up below.
          </p>
        ) : null}
        {art && !drawn ? (
          <p className="mt-2 text-sm text-fg">
            This look has a picture to draw: <span className="text-accent">{art.idea}</span>
          </p>
        ) : null}
        {artNote ? (
          <p role="status" className="mt-2 text-sm text-pipe">
            {artNote}
          </p>
        ) : null}
        {/* No live region: the stage's note says the same, and screen readers hear that one. */}
        {note ? (
          <p className="mt-2 text-sm text-fg">
            {note}
          </p>
        ) : null}
        <div className="mt-3 border-t-2 border-line pt-3">
          <p className={`text-sm font-bold ${verdict === "pass" ? "text-lime" : verdict === "fail" ? "text-pipe" : "text-amber"}`}>
            {verdictLine(verdict, issues.length)}
          </p>
          <div className="mt-2">
            <IssueList issues={issues} studio={studio} limit={3} />
          </div>
          <PublishAnyway studio={studio} />
        </div>
        <details className="mt-3 border-t-2 border-line pt-3">
          <summary className="cursor-pointer text-sm font-bold">
            Store listing{" "}
            <span className="font-normal text-muted">
              · {studio.keep.blurb ? "yours" : "draft ready"}
            </span>
          </summary>
          <div className="mt-2">
            <ListingFields studio={studio} />
          </div>
        </details>
      </div>
      <div className="mt-3 grid gap-2 lg:mt-0 lg:w-72">
        {art && !drawn ? (
          ai.signedOut ? null : (
            <Button variant="ghost" disabled={drawing} onClick={() => void draw()}>
              {drawing ? "Drawing it…" : "Draw the picture · 1 AI picture"}
            </Button>
          )
        ) : null}
        <LookOverButton studio={studio} />
        {ai.signedOut ? null : <StitchFee studio={studio} />}
        {ai.signedOut ? (
          <Button asChild>
            <Link
              to="/login"
              search={{ next: `/studio?piece=${encodeURIComponent(start.card.piece.id)}` }}
              onClick={() => savePendingLook(start)}
            >
              Sign in to publish
            </Link>
          </Button>
        ) : (
          // Not while the look's picture is drawing, or the piece would go up without it.
          <Button disabled={busy || drawing} onClick={() => void onPublish()}>
            {busy ? "Working…" : "Publish it"}
          </Button>
        )}
      </div>
    </section>
  );
}
