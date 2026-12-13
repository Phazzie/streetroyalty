import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AiBudgetBoard, AiBudgetRow } from "@/lib/ai/budgets";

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
  ownPotsUsd: 0,
  people: [],
};

const P: AiBudgetRow = {
  email: "p@example.test",
  dailyUsd: 15,
  source: "setting",
  allowedUsd: 15,
  ownPotUsd: 15,
  spentTodayUsd: 3.4,
  account: "proven",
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
  it("names the site's day and the usual share when nobody has an own pot", async () => {
    expect(await opening(BOARD)).toBe(
      "How much Claude each person can use in a day. The whole site can use $6.33 a day, and everyone without their own budget gets $1.50. When someone runs out, Grok takes over.",
    );
  });

  it("names today's own pots and the most Claude can cost in a day", async () => {
    expect(await opening({ ...BOARD, ownPotsUsd: 15 })).toBe(
      "How much Claude each person can use in a day. The whole site can use $6.33 a day, and everyone without their own budget gets $1.50. People with an own pot, set in Vercel, spend it from their own day, on top: $15 a day now, so Claude can cost at most $21.33 a day. When someone runs out, Grok takes over.",
    );
  });
});

describe("own pots on the AI budgets page", () => {
  it("lists an own pot read only, with what it adds in a month, and no held-to note", async () => {
    await opening({ ...BOARD, ownPotsUsd: 15, people: [P] });
    expect(
      screen.getByText(
        "Own pot $15 a day, set in Vercel. Adds up to $450 a month on top of the monthly budget. Used $3.40 today.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/held to/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("says a page budget is replaced by the own pot, and still lets it be removed", async () => {
    await opening({ ...BOARD, ownPotsUsd: 15, people: [{ ...P, dailyUsd: 20, source: "page", spentTodayUsd: null }] });
    expect(screen.getByText("Own pot $15 a day, set in Vercel. Adds up to $450 a month on top of the monthly budget.")).toBeTruthy();
    expect(screen.getByText("$20.00 a day set here, replaced by the own pot set in Vercel.")).toBeTruthy();
    expect(screen.queryByText(/held to/)).toBeNull();
    expect(screen.getByRole("button", { name: "Remove" })).toBeTruthy();
  });

  it("says what lowering the monthly budget or a pot does, only when there is a pot", async () => {
    await opening({ ...BOARD, ownPotsUsd: 15, people: [P] });
    expect(screen.getByText(/^An own pot is changed only in Vercel/).textContent).toBe(
      "An own pot is changed only in Vercel (AI_CLAUDE_BUDGETS). A smaller monthly Claude budget doesn't lower it; only turning Claude off ($0 monthly or $0 usual share) stops it. Lowering or removing a pot during the day can stop Claude for everyone else until midnight UTC, because what it already spent still counts against the site's day. Grok still answers.",
    );
  });

  it("says an unproven account's pot counts only once it is proven", async () => {
    await opening({ ...BOARD, people: [{ ...P, account: "unproven", spentTodayUsd: 0 }, { ...P, email: "m@example.test", account: "none" }] });
    expect(screen.getAllByText("Own pot $15 a day once their account is proven.")).toHaveLength(2);
    expect(screen.queryByText(/Adds up to/)).toBeNull();
  });

  it("keeps the held-to note for a budget the site's day holds back", async () => {
    await opening({ ...BOARD, people: [{ ...P, source: "page", dailyUsd: 20, allowedUsd: 6.33, ownPotUsd: 0, spentTodayUsd: 0 }] });
    expect(screen.getByText("$20.00 a day, set here (held to $6.33 by the site's daily budget) · used $0.00 today")).toBeTruthy();
    expect(screen.queryByText(/Own pot/)).toBeNull();
    expect(screen.queryByText(/^An own pot is changed only in Vercel/)).toBeNull();
  });
});
