import { getSql, type Sql } from "../db.ts";
import { accountMailReady } from "../auth/account-mail.server.ts";
import { isStudioAdmin } from "./admin.ts";

/**
 * Accounts made before this moment keep counting for the shop's own lists (admins, house
 * designers) without a confirmed email, but only while account mail is off. Before then
 * nothing could confirm a password account, so the shop's owner and Cheyenne may still be
 * unconfirmed. It is in the past on purpose: a cutoff still ahead would let anyone sign up
 * with an unclaimed listed email until it passed. Delete this once both have confirmed.
 */
export const GRANDFATHER_CUTOFF = "2026-12-12T00:00:00Z";

/**
 * The account's email when it is proven: `"emailVerified"` is true (a link we sent was
 * opened, or the Grok gate vouched for it). Nothing else counts, not a linked Google or X
 * account and not mail being off: anyone can type someone else's email into the sign-up
 * form. Null for no account or an unproven email. This is the only place the flag is read
 * for a rights decision.
 *
 * `grandfather: true`, for the shop's own lists only, also counts the email of an account
 * made before GRANDFATHER_CUTOFF while account mail is off. Nothing is written either way.
 * Throws when the account can't be read, so nothing is granted by accident.
 */
export async function provenEmail(
  userId: string,
  { sql, grandfather = false }: { sql?: Sql; grandfather?: boolean } = {},
): Promise<string | null> {
  const db = sql ?? (await getSql());
  const rows = await db<{ email: string | null; verified: unknown; early: unknown }>`
    select email, "emailVerified" as verified,
      "createdAt" < ${GRANDFATHER_CUTOFF}::timestamptz as early
    from "user" where id = ${userId}
  `;
  const row = rows[0];
  if (!row?.email) return null;
  if (yes(row.verified)) return row.email;
  return grandfather && yes(row.early) && !accountMailReady() ? row.email : null;
}

function yes(value: unknown): boolean {
  return value === true || value === "t" || value === "true";
}

/**
 * True when this signed-in person runs the shop: their email is in STUDIO_ADMIN_EMAILS
 * and proven (provenEmail, with the grandfather for accounts made before the cutoff).
 * The only admin decision; every admin door asks this.
 */
export async function runsShop(userId: string, sql?: Sql): Promise<boolean> {
  const email = await provenEmail(userId, { sql, grandfather: true });
  return email !== null && isStudioAdmin(email, process.env.STUDIO_ADMIN_EMAILS);
}
