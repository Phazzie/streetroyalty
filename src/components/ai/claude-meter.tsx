import { useEffect, useState } from "react";
import { claudeDayText, type ClaudeDay } from "@/lib/ai/claude-day-text";

function tickImage(ofUsd: number): string {
  if (!(ofUsd > 0) || ofUsd > 30) {
    return [
      "linear-gradient(to right, transparent calc(25% - 0.5px), var(--color-line) calc(25% - 0.5px), var(--color-line) calc(25% + 0.5px), transparent calc(25% + 0.5px))",
      "linear-gradient(to right, transparent calc(50% - 0.5px), var(--color-line) calc(50% - 0.5px), var(--color-line) calc(50% + 0.5px), transparent calc(50% + 0.5px))",
      "linear-gradient(to right, transparent calc(75% - 0.5px), var(--color-line) calc(75% - 0.5px), var(--color-line) calc(75% + 0.5px), transparent calc(75% + 0.5px))",
    ].join(", ");
  }
  const step = 100 / ofUsd;
  const long = 500 / ofUsd;
  return [
    `repeating-linear-gradient(to right, transparent 0, transparent calc(${step}% - 1px), var(--color-line) calc(${step}% - 1px), var(--color-line) ${step}%)`,
    `repeating-linear-gradient(to right, transparent 0, transparent calc(${long}% - 1px), var(--color-line) calc(${long}% - 1px), var(--color-line) ${long}%)`,
  ].join(", ");
}

/**
 * How much of an own Claude day is used. Shown only when the server sent figures.
 * The clock is formatted after mount, in the viewer's own time zone.
 */
export function ClaudeMeter({
  day,
  compact = false,
  grokTakesOver = true,
}: {
  day: ClaudeDay | null | undefined;
  compact?: boolean;
  grokTakesOver?: boolean;
}) {
  const [text, setText] = useState<ReturnType<typeof claudeDayText> | null>(null);

  useEffect(() => {
    if (!day) {
      setText(null);
      return;
    }
    const paint = () => setText(claudeDayText(day, new Date()));
    paint();
    const now = new Date();
    const midnight = new Date(now);
    midnight.setHours(24, 0, 0, 0);
    const wait = midnight.getTime() - now.getTime();
    if (wait <= 0 || wait > 36 * 60 * 60 * 1000) return;
    const timer = window.setTimeout(paint, wait + 50);
    return () => window.clearTimeout(timer);
  }, [day]);

  if (!day || !text) return null;

  const fill = text.usedUp ? "bg-steel" : text.fraction >= 0.85 ? "bg-warn" : "bg-accent-deco";
  const width = `${Math.round(text.fraction * 1000) / 10}%`;
  const status = text.usedUp
    ? grokTakesOver && day.grokReady !== false
      ? `Used up. Back at ${text.backAt}. Grok answers until then.`
      : `Used up. Back at ${text.backAt}.`
    : null;

  return (
    <div className={compact ? "min-w-0 max-w-[11rem] text-right" : "mt-3"}>
      {compact ? null : (
        <p className="mb-1 font-display text-[0.7rem] tracking-[0.18em] uppercase">Claude today</p>
      )}
      <div
        className="relative h-[0.6rem] overflow-hidden border-2 border-line bg-sunk"
        role="meter"
        aria-label={`Claude today: ${text.figure}`}
        aria-valuemin={0}
        aria-valuemax={day.ofUsd}
        aria-valuenow={Math.min(day.ofUsd, Math.max(0, day.spentUsd))}
        aria-valuetext={`${text.figure} used today`}
      >
        <div
          data-fill=""
          className={`absolute inset-y-0 left-0 motion-safe:transition-[width] motion-safe:duration-[600ms] ${fill}`}
          style={{ width }}
        />
        <div
          className="pointer-events-none absolute inset-0"
          aria-hidden="true"
          style={{ backgroundImage: tickImage(day.ofUsd) }}
        />
      </div>
      <p className="mt-1 text-[0.7rem] leading-tight text-muted tabular-nums" aria-live="polite">
        {compact ? text.figure : `Claude today: ${text.figure}`}
        {status ? ` · ${status}` : ""}
      </p>
    </div>
  );
}
