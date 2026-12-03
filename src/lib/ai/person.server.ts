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
