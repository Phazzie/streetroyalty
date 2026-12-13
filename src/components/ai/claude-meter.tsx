import { useEffect, useState } from "react";
import { claudeDayText, type ClaudeDay } from "@/lib/ai/claude-day-text";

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
    setText(claudeDayText(day, new Date()));
  }, [day]);

  if (!day || !text) return null;

  const fill = text.usedUp ? "bg-steel" : text.fraction >= 0.85 ? "bg-warn" : "bg-accent-deco";
  const width = `${Math.round(text.fraction * 1000) / 10}%`;
  const status = text.usedUp
    ? grokTakesOver
      ? `Used up. Back at ${text.backAt}. Grok answers until then.`
      : `Used up. Back at ${text.backAt}.`
    : null;

  return (
    <div className={compact ? "mt-2 px-4 pb-2" : "mt-3"}>
      {compact ? null : <p className="mb-1 text-xs text-muted">Claude today</p>}
      <div
        className="relative h-2 overflow-hidden rounded-sm bg-sunk"
        role="meter"
        aria-label="Claude today"
        aria-valuemin={0}
        aria-valuemax={day.ofUsd}
        aria-valuenow={Math.min(day.ofUsd, Math.max(0, day.spentUsd))}
        aria-valuetext={`${text.figure}${status ? `. ${status}` : ""}`}
      >
        <div className={`absolute inset-y-0 left-0 motion-safe:transition-[width] ${fill}`} style={{ width }} />
        <div className="pointer-events-none absolute inset-0 flex justify-between px-[20%]" aria-hidden="true">
          {[0, 1, 2, 3].map((tick) => (
            <span key={tick} className="h-full w-px bg-ink/40" />
          ))}
        </div>
      </div>
      <p className="mt-1 text-[0.7rem] leading-tight text-muted" aria-live="polite">
        {text.figure}
        {status ? ` · ${status}` : ""}
      </p>
    </div>
  );
}
