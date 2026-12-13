import { createHash } from "node:crypto";
import { getRequest } from "@tanstack/react-start/server";
import { getSql } from "../db.ts";
import {
  clientAddress,
  judgeSpend,
  readLimits,
  usageDay,
  type AiKind,
  type SpendVerdict,
} from "./limits.ts";
import { usageSalt } from "./salt.ts";

/**
 * Counts every paid generation against a per-visitor and a whole-site daily
 * cap before the request goes to xAI, so a public page cannot drain the key.
 * Counters live in Postgres. If the database cannot be reached the count falls
 * back to this process's memory rather than switching the caps off.
 */

type Memory = { day: string; counts: Map<string, number>; sweptDay: string };

const globalRef = globalThis as typeof globalThis & { __srAiUsage__?: Memory };

function memory(day: string): Memory {
  const current = globalRef.__srAiUsage__;
  if (current && current.day === day) return current;
  const fresh: Memory = { day, counts: new Map(), sweptDay: current?.sweptDay ?? "" };
  globalRef.__srAiUsage__ = fresh;
  return fresh;
}

/**
 * A signed-in account. Blank is not an account, and neither is the shared dev id
 * everyone receives when auth is off, so those calls stay on the address cap.
 */
function accountId(userId?: string): string | null {
  const id = userId?.trim();
  if (!id || id === "dev-user") return null;
  return id;
}

/**
 * Who a call is for today: a salted hash of the account, or of the address when there is
 * no account. It changes every day, so nobody can be followed from one day to the next.
 * The dollar meters use it to give each person their own share of a day's AI budget.
 */
export function visitorBucket(day: string, userId?: string): string {
  // The day is part of the hash, so the same person cannot be followed from one day to the next.
  const salt = usageSalt();
  const account = accountId(userId);
  if (account) {
    return `u:${createHash("sha256").update(`${salt}|${day}|user|${account}`).digest("hex").slice(0, 24)}`;
  }
  let address = "unknown";
  try {
    address = clientAddress(getRequest().headers);
  } catch {
    address = "unknown";
  }
  return `v:${createHash("sha256").update(`${salt}|${day}|${address}`).digest("hex").slice(0, 24)}`;
}

async function bump(day: string, bucket: string, kind: string, seed = 0): Promise<number> {
  const sql = await getSql();
  const rows = await sql<{ count: number }>`
    insert into ai_usage (day, bucket, kind, count) values (${day}, ${bucket}, ${kind}, ${1 + seed})
    on conflict (day, bucket, kind) do update set count = ai_usage.count + 1
    returning count
  `;
  return Number(rows[0]?.count ?? 1);
}

async function readCount(day: string, bucket: string, kind: string): Promise<number> {
  const sql = await getSql();
  const rows = await sql<{ count: number }>`
    select count from ai_usage where day = ${day} and bucket = ${bucket} and kind = ${kind}
  `;
  return Number(rows[0]?.count ?? 0);
}

function bumpMemory(day: string, bucket: string, kind: string): number {
  const store = memory(day);
  const key = `${bucket}|${kind}`;
  const next = (store.counts.get(key) ?? 0) + 1;
  store.counts.set(key, next);
  return next;
}

async function sweep(day: string) {
  const store = memory(day);
  if (store.sweptDay === day) return;
  store.sweptDay = day;
  const cutoff = usageDay(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
  try {
    const sql = await getSql();
    await sql`delete from ai_usage where day < ${cutoff}`;
  } catch (error) {
    console.error("ai usage sweep", error);
  }
  try {
    const sql = await getSql();
    // Person meters are named service:who. claude:open is the shared pot, so it stays.
    await sql`delete from ai_spend where day < ${cutoff} and position(':' in provider) > 0 and provider <> 'claude:open'`;
  } catch (error) {
    console.error("ai spend sweep", error);
    // A later counted request today should try the delete again.
    if (store.sweptDay === day) store.sweptDay = "";
  }
}

/**
 * True when this text ask isn't counted at all: the account has an own Claude pot, so its
 * dollars are the limit (Claude's from the pot, then Grok's usual share), not the count.
 * Only while both text caps are above 0, so a cap of 0 still switches text off. Signed-out
 * visitors and the dev id read nothing. A pot that can't be read means counting as usual.
 */
async function uncounted(kind: AiKind, userId?: string): Promise<boolean> {
  if (kind !== "text" || !accountId(userId)) return false;
  const cap = readLimits(process.env).text;
  if (!(cap.visitor > 0 && cap.global > 0)) return false;
  try {
    // Loaded here: own-pot.server.ts reaches this file through person.server.ts.
    const { ownPotOf } = await import("./own-pot.server.ts");
    return (await ownPotOf(userId)) > 0;
  } catch (error) {
    console.error("ai own pot", error);
    return false;
  }
}

/** Records one generation. A refusal means the request must not be sent to xAI. */
export async function spend(kind: AiKind, userId?: string, at?: Date): Promise<SpendVerdict> {
  if (await uncounted(kind, userId)) return { ok: true };
  return count(kind, readLimits(process.env)[kind], userId, { at });
}

/**
 * The same daily counting for anything else worth bounding, such as starting a checkout.
 * Pass the verified account when the caller is signed in so a new address does not
 * open a fresh allowance. With no account the address is the bucket, as before.
 */
export type CountOptions = {
  onStoreError?: "memory" | "closed";
  /** When the use is counted, which picks the day. Pass the same moment to `giveBack`. */
  at?: Date;
};

export async function count(
  kind: string,
  cap: { visitor: number; global: number },
  userId?: string,
  options?: CountOptions,
): Promise<SpendVerdict> {
  const day = usageDay(options?.at ?? new Date());
  const account = accountId(userId);
  const addressBucket = visitorBucket(day);
  const bucket = account ? visitorBucket(day, userId) : addressBucket;
  try {
    // The first signed-in call keeps whatever this address already used today.
    const seed = account ? await readCount(day, addressBucket, kind) : 0;
    const visitor = await bump(day, bucket, kind, seed);
    const first = judgeSpend({ visitor, global: null }, cap);
    if (!first.ok) return first;
    const global = await bump(day, "global", kind);
    void sweep(day);
    return judgeSpend({ visitor, global }, cap);
  } catch (error) {
    console.error("ai usage", error);
    if (options?.onStoreError === "closed") return { ok: false, reason: "global" };
    const visitor = bumpMemory(day, bucket, kind);
    const first = judgeSpend({ visitor, global: null }, cap);
    if (!first.ok) return first;
    return judgeSpend({ visitor, global: bumpMemory(day, "global", kind) }, cap);
  }
}

export type Admission = "ok" | "limit" | "unavailable";

/** Text runs on Claude or Grok; pictures and video only on xAI. */
export function providerReady(kind: AiKind): boolean {
  const xai = Boolean(process.env.XAI_API_KEY?.trim());
  if (kind === "text") return xai || Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  return xai;
}

/**
 * The gate in front of a paid call. Call it only after the request itself has
 * been checked, so a malformed request cannot use up the day's allowance.
 * With no key for that kind nothing is counted, because nothing will be spent.
 */
export async function admit(kind: AiKind, userId?: string, at?: Date): Promise<Admission> {
  if (!providerReady(kind)) return "unavailable";
  return (await spend(kind, userId, at)).ok ? "ok" : "limit";
}

/**
 * Hands back one use counted by `spend` when the call ended with no answer and nothing
 * was billed. At most ten a day per person, so a run of refused calls can't go on free.
 * `at` is the moment the use was counted, so a call that runs past midnight gives back
 * to the day it was counted on. Never below 0, and never throws.
 */
export async function giveBack(kind: AiKind, userId?: string, at: Date = new Date()): Promise<void> {
  try {
    // An own pot's asks were never counted, so there is nothing to give, and no give-back is used.
    if (await uncounted(kind, userId)) return;
    if (!(await count("give-back", { visitor: 10, global: 1_000_000 }, userId)).ok) {
      console.warn("ai give back", "daily cap");
      return;
    }
    const day = usageDay(at);
    const bucket = accountId(userId) ? visitorBucket(day, userId) : visitorBucket(day);
    // The site's count comes down only if this visitor's did: nothing counted, nothing to give.
    try {
      const sql = await getSql();
      for (const who of [bucket, "global"]) {
        const rows = await sql<{ count: number }>`
          update ai_usage set count = greatest(0, count - 1)
          where day = ${day} and bucket = ${who} and kind = ${kind} and count > 0
          returning count
        `;
        if (rows.length === 0) break;
      }
    } catch (error) {
      console.error("ai give back", error);
      // Memory keeps only today; a use counted on a day already gone has nothing left to give.
      const store = globalRef.__srAiUsage__;
      if (!store || store.day !== day) return;
      for (const who of [bucket, "global"]) {
        const key = `${who}|${kind}`;
        const now = store.counts.get(key) ?? 0;
        if (now <= 0) break;
        store.counts.set(key, now - 1);
      }
    }
  } catch (error) {
    console.error("ai give back", error);
  }
}

/** How many of a kind this visitor has left today. Reads only; spends nothing. */
export async function remaining(kind: AiKind, userId?: string): Promise<number> {
  const cap = readLimits(process.env)[kind];
  const day = usageDay(new Date());
  const bucket = accountId(userId) ? visitorBucket(day, userId) : visitorBucket(day);
  let used = 0;
  try {
    used = await readCount(day, bucket, kind);
  } catch {
    used = memory(day).counts.get(`${bucket}|${kind}`) ?? 0;
  }
  return Math.max(0, cap.visitor - used);
}
