import { getSql } from "../db.ts";
import { usageDay } from "./limits.ts";

/**
 * A dollar meter per paid AI service and day, shared by every server instance through
 * the database. Before a call the caller reserves the most that call could cost, in one
 * atomic, cap-checked update, so a burst of visitors can't all slip under the cap at
 * once. Afterwards it settles the reservation against what the call really cost.
 *
 * Each person also has their own share of the day, so one or two heavy designers can't
 * spend the whole site's budget and leave everyone else without. A person's share is a
 * row in the same table, named after the service and the person's daily bucket (a
 * salted hash that changes every day, the same one the call counters use), so no
 * account id is stored.
 *
 * The meter fails closed: if the database can't be read or written, no reservation is
 * granted and the caller falls back to a cheaper service. A database outage never turns
 * the cap off.
 */

/** One person's share of a service's day: who they are today, and the most they may spend. */
export type PersonShare = { who: string; capMicro: number };

/** The meter row that holds one person's spend on one service. */
export function personMeter(provider: string, who: string): string {
  return `${provider}:${who}`;
}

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

type Sql = Awaited<ReturnType<typeof getSql>>;

/** Adds `amount` to one meter row if it is still under `capMicro`. True when it was added. */
async function hold(sql: Sql, day: string, meter: string, amount: number, capMicro: number): Promise<boolean> {
  const rows = await sql<{ micro_usd: string | number }>`
    insert into ai_spend (day, provider, micro_usd, calls)
    values (${day}, ${meter}, ${amount}, 0)
    on conflict (day, provider) do update
      set micro_usd = ai_spend.micro_usd + ${amount}
      where ai_spend.micro_usd < ${capMicro}
    returning micro_usd
  `;
  return rows.length > 0;
}

/** Moves one meter row by `delta` (never below zero), and counts a call when `ran` is 1. */
async function adjust(sql: Sql, day: string, meter: string, delta: number, ran: number): Promise<void> {
  await sql`
    update ai_spend
      set micro_usd = greatest(0, micro_usd + ${delta}), calls = calls + ${ran}
      where day = ${day} and provider = ${meter}
  `;
}

/**
 * Holds `microUsd` of today's budget for one call, if today's spend is still under
 * `capMicro`, and, when a person is named, their own spend is still under their share.
 * True when the hold was granted. A call that starts just under a cap may finish a
 * little over it; nothing starts once it is reached.
 */
export async function reserveSpend(
  provider: string,
  microUsd: number,
  capMicro: number,
  now = new Date(),
  person?: PersonShare,
): Promise<boolean> {
  if (!(capMicro > 0)) return false;
  if (person && !(person.capMicro > 0 && person.who)) return false;
  const amount = Math.max(0, Math.ceil(microUsd));
  const day = usageDay(now);
  let personHeld = false;
  try {
    const sql = await getSql();
    if (person) {
      personHeld = await hold(sql, day, personMeter(provider, person.who), amount, person.capMicro);
      if (!personHeld) return false;
    }
    if (await hold(sql, day, provider, amount, capMicro)) return true;
    // The site's day is spent: hand the person's hold back, since nothing will run.
    if (person) await adjust(sql, day, personMeter(provider, person.who), -amount, 0);
    return false;
  } catch (error) {
    console.error("ai spend reserve", error);
    if (person && personHeld) {
      // Best effort. If this fails too, the person's meter reads high, never low.
      try {
        await adjust(await getSql(), day, personMeter(provider, person.who), -amount, 0);
      } catch {
        /* reads high */
      }
    }
    return false;
  }
}

/**
 * Swaps a call's hold for what it really cost, and counts the call. Pass 0 as the
 * cost when the call never ran, to hand the hold back. Pass the same `who` the hold was
 * made for, so the person's share is settled too. If this write fails the hold stays
 * counted, which can only make the meter read high.
 */
export async function settleSpend(
  provider: string,
  reservedMicro: number,
  actualMicro: number,
  now = new Date(),
  who?: string,
): Promise<void> {
  const reserved = Math.max(0, Math.ceil(reservedMicro));
  const actual = Math.max(0, Math.ceil(actualMicro));
  const ran = actual > 0 ? 1 : 0;
  const day = usageDay(now);
  try {
    const sql = await getSql();
    await adjust(sql, day, provider, actual - reserved, ran);
    if (who) await adjust(sql, day, personMeter(provider, who), actual - reserved, ran);
  } catch (error) {
    console.error("ai spend settle", error);
  }
}
