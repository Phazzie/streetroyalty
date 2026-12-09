import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { reserveSpend, settleSpend, spentToday } from "./budget.server.ts";
import { askClaude } from "./claude.server.ts";
import { claudeMessage } from "../../test/fixtures/anthropic.ts";
import { seenTo, server } from "../../test/msw/server.ts";

vi.mock("../db.ts", () => ({
  getSql: () => Promise.reject(new Error("connection refused")),
}));

/**
 * The meter is shared through the database. If it can't be reached, no instance can
 * know what the others spent, so Claude is treated as unavailable rather than given a
 * fresh budget, and the studio falls back to Grok or the free reader.
 */
describe("the Claude meter with the database down", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("grants no hold and reads as unknown", async () => {
    expect(await reserveSpend("claude", 100, 1_000_000)).toBe(false);
    expect(await spentToday("claude")).toBeNull();
    await expect(settleSpend("claude", 100, 50)).resolves.toBeUndefined();
  });

  it("makes no Claude call at all", async () => {
    server.use(http.post("https://api.anthropic.com/v1/messages", () => HttpResponse.json(claudeMessage("hi"))));
    expect(await askClaude({ system: "s", messages: [{ role: "user", content: "hi" }] })).toBeNull();
    expect(seenTo("api.anthropic.com")).toEqual([]);
  });
});
