import { useEffect, useId, useState } from "react";
import { useApplyFix } from "@/components/studio/use-apply-fix";
import { ClaudeMeter } from "@/components/ai/claude-meter";
import { useAiPrompt } from "@/components/ai/use-paid-ai";
import { Button } from "@/components/ui/button";
import type { Studio } from "@/components/studio/use-studio";
import { blocksPublish, type DesignIssue } from "@/lib/studio/design-check";
import { shownLayers } from "@/lib/studio/layers";
import { cleanTags } from "@/lib/studio/look-over";

const TONE: Record<DesignIssue["level"], string> = {
  warn: "border-warn",
  fail: "border-accent",
};
const GLYPH: Record<DesignIssue["level"], string> = { warn: "!", fail: "✕" };

/**
 * What will print or read badly, worst first, each with the tap that fixes it. With
 * more than one printed spot, each line says which spot it is on.
 */
export function IssueList({
  issues,
  studio,
  limit,
}: {
  issues: DesignIssue[];
  studio: Studio;
  /** Shows only this many; the rest are counted. */
  limit?: number;
}) {
  const { fixing, apply } = useApplyFix(studio);
  const spots = studio.check.spotsChecked;
  const many = spots.length > 1;
  const spotTitle = (placement: string) => spots.find((spot) => spot.placement === placement)?.title ?? placement;
  const shown = limit ? issues.slice(0, limit) : issues;
  if (issues.length === 0) return null;
  return (
    <div>
      <ul className="flex flex-col gap-2">
        {shown.map((issue) => (
          <li key={issue.id} className={`check-item border-l-4 bg-bg py-2 pr-2 pl-3 ${TONE[issue.level]}`}>
            <p className="flex items-baseline gap-2 font-display text-xs tracking-wide uppercase">
              <span aria-hidden="true" className={issue.level === "fail" ? "text-accent" : "text-warn"}>
                {GLYPH[issue.level]}
              </span>
              <span className="min-w-0 flex-1">
                {issue.title}
                {many ? <span className="text-muted"> · {spotTitle(issue.spot)}</span> : null}
              </span>
              {issue.by === "claude" ? <span className="tag shrink-0 text-[0.6rem]">Claude saw</span> : null}
            </p>
            <p className="mt-1 text-sm text-fg">{issue.say}</p>
            {issue.fix ? (
              <button
                type="button"
                disabled={Boolean(fixing)}
                onClick={() => void apply(issue)}
                className="chip mt-2 min-h-11 font-bold disabled:opacity-60"
              >
                {fixing === issue.id ? "Fixing…" : `${issue.fix.label} →`}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {limit && issues.length > limit ? (
        <p className="mt-2 text-sm text-muted">
          {issues.length - limit} more in the print check below.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The say-so to publish over a failed check. A clash or an empty piece gets none: the
 * server refuses both, so the line says what to fix instead.
 */
export function PublishAnyway({ studio }: { studio: Studio }) {
  const { verdict, printOverride, setPrintOverride, issues = [] } = studio.check;
  const block = issues.find(blocksPublish);
  // A tick given before the clash showed up doesn't carry over to after it's fixed.
  useEffect(() => {
    if (block && printOverride) setPrintOverride(false);
  }, [block, printOverride, setPrintOverride]);
  if (verdict !== "fail") return null;
  if (block) {
    return (
      <p className="mt-3 text-sm font-bold text-fg">
        {block.kind === "clash" ? "Fix this first: Printful can't print both spots." : "Add something to print first."}
      </p>
    );
  }
  return (
    <label className="mt-3 flex cursor-pointer items-start gap-2 text-sm">
      <input
        type="checkbox"
        checked={printOverride}
        onChange={(event) => setPrintOverride(event.target.checked)}
        className="mt-1 size-4 accent-accent"
      />
      <span>I read the problems. Publish anyway, as it is.</span>
    </label>
  );
}

/** The tap that has Claude look the piece over and write its listing. Signed-in designers only. */
export function LookOverButton({ studio, className }: { studio: Studio; className?: string }) {
  const ai = useAiPrompt();
  const look = studio.lookOver;
  if (ai.signedOut) return null;
  const empty = studio.check.spotsChecked.every((spot) => shownLayers(spot).length === 0);
  return (
    <div className={className}>
      <Button
        variant="ghost"
        className={`w-full ${look.looking ? "clean-sweep" : ""}`}
        aria-busy={look.looking}
        disabled={look.looking || ai.blocked || empty}
        onClick={() => void look.run()}
      >
        {look.looking ? "Claude is looking…" : look.looked ? "Look again · 1 AI ask" : "Look it over · 1 AI ask"}
      </Button>
      {look.looked || look.looking ? null : (
        <p className="mt-1 text-xs text-muted">Claude checks it by eye and writes the store listing.</p>
      )}
      {look.verdict ? <p className="mt-2 text-sm text-fg">“{look.verdict}”</p> : null}
      {look.note ? (
        <p role="status" className="mt-1 text-xs text-muted">
          {look.note}
        </p>
      ) : null}
      <ClaudeMeter day={look.claudeDay} grokTakesOver={false} />
    </div>
  );
}

/** The listing shoppers read: a short description and tags. Empty fields show what goes up instead. */
export function ListingFields({ studio }: { studio: Studio }) {
  const id = useId();
  const { blurb, setBlurb, tags, setTags, plainListing } = studio.keep;
  const [tagText, setTagText] = useState<string | null>(null);
  return (
    <div className="grid gap-2">
      <label className="text-sm text-muted" htmlFor={`${id}-blurb`}>
        Description
      </label>
      <textarea
        id={`${id}-blurb`}
        value={blurb}
        maxLength={280}
        rows={3}
        placeholder={plainListing.description}
        onChange={(event) => setBlurb(event.target.value)}
        className="w-full border-2 border-ink bg-sunk p-2 text-sm text-fg placeholder:text-subtle"
      />
      <label className="text-sm text-muted" htmlFor={`${id}-tags`}>
        Tags
      </label>
      <input
        id={`${id}-tags`}
        value={tagText ?? tags.join(", ")}
        placeholder={plainListing.tags.join(", ")}
        onChange={(event) => setTagText(event.target.value)}
        onBlur={() => {
          if (tagText == null) return;
          setTags(cleanTags(tagText));
          setTagText(null);
        }}
        className="h-12 w-full border-2 border-ink bg-sunk px-3 text-sm text-fg placeholder:text-subtle"
      />
      <p className="text-xs text-subtle">Left empty, the grey words go up. Shoppers search by the tags.</p>
    </div>
  );
}
