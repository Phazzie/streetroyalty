import { savedBudgetFor } from "./budgets.server.ts";
import { ownPotFor, ownPotForEmail, parsePersonBudgets, type PersonBudgets } from "./claude-cost.ts";
import { accountEmail } from "./person.server.ts";

/**
 * Who has an own Claude pot: a proven account whose email AI_CLAUDE_BUDGETS gives more than
 * the usual share. The Claude call, the daily ask counts and (later) the meter all ask here,
 * so they can't disagree. Don't import claude.server.ts or guard.server.ts here: both load
 * this file.
 */

/** True when the setting gives anybody a pot, so nobody else's account needs reading. */
function anyPots(env: Record<string, string | undefined>): boolean {
  for (const micro of parsePersonBudgets(env.AI_CLAUDE_BUDGETS).values()) if (ownPotFor(micro, env) > 0) return true;
  return false;
}

/**
 * One account's own pot in millionths of a dollar; 0 for none. Signed-out visitors, the
 * shared dev id and days with no pot in the setting read nothing. Throws when the account
 * can't be read, and each caller says what that means.
 */
export async function ownPotOf(userId?: string, env: Record<string, string | undefined> = process.env): Promise<number> {
  const id = userId?.trim();
  if (!id || id === "dev-user" || !anyPots(env)) return 0;
  return ownPotForEmail(await accountEmail(id), env);
}

/** What a Claude call needs to know about its person: the proven email, any page budget, and the own pot. */
export type ClaudeBudget = { email: string | null; saved: PersonBudgets; potMicro: number };

/** The same rule, with the page budget the call's cap also needs. Throws when either can't be read. */
export async function claudeBudgetOf(userId?: string, env: Record<string, string | undefined> = process.env): Promise<ClaudeBudget> {
  const email = await accountEmail(userId);
  return { email, saved: await savedBudgetFor(email), potMicro: ownPotForEmail(email, env) };
}
