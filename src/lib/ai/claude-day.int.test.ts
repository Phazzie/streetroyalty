import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { personMeter } from "./budget.server.ts";
import { usageDay } from "./limits.ts";
import { meterPerson } from "./person.server.ts";
import { claudeDayFor } from "./own-pot.server.ts";
import { truncateAll } from "../../test/db.ts";
import { seedUser } from "../../test/seed.ts";

describe("one person's Claude day", () => {
  beforeEach(async () => {
    await truncateAll();
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key";
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15";
    await seedUser("p", "p@example.test");
    await seedUser("q", "q@example.test");
  });

  it("reads today's spend for a proven own pot", async () => {
    const now = new Date("2026-12-13T15:00:00.000Z");
    const who = meterPerson(usageDay(now), "p");
    expect(who).toBeTruthy();
    const sql = await getSql();
    await sql`
      insert into ai_spend (day, provider, micro_usd, calls)
      values (${usageDay(now)}, ${personMeter("claude", who!)}, ${3_400_000}, ${2})
    `;
    await expect(claudeDayFor("p", now)).resolves.toEqual({
      spentUsd: 3.4,
      ofUsd: 15,
      resetsAt: "2026-12-14T00:00:00.000Z",
      grokReady: false,
    });
  });

  it("shows nothing for someone without an own pot", async () => {
    await expect(claudeDayFor("q")).resolves.toBeNull();
  });

  it("shows nothing when there is no Claude key", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    await expect(claudeDayFor("p")).resolves.toBeNull();
  });

  it("shows nothing for an email that was never proven", async () => {
    const sql = await getSql();
    await sql`update "user" set "emailVerified" = false where id = 'p'`;
    await expect(claudeDayFor("p")).resolves.toBeNull();
  });

  it("shows nothing for the shared dev account", async () => {
    await expect(claudeDayFor("dev-user")).resolves.toBeNull();
  });

  it("leaves Grok ready when the shop has an xAI key", async () => {
    process.env.XAI_API_KEY = "xai-test-key";
    const day = await claudeDayFor("p", new Date("2026-12-13T15:00:00.000Z"));
    expect(day).toEqual({ spentUsd: 0, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" });
  });

  it("shows $0.00 of the pot before anything is spent", async () => {
    const day = await claudeDayFor("p", new Date("2026-12-13T15:00:00.000Z"));
    expect(day).toEqual({ spentUsd: 0, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z", grokReady: false });
  });

  it("gives each person only their own figures", async () => {
    process.env.AI_CLAUDE_BUDGETS = "p@example.test:15, q@example.test:10";
    const now = new Date("2026-12-13T15:00:00.000Z");
    const sql = await getSql();
    const p = meterPerson(usageDay(now), "p");
    const q = meterPerson(usageDay(now), "q");
    expect(p && q && p !== q).toBeTruthy();
    await sql`
      insert into ai_spend (day, provider, micro_usd, calls)
      values
        (${usageDay(now)}, ${personMeter("claude", p!)}, ${3_400_000}, ${2}),
        (${usageDay(now)}, ${personMeter("claude", q!)}, ${1_250_000}, ${1})
    `;
    await expect(claudeDayFor("p", now)).resolves.toEqual({
      spentUsd: 3.4,
      ofUsd: 15,
      resetsAt: "2026-12-14T00:00:00.000Z",
      grokReady: false,
    });
    await expect(claudeDayFor("q", now)).resolves.toEqual({
      spentUsd: 1.25,
      ofUsd: 10,
      resetsAt: "2026-12-14T00:00:00.000Z",
      grokReady: false,
    });
  });
});
