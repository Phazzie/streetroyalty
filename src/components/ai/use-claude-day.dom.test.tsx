import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useClaudeDayState } from "./use-claude-day";

const mocks = vi.hoisted(() => ({
  myClaudeDay: vi.fn(),
}));

vi.mock("@/lib/ai/claude-day", () => ({
  myClaudeDay: mocks.myClaudeDay,
}));

function Probe() {
  const state = useClaudeDayState("ada");
  return (
    <div>
      <span data-testid="spent">{state.day ? String(state.day.spentUsd) : ""}</span>
      <button
        type="button"
        onClick={() => state.showDay({ spentUsd: 15, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" })}
      >
        used up
      </button>
      <button
        type="button"
        onClick={() => state.showDay({ spentUsd: 15, ofUsd: 15, resetsAt: "2020-01-01T00:00:00.000Z" })}
      >
        expired
      </button>
      <button
        type="button"
        onClick={() => state.showDay({ spentUsd: 4.2, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" })}
      >
        newer
      </button>
      <button type="button" onClick={() => state.readDay()}>
        read
      </button>
    </div>
  );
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
    render(<Probe />);
    fireEvent.click(screen.getByText("used up"));
    expect(mocks.myClaudeDay).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.myClaudeDay).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(screen.getByTestId("spent").textContent).toBe("0");
    });
  });

  it("reads today's figures when the shown day has already reset", async () => {
    mocks.myClaudeDay.mockResolvedValue({ spentUsd: 0, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" });
    render(<Probe />);
    fireEvent.click(screen.getByText("expired"));
    await vi.waitFor(() => {
      expect(screen.getByTestId("spent").textContent).toBe("0");
    });
    expect(mocks.myClaudeDay).toHaveBeenCalledTimes(1);
  });

  it("keeps a newer answer when an older read finishes last", async () => {
    let finish: (day: { spentUsd: number; ofUsd: number; resetsAt: string }) => void = () => {};
    mocks.myClaudeDay.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<Probe />);
    fireEvent.click(screen.getByText("read"));
    fireEvent.click(screen.getByText("newer"));
    finish({ spentUsd: 1, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" });
    await Promise.resolve();
    expect(screen.getByTestId("spent").textContent).toBe("4.2");
  });

  it("keeps the shown day when the reset read fails", async () => {
    mocks.myClaudeDay.mockResolvedValue(null);
    render(<Probe />);
    fireEvent.click(screen.getByText("expired"));
    await vi.waitFor(() => {
      expect(mocks.myClaudeDay).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId("spent").textContent).toBe("15");
  });
});
