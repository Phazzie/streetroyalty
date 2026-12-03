import { getSql } from "../db.ts";
import { visitorBucket } from "./guard.server.ts";

/**
 * Who a paid call is charged to today, for the per-person dollar share. Null when that
 * can't be worked out (the hashing secret is missing), and the caller then makes no paid
 * call: an unknown person never gets a fresh share.
 */
export function meterPerson(day: string, userId?: string): string | null {
  try {
    return visitorBucket(day, userId);
  } catch (error) {
    console.error("ai spend person", error);
    return null;
  }
}

/**
 * The sign-in email of an account, for the bigger-share list, only when the email has been
 * proven (signed in through Google or X). Anyone can type any address into the password
 * sign-up form, so an unproven email never earns a bigger share. Null for no account, the
 * shared dev id, an unproven email, or when it can't be read; the person then gets the
 * usual share.
 */
export async function accountEmail(userId?: string): Promise<string | null> {
  const id = userId?.trim();
  if (!id || id === "dev-user") return null;
  try {
    const sql = await getSql();
    const rows = await sql<{ email: string | null; verified: boolean | null }>`
      select email, "emailVerified" as verified from "user" where "id" = ${id}
    `;
    const row = rows[0];
    return row?.verified === true ? (row.email ?? null) : null;
  } catch (error) {
    console.error("ai spend email", error);
    return null;
  }
}
