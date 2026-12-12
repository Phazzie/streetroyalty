import { getSql } from "../db.ts";
import { isStudioAdmin } from "../studio/admin.ts";
import { runsShop } from "../studio/admin.server.ts";
import { houseDesigners } from "../studio/studio-kit.server.ts";
import { personMeter, spentToday } from "./budget.server.ts";
import {
  DEFAULT_BIGGER_SHARE_EMAILS,
  budgetEmail,
  dailyCapMicroUsd,
  namedBudgetFor,
  parsePersonBudgets,
  personCapForEmail,
  personDailyCapMicroUsd,
  type PersonBudgets,
} from "./claude-cost.ts";
import { meterPerson } from "./person.server.ts";
import { usageDay } from "./limits.ts";
import { AI_BUDGETS_ONLY, VOUCH_LISTED, type AiBudgetBoard, type AiBudgetRow } from "./budgets.ts";

/** The meter name claude.server.ts charges under (CLAUDE_PROVIDER), kept here so the two files don't import each other. */
const CLAUDE_PROVIDER = "claude";

/**
 * The budget saved on the AI budgets page for one email, as a map namedBudgetFor reads.
 * Empty when there is none. Throws when the table can't be read, so a saved limit (even $0)
 * is never skipped by falling back to a bigger setting.
 */
export async function savedBudgetFor(email: string | null | undefined): Promise<PersonBudgets> {
  const address = budgetEmail(email);
  if (!address) return new Map();
  const sql = await getSql();
  const rows = await sql<{ micro_usd: string | number }>`select micro_usd from ai_budgets where email = ${address}`;
  return rows[0] ? new Map([[address, Number(rows[0].micro_usd)]]) : new Map();
}

/**
 * The board after a change that has already been written. If only the re-read fails, the
 * change still stands, so the page is told "saved, refresh to see it" rather than "failed".
 */
async function boardAfterChange(userId: string): Promise<AiBudgetBoard | null> {
  try {
    return await listAiBudgets(userId);
  } catch (error) {
    console.error("ai budget board after change", error);
    return null;
  }
}

async function assertRunsShop(userId: string): Promise<void> {
  if (!(await runsShop(userId))) throw new Error(AI_BUDGETS_ONLY);
}

const toUsd = (micro: number) => Math.round(micro / 10_000) / 100;

async function accountState(email: string): Promise<AiBudgetRow["account"]> {
  const sql = await getSql();
  const rows = await sql<{ verified: boolean | null }>`
    select "emailVerified" as verified from "user" where lower(email) = ${email}
  `;
  if (rows.length === 0) return "none";
  return rows.some((row) => row.verified === true) ? "proven" : "unproven";
}

/** What a person with this email has spent on Claude today, across their proven accounts. */
async function spentByEmail(email: string, now: Date): Promise<number | null> {
  const sql = await getSql();
  const users = await sql<{ id: string }>`
    select id from "user" where lower(email) = ${email} and "emailVerified" = true
  `;
  let total = 0;
  for (const user of users) {
    const who = meterPerson(usageDay(now), user.id);
    if (!who) return null;
    const spent = await spentToday(personMeter(CLAUDE_PROVIDER, who), now);
    if (spent == null) return null;
    total += spent;
  }
  return total;
}

export async function listAiBudgets(userId: string, now = new Date()): Promise<AiBudgetBoard> {
  await assertRunsShop(userId);
  const sql = await getSql();
  const env = process.env;
  const saved = new Map<string, number>();
  for (const row of await sql<{ email: string; micro_usd: string | number }>`select email, micro_usd from ai_budgets`) {
    saved.set(row.email, Number(row.micro_usd));
  }
  const emails = new Set<string>([
    ...saved.keys(),
    ...parsePersonBudgets(env.AI_CLAUDE_BUDGETS).keys(),
    ...(env.AI_CLAUDE_BIGGER_SHARE_EMAILS ?? DEFAULT_BIGGER_SHARE_EMAILS).split(",").map(budgetEmail).filter(Boolean),
  ]);
  const people: AiBudgetRow[] = [];
  for (const email of [...emails].sort()) {
    const named = namedBudgetFor(email, env, saved);
    if (!named) continue;
    const spent = await spentByEmail(email, now);
    people.push({
      email,
      dailyUsd: toUsd(named.micro),
      source: named.source,
      allowedUsd: toUsd(personCapForEmail(email, env, saved)),
      spentTodayUsd: spent == null ? null : toUsd(spent),
      account: await accountState(email),
    });
  }
  return {
    siteDailyUsd: toUsd(dailyCapMicroUsd(env)),
    usualUsd: toUsd(personDailyCapMicroUsd(env)),
    people,
  };
}

/** Sets one person's daily Claude budget from the page. */
export async function saveAiBudget(userId: string, email: string, dailyUsd: number): Promise<AiBudgetBoard | null> {
  await assertRunsShop(userId);
  const address = budgetEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) throw new Error("That doesn't look like an email address.");
  if (!Number.isFinite(dailyUsd) || dailyUsd < 0 || dailyUsd > 10_000) {
    throw new Error("A daily budget is between $0 and $10,000.");
  }
  const micro = Math.floor(dailyUsd * 1_000_000);
  const sql = await getSql();
  await sql`
    insert into ai_budgets (email, micro_usd) values (${address}, ${micro})
    on conflict (email) do update set micro_usd = excluded.micro_usd, updated_at = now()
  `;
  return boardAfterChange(userId);
}

/** Takes a page budget away. A budget in the AI_CLAUDE_BUDGETS setting then applies again. */
export async function removeAiBudget(userId: string, email: string): Promise<AiBudgetBoard | null> {
  await assertRunsShop(userId);
  const sql = await getSql();
  await sql`delete from ai_budgets where email = ${budgetEmail(email)}`;
  return boardAfterChange(userId);
}

/**
 * A shop admin vouches that the account using this email really is that person, which
 * proves the email the way a confirmation email would. For someone who signed up with a
 * password before the site could send mail. Only an account that already exists is touched.
 * Never for an email on the admin or house designer list: those grant rights, so they prove
 * themselves (the Grok gate, or the emailed link once account mail is on).
 */
export async function vouchForEmail(userId: string, email: string): Promise<AiBudgetBoard | null> {
  await assertRunsShop(userId);
  const address = budgetEmail(email);
  if (isStudioAdmin(address, process.env.STUDIO_ADMIN_EMAILS) || houseDesigners().has(address)) {
    throw new Error(VOUCH_LISTED);
  }
  const sql = await getSql();
  const rows = await sql<{ id: string }>`
    update "user" set "emailVerified" = true, "updatedAt" = now()
    where lower(email) = ${address} and "emailVerified" is not true
    returning id
  `;
  console.info("ai budget vouched", { accounts: rows.length });
  return boardAfterChange(userId);
}
