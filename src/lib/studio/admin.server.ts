import { getSql, type Sql } from "../db.ts";
import { accountMailReady } from "../auth/account-mail.server.ts";
import { isStudioAdmin } from "./admin.ts";

/**
 * True when this signed-in person runs the shop: their email is in STUDIO_ADMIN_EMAILS,
 * and they really own it. Owning it means the account signed in through Google or X (the
 * identity provider vouched for the email), or the email was confirmed by a link we sent.
 * A password account nobody confirmed proves nothing: anyone can type the owner's email
 * into the sign-up form. Before mail was on, nothing ever marked a password account
 * confirmed except linking Google or X to it, so the confirmed flag means the same thing.
 *
 * Until mail is set up nobody can confirm an email, so the list alone decides, as it always
 * has. Otherwise a shop owner who signed up with a password would be locked out of their
 * own shop. Sign-up refuses an email that already has an account, so this only matters for
 * a listed email nobody has signed up with yet.
 */
export async function runsShop(userId: string, sql?: Sql): Promise<boolean> {
  const db = sql ?? (await getSql());
  const rows = await db<{ email: string | null; verified: unknown; vouched: number }>`
    select u.email, u."emailVerified" as verified,
      (select count(*) from account a
        where a."userId" = u.id and a."providerId" <> 'credential') as vouched
    from "user" u where u.id = ${userId}
  `;
  const row = rows[0];
  if (!row || !isStudioAdmin(row.email, process.env.STUDIO_ADMIN_EMAILS)) return false;
  const verified = row.verified === true || row.verified === "t" || row.verified === "true";
  return verified || Number(row.vouched) > 0 || !accountMailReady();
}
