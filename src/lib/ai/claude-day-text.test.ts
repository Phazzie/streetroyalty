import { describe, expect, it } from "vitest";
import { claudeDayText } from "./claude-day-text.ts";

const day = (spentUsd: number, ofUsd = 15, resetsAt = "2026-12-14T00:00:00.000Z") => ({
  spentUsd,
  ofUsd,
  resetsAt,
});

describe("the words on the Claude meter", () => {
  it("shows cents spent against a whole-dollar budget", () => {
    const text = claudeDayText(day(3.4), new Date("2026-12-13T18:00:00.000Z"), "America/Chicago");
    expect(text.figure).toBe("$3.40 of $15");
    expect(text.fraction).toBeCloseTo(3.4 / 15);
    expect(text.usedUp).toBe(false);
  });

  it("keeps cents on a budget that is not a whole dollar", () => {
    expect(claudeDayText(day(1, 12.5), new Date("2026-12-13T18:00:00.000Z"), "UTC").figure).toBe("$1.00 of $12.50");
    expect(claudeDayText(day(0, 12.5), new Date("2026-12-13T18:00:00.000Z"), "UTC").figure).toBe("$0.00 of $12.50");
  });

  it("names the local time the day comes back", () => {
    // Midnight UTC is 6:00 PM the same day in Chicago.
    const text = claudeDayText(day(3.4), new Date("2026-12-13T18:00:00.000Z"), "America/Chicago");
    expect(text.backAt).toBe("6:00 PM");
    expect(text.backAt).not.toContain("\u202f");
  });

  it("says tomorrow when the reset falls on the next local date", () => {
    // 8:00 UTC is still the evening of the 13th in Auckland; the reset is 1:00 PM on the 14th.
    const text = claudeDayText(day(3.4), new Date("2026-12-13T08:00:00.000Z"), "Pacific/Auckland");
    expect(text.backAt).toBe("tomorrow at 1:00 PM");
  });

  it("clamps the fill and marks a spent day used up", () => {
    const over = claudeDayText(day(16), new Date("2026-12-13T18:00:00.000Z"), "UTC");
    expect(over.fraction).toBe(1);
    expect(over.usedUp).toBe(true);
    const under = claudeDayText(day(-1), new Date("2026-12-13T18:00:00.000Z"), "UTC");
    expect(under.fraction).toBe(0);
    expect(under.figure).toBe("$0.00 of $15");
  });
});
