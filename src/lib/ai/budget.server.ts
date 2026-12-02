import { getSql } from "../db.ts";
import { usageDay } from "./limits.ts";

/**
 * A dollar meter per paid AI service and day. Each call adds what it cost once it
 * returns; before a call the caller asks whether today's total is still under the
 * cap. If the database cannot be reached the meter falls back to this process's
 * memory, so a database outage never switches the cap off.
 */

type Memory = { day: string; spent: Map<string, number> };

const globalRef = globalThis as typeof globalThis & { __srAiSpend__?: Memory };

function memory(day: string): Memory {
  const current = globalRef.__srAiSpend__;
  if (current && current.day === day) return current;
  const fresh: Memory = { day, spent: new Map() };
  globalRef.__srAiSpend__ = fresh;
  return fresh;
}

/** What a service has cost today, in millionths of a dollar. */
export async function spentToday(provider: string, now = new Date()): Promise<number> {
  const day = usageDay(now);
  const local = memory(day).spent.get(provider) ?? 0;
  try {
    const sql = await getSql();
    const rows = await sql<{ micro_usd: string | number }>`
      select micro_usd from ai_spend where day = ${day} and provider = ${provider}
    `;
    // Whatever was only counted in memory during an outage still counts.
    return Number(rows[0]?.micro_usd ?? 0) + local;
  } catch (error) {
    console.error("ai spend read", error);
    return local;
  }
}

/** Adds one finished call to today's meter. */
export async function recordSpend(provider: string, microUsd: number, now = new Date()): Promise<void> {
  const day = usageDay(now);
  const amount = Math.max(0, Math.ceil(microUsd));
  try {
    const sql = await getSql();
    await sql`
      insert into ai_spend (day, provider, micro_usd, calls) values (${day}, ${provider}, ${amount}, 1)
      on conflict (day, provider) do update
        set micro_usd = ai_spend.micro_usd + ${amount}, calls = ai_spend.calls + 1
    `;
  } catch (error) {
    console.error("ai spend write", error);
    const store = memory(day);
    store.spent.set(provider, (store.spent.get(provider) ?? 0) + amount);
  }
}

/** Only for tests: forget what was counted in memory. */
export function resetSpendMemoryForTests(): void {
  delete globalRef.__srAiSpend__;
}
