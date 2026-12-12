import { getSql, type Sql } from "../db.ts";
import { accountMailReady } from "../auth/account-mail.server.ts";
import { isStudioAdmin } from "./admin.ts";

/**
 * The signed-in person's email, when they really own it; null otherwise. Owning it means
 * the account signed in through Google or X (the identity provider vouched for the email),
 * or the email was confirmed by a link we sent. A password account nobody confirmed proves
 * nothing: anyone can type someone else's email into the sign-up form. Before mail was on,
 * nothing ever marked a password account confirmed except linking Google or X to it, so
 * the confirmed flag means the same thing.
 *
 * Until mail is set up nobody can confirm an email, so the account's email counts as
 * theirs, as it always has. Sign-up refuses an email that already has an account.
 */
export async function ownedEmail(userId: string, sql?: Sql): Promise<string | null> {
  const db = sql ?? (await getSql());
  const rows = await db<{ email: string | null; verified: unknown; vouched: number }>`
    select u.email, u."emailVerified" as verified,
      (select count(*) from account a
        where a."userId" = u.id and a."providerId" <> 'credential') as vouched
    from "user" u where u.id = ${userId}
  `;
  const row = rows[0];
  if (!row?.email) return null;
  const verified = row.verified === true || row.verified === "t" || row.verified === "true";
  return verified || Number(row.vouched) > 0 || !accountMailReady() ? row.email : null;
}

/**
 * True when this signed-in person runs the shop: their email is in STUDIO_ADMIN_EMAILS,
 * and they really own it (ownedEmail). Until mail is set up the list alone decides, so a
 * shop owner who signed up with a password is not locked out of their own shop.
 */
export async function runsShop(userId: string, sql?: Sql): Promise<boolean> {
  const email = await ownedEmail(userId, sql);
  return email !== null && isStudioAdmin(email, process.env.STUDIO_ADMIN_EMAILS);
}
