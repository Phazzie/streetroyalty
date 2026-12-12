import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiBudgetBoard } from "@/lib/ai/budgets";

/**
 * The opening sentence of the AI budgets page. The server calls and the session are stood
 * in for; the numbers behind them are covered in src/lib/ai/budgets.int.test.ts.
 */

const api = vi.hoisted(() => ({
  aiBudgets: vi.fn(),
  setAiBudget: vi.fn(),
  clearAiBudget: vi.fn(),
  vouchAiBudget: vi.fn(),
}));

vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: { id: "owner" }, isPending: false }),
}));
vi.mock("@/lib/ai/budgets-api", () => api);

const { AiBudgetsBoard } = await import("./board");

const BOARD: AiBudgetBoard = {
  siteDailyUsd: 6.33,
  usualUsd: 1.5,
  setAsideUsd: 0,
  openUsd: 6.33,
  setAsideCut: false,
  people: [],
};

async function opening(board: AiBudgetBoard): Promise<string> {
  api.aiBudgets.mockResolvedValue(board);
  render(<AiBudgetsBoard />);
  await screen.findByRole("heading", { name: "AI budgets" });
  return screen.getByText(/How much Claude each person can use in a day/).textContent ?? "";
}

beforeEach(() => {
  api.aiBudgets.mockReset();
});

describe("the AI budgets page's opening sentence", () => {
  it("names the site's day and the usual share when nothing is set aside", async () => {
    expect(await opening(BOARD)).toBe(
      "How much Claude each person can use in a day. The whole site can use $6.33 a day, and everyone without their own budget gets $1.50. When someone runs out, Grok takes over.",
    );
  });

  it("names the part kept for people with their own budget and what everyone else shares", async () => {
    expect(await opening({ ...BOARD, setAsideUsd: 4, openUsd: 2.33 })).toBe(
      "How much Claude each person can use in a day. The whole site can use $6.33 a day. $4.00 of it is kept for people with their own budget, so everyone else shares $2.33, and each of them gets at most $1.50. When someone runs out, Grok takes over.",
    );
    expect(screen.queryByText(/more than two-thirds/)).toBeNull();
  });

  it("says when the budgets were cut to two-thirds of the day", async () => {
    expect(await opening({ ...BOARD, setAsideUsd: 4.22, openUsd: 2.11, setAsideCut: true })).toBe(
      "How much Claude each person can use in a day. The whole site can use $6.33 a day. $4.22 of it is kept for people with their own budget, so everyone else shares $2.11, and each of them gets at most $1.50. When someone runs out, Grok takes over. Their budgets add up to more than two-thirds of the site's day, so only $4.22 is kept for them. Raise the monthly Claude budget to keep more.",
    );
  });
});
