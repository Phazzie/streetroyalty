import { getSql } from "../db.ts";
import { usageDay } from "./limits.ts";

/**
 * A dollar meter per paid AI service and day, shared by every server instance through
 * the database. Before a call the caller reserves the most that call could cost, in one
 * atomic, cap-checked update, so a burst of visitors can't all slip under the cap at
 * once. Afterwards it settles the reservation against what the call really cost.
 *
 * The meter fails closed: if the database can't be read or written, no reservation is
 * granted and the caller falls back to a cheaper service. A database outage never turns
 * the cap off.
 */

/** What a service has cost today, in millionths of a dollar. Null when the meter can't be read. */
export async function spentToday(provider: string, now = new Date()): Promise<number | null> {
  try {
    const sql = await getSql();
    const rows = await sql<{ micro_usd: string | number }>`
      select micro_usd from ai_spend where day = ${usageDay(now)} and provider = ${provider}
    `;
    return Number(rows[0]?.micro_usd ?? 0);
  } catch (error) {
    console.error("ai spend read", error);
    return null;
  }
}

/**
 * Holds `microUsd` of today's budget for one call, if today's spend is still under
 * `capMicro`. True when the hold was granted. A call that starts just under the cap may
 * finish a little over it; nothing starts once it is reached.
 */
export async function reserveSpend(
  provider: string,
  microUsd: number,
  capMicro: number,
  now = new Date(),
): Promise<boolean> {
  if (!(capMicro > 0)) return false;
  const amount = Math.max(0, Math.ceil(microUsd));
  try {
    const sql = await getSql();
    const rows = await sql<{ micro_usd: string | number }>`
      insert into ai_spend (day, provider, micro_usd, calls)
      values (${usageDay(now)}, ${provider}, ${amount}, 0)
      on conflict (day, provider) do update
        set micro_usd = ai_spend.micro_usd + ${amount}
        where ai_spend.micro_usd < ${capMicro}
      returning micro_usd
    `;
    return rows.length > 0;
  } catch (error) {
    console.error("ai spend reserve", error);
    return false;
  }
}

/**
 * Swaps a call's hold for what it really cost, and counts the call. Pass 0 as the
 * cost when the call never ran, to hand the hold back. If this write fails the hold
 * stays counted, which can only make the meter read high.
 */
export async function settleSpend(
  provider: string,
  reservedMicro: number,
  actualMicro: number,
  now = new Date(),
): Promise<void> {
  const reserved = Math.max(0, Math.ceil(reservedMicro));
  const actual = Math.max(0, Math.ceil(actualMicro));
  const ran = actual > 0 ? 1 : 0;
  try {
    const sql = await getSql();
    await sql`
      update ai_spend
        set micro_usd = greatest(0, micro_usd + ${actual - reserved}), calls = calls + ${ran}
        where day = ${usageDay(now)} and provider = ${provider}
    `;
  } catch (error) {
    console.error("ai spend settle", error);
  }
}
