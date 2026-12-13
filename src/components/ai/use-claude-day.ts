import { useCallback, useEffect, useRef, useState } from "react";
import { myClaudeDay } from "@/lib/ai/claude-day";
import type { ClaudeDay } from "@/lib/ai/claude-day-text";

function laterReset(next: ClaudeDay, current: ClaudeDay | null): boolean {
  if (!current) return true;
  return new Date(next.resetsAt).getTime() > new Date(current.resetsAt).getTime();
}

/**
 * One person's Claude day on a studio surface. An answer writes the figures it
 * brought back. A read that finishes later cannot replace a newer answer, and a
 * read for a day that has already reset still wins when it is the newer day.
 */
export function useClaudeDayState(userId: string | null | undefined) {
  const [day, setDay] = useState<ClaudeDay | null>(null);
  const version = useRef(0);
  const seenUser = useRef<string | null | undefined>(undefined);
  const dayRef = useRef(day);
  dayRef.current = day;

  const showDay = useCallback((next: ClaudeDay | null) => {
    version.current += 1;
    setDay(next);
  }, []);

  const acceptRead = useCallback((started: number, next: ClaudeDay | null) => {
    if (!next) return;
    if (version.current !== started && !laterReset(next, dayRef.current)) return;
    version.current += 1;
    setDay(next);
  }, []);

  useEffect(() => {
    if (userId === undefined) return;
    if (seenUser.current === undefined) {
      seenUser.current = userId;
      return;
    }
    if (seenUser.current === userId) return;
    seenUser.current = userId;
    version.current += 1;
    setDay(null);
  }, [userId]);

  const readDay = useCallback(() => {
    const started = version.current;
    void myClaudeDay()
      .then((next) => acceptRead(started, next))
      .catch(() => {
        if (version.current === started) setDay(null);
      });
  }, [acceptRead]);

  const refreshed = useRef<string | null>(null);

  useEffect(() => {
    if (!day) return;
    const resetAt = new Date(day.resetsAt).getTime();
    if (!Number.isFinite(resetAt)) return;
    let retry: number | undefined;
    let cancelled = false;

    const refresh = (attempt: number) => {
      if (cancelled) return;
      if (refreshed.current === day.resetsAt) return;
      refreshed.current = day.resetsAt;
      const started = version.current;
      void myClaudeDay()
        .then((next) => {
          if (cancelled) return;
          if (next) {
            acceptRead(started, next);
            return;
          }
          refreshed.current = null;
          if (attempt === 0) retry = window.setTimeout(() => refresh(1), 30_000);
        })
        .catch(() => {
          if (cancelled) return;
          refreshed.current = null;
          if (attempt === 0) retry = window.setTimeout(() => refresh(1), 30_000);
        });
    };

    const wait = resetAt - Date.now();
    if (wait <= 0) {
      refresh(0);
      return () => {
        cancelled = true;
        if (retry !== undefined) window.clearTimeout(retry);
      };
    }
    // A daily reset is at most a day away. A longer wait is not a real reset, and
    // setTimeout cannot hold a delay past about 24 days.
    if (wait > 36 * 60 * 60 * 1000) return;
    const timer = window.setTimeout(() => refresh(0), wait);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [day, acceptRead]);

  return { day, showDay, readDay };
}
