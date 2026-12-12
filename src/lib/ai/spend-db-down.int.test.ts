import { beforeEach, describe, expect, it, vi } from "vitest";
import { count, giveBack, remaining, spend } from "./guard.server.ts";
import { asVisitor } from "../../test/request.ts";

vi.mock("../db.ts", () => ({
  getSql: () => Promise.reject(new Error("connection refused")),
}));

/** If the database is unreachable the caps must keep counting somewhere, not switch off. */
describe("the AI caps with the database down", () => {
  beforeEach(() => {
    process.env.XAI_API_KEY = "xai-test-key";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    asVisitor("203.0.113.7");
  });

  it("still stops a visitor at their cap", async () => {
    process.env.AI_VISITOR_IMAGE = "2";
    expect((await spend("image")).ok).toBe(true);
    expect((await spend("image")).ok).toBe(true);
    expect(await spend("image")).toEqual({ ok: false, reason: "visitor" });
  });

  it("does not admit a checkout when the count cannot be stored", async () => {
    const cap = { visitor: 5, global: 5 };
    expect(await count("studio-checkout", cap, "ada", { onStoreError: "closed" })).toEqual({
      ok: false,
      reason: "global",
    });
    expect(await count("studio-checkout", cap, "ada", { onStoreError: "closed" })).toEqual({
      ok: false,
      reason: "global",
    });
  });

  it("gives a use back in memory, never below 0", async () => {
    process.env.AI_VISITOR_TEXT = "3";
    await spend("text");
    expect(await remaining("text")).toBe(2);
    await giveBack("text");
    expect(await remaining("text")).toBe(3);
    await giveBack("text");
    expect(await remaining("text")).toBe(3);
    expect((await spend("text")).ok).toBe(true);
    expect(await remaining("text")).toBe(2);
  });

  it("leaves the site's count alone in memory when this visitor has nothing counted", async () => {
    process.env.AI_DAILY_TEXT = "1";
    expect((await spend("text")).ok).toBe(true);
    asVisitor("198.51.100.9");
    await giveBack("text");
    asVisitor("192.0.2.44");
    expect(await spend("text")).toEqual({ ok: false, reason: "global" });
  });

  it("still gives back at most ten a day in memory", async () => {
    process.env.AI_VISITOR_TEXT = "40";
    for (let index = 0; index < 12; index += 1) {
      await spend("text");
      await giveBack("text");
    }
    expect(await remaining("text")).toBe(38);
  });

  it("still stops the whole site at its cap", async () => {
    process.env.AI_DAILY_IMAGE = "2";
    for (const address of ["203.0.113.1", "203.0.113.2"]) {
      asVisitor(address);
      expect((await spend("image")).ok).toBe(true);
    }
    asVisitor("203.0.113.3");
    expect(await spend("image")).toEqual({ ok: false, reason: "global" });
  });
});
