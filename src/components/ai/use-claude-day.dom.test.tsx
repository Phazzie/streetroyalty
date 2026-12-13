import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClaudeDay } from "@/lib/ai/claude-day-text";
import { useClaudeDayReset } from "./use-claude-day";

const mocks = vi.hoisted(() => ({
  myClaudeDay: vi.fn(),
}));

vi.mock("@/lib/ai/claude-day", () => ({
  myClaudeDay: mocks.myClaudeDay,
}));

function Probe({ day, setDay }: { day: ClaudeDay | null; setDay: (day: ClaudeDay | null) => void }) {
  useClaudeDayReset(day, setDay);
  return null;
}

afterEach(() => {
  vi.useRealTimers();
  mocks.myClaudeDay.mockReset();
});

describe("a Claude meter left open past the reset", () => {
  it("reads today's figures once when the day resets", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T23:59:00.000Z"));
    mocks.myClaudeDay.mockResolvedValue({ spentUsd: 0, ofUsd: 15, resetsAt: "2026-12-15T00:00:00.000Z" });
    const setDay = vi.fn();
    render(
      <Probe day={{ spentUsd: 15, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" }} setDay={setDay} />,
    );
    expect(mocks.myClaudeDay).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.myClaudeDay).toHaveBeenCalledTimes(1);
    expect(setDay).toHaveBeenCalledWith({ spentUsd: 0, ofUsd: 15, resetsAt: "2026-12-15T00:00:00.000Z" });
  });

  it("reads today's figures when the shown day has already reset", async () => {
    mocks.myClaudeDay.mockResolvedValue({ spentUsd: 0, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" });
    const setDay = vi.fn();
    render(<Probe day={{ spentUsd: 15, ofUsd: 15, resetsAt: "2020-01-01T00:00:00.000Z" }} setDay={setDay} />);
    await vi.waitFor(() => {
      expect(setDay).toHaveBeenCalledWith({ spentUsd: 0, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" });
    });
    expect(mocks.myClaudeDay).toHaveBeenCalledTimes(1);
  });
});
