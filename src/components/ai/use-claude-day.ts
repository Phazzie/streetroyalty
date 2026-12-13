import { useEffect, useRef } from "react";
import { myClaudeDay } from "@/lib/ai/claude-day";
import type { ClaudeDay } from "@/lib/ai/claude-day-text";

/**
 * A meter left open across midnight UTC still shows yesterday's spend until something
 * asks again. At the reset, read today's figures once. No polling, and no request after
 * an answer.
 */
export function useClaudeDayReset(day: ClaudeDay | null, setDay: (day: ClaudeDay | null) => void) {
  const refreshed = useRef<string | null>(null);

  useEffect(() => {
    if (!day) return;
    const resetAt = new Date(day.resetsAt).getTime();
    if (!Number.isFinite(resetAt)) return;
    const refresh = () => {
      if (refreshed.current === day.resetsAt) return;
      refreshed.current = day.resetsAt;
      void myClaudeDay()
        .then(setDay)
        .catch(() => setDay(null));
    };
    const wait = resetAt - Date.now();
    if (wait <= 0) {
      refresh();
      return;
    }
    // A daily reset is at most a day away. A longer wait is not a real reset, and
    // setTimeout cannot hold a delay past about 24 days.
    if (wait > 36 * 60 * 60 * 1000) return;
    const timer = window.setTimeout(refresh, wait);
    return () => window.clearTimeout(timer);
  }, [day, setDay]);
}
