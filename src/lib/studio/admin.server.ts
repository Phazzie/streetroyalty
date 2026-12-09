import { getSql, type Sql } from "../db.ts";
import { isStudioAdmin } from "./admin.ts";

/**
 * True when this signed-in person runs the shop: their email is in STUDIO_ADMIN_EMAILS,
 * and they really own it. Owning it means the email was confirmed, or the account was made
 * by Google or X rather than a password. A password account nobody confirmed proves nothing:
 * anyone can type the owner's email into the sign-up form.
 */
export async function runsShop(userId: string, sql?: Sql): Promise<boolean> {
  const db = sql ?? (await getSql());
  const rows = await db<{ email: string | null; verified: unknown; passwords: number }>`
    select u.email, u."emailVerified" as verified,
      (select count(*) from account a where a."userId" = u.id and a."providerId" = 'credential') as passwords
    from "user" u where u.id = ${userId}
  `;
  const row = rows[0];
  if (!row || !isStudioAdmin(row.email, process.env.STUDIO_ADMIN_EMAILS)) return false;
  const verified = row.verified === true || row.verified === "t" || row.verified === "true";
  return verified || Number(row.passwords) === 0;
}
