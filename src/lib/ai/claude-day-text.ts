/** One person's Claude day, as the meter shows it. */
export type ClaudeDay = {
  spentUsd: number;
  ofUsd: number;
  resetsAt: string;
  /** False when Grok cannot answer, so the meter does not promise a fallback. */
  grokReady?: boolean;
};

export type ClaudeDayText = {
  figure: string;
  fraction: number;
  usedUp: boolean;
  backAt: string;
};

function money(amount: number, alwaysCents: boolean): string {
  const cents = Math.round(amount * 100) / 100;
  if (!alwaysCents && Number.isInteger(cents)) return `$${cents}`;
  return `$${cents.toFixed(2)}`;
}

function localDay(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function localTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  })
    .format(date)
    .replace(/\u202f/g, " ");
}

/** The meter's words. Format this on the client, where the viewer's time zone is known. */
export function claudeDayText(day: ClaudeDay, now: Date, timeZone?: string): ClaudeDayText {
  const zone = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const spent = Math.max(0, day.spentUsd);
  const budget = Math.max(0, day.ofUsd);
  const fraction = budget <= 0 ? 1 : Math.min(1, spent / budget);
  const reset = new Date(day.resetsAt);
  const time = localTime(reset, zone);
  const backAt = localDay(reset, zone) === localDay(now, zone) ? time : `tomorrow at ${time}`;
  return {
    figure: `${money(spent, true)} of ${money(budget, false)}`,
    fraction,
    usedUp: spent >= budget,
    backAt,
  };
}
