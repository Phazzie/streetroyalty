import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordSpend, resetSpendMemoryForTests, spentToday } from "./budget.server.ts";

vi.mock("../db.ts", () => ({
  getSql: () => Promise.reject(new Error("connection refused")),
}));

/** If the database is unreachable the dollar meter keeps counting in memory, so the cap stays on. */
describe("the Claude meter with the database down", () => {
  beforeEach(() => {
    resetSpendMemoryForTests();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("keeps adding up what was spent today", async () => {
    await recordSpend("claude", 500);
    await recordSpend("claude", 250.2);
    expect(await spentToday("claude")).toBe(751);
    expect(await spentToday("grok")).toBe(0);
  });

  it("starts a fresh count on a new day", async () => {
    await recordSpend("claude", 900, new Date("2026-12-01T12:00:00Z"));
    expect(await spentToday("claude", new Date("2026-12-01T20:00:00Z"))).toBe(900);
    expect(await spentToday("claude", new Date("2026-12-02T12:00:00Z"))).toBe(0);
  });

  it("never counts a negative cost", async () => {
    await recordSpend("claude", -50);
    expect(await spentToday("claude")).toBe(0);
  });
});
