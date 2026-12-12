import { isNotFound, isRedirect } from "@tanstack/react-router";
import { isUnauthorized } from "./ai/access.ts";

/**
 * Text people read when something fails. A `PublicError`'s message is written for a shopper
 * or designer and may be shown as it is. Anything else (Printful's or Stripe's words, a
 * database error, a config note) is logged and the person reads a plain fallback instead.
 *
 * This file is shared with the browser, so it names other error classes by `name` rather
 * than importing their server-only modules.
 */
export class PublicError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "PublicError";
    this.status = status;
  }
}

export const PRINTER_BUSY = "The printer is busy right now. Try again in a minute.";
export const PAYMENTS_BUSY = "Payments are busy right now. Try again in a minute.";

/** What each shopper and designer server function says when it fails for a reason nobody wrote for them. */
export const FALLBACK = {
  piece: "This piece didn't load. Try again in a minute.",
  bag: "Your bag didn't update. Try again in a minute.",
  shipping: "We couldn't get shipping prices just now. Try again in a minute.",
  checkout: "Checkout didn't start, and nothing was charged. Try again in a minute.",
  practicePay: "The practice payment didn't go through. Try again.",
  stripeReturn: "We couldn't check your payment just now. This page will update when it lands.",
  orders: "Could not load your orders. Try again in a minute.",
  photos: "The photo didn't come back. Try again in a minute.",
  cleanup: "That picture could not be cleaned up. Try again in a minute.",
} as const;

/** A shipping quote Printful refused as a bad request: the address is the only thing the shopper sent. */
export const SHIP_TO_REFUSED =
  "The printer can't ship to that address. Check the street, city, state and ZIP.";

type Described = { name?: unknown; status?: unknown; code?: unknown; message?: unknown };

function described(error: unknown): Described {
  return error && typeof error === "object" ? (error as Described) : {};
}

function statusOf(error: unknown): number | undefined {
  const status = described(error).status;
  return typeof status === "number" ? status : undefined;
}

/** A Printful or Stripe error, told apart by name so this file stays safe for the browser. */
function outsideCall(error: unknown): "printer" | "payments" | null {
  const name = described(error).name;
  if (name === "PodError" || name === "CatalogReadError") return "printer";
  if (name === "StripeError") return "payments";
  return null;
}

export function isPublicError(error: unknown): error is PublicError {
  return error instanceof PublicError || described(error).name === "PublicError";
}

/**
 * The sentence a person reads for `error`: a `PublicError`'s own words, the busy sentence for
 * a 429 from Printful or Stripe, else `fallback`. Anything that is not a `PublicError` is
 * logged once under `where`: name, status, code and a short reason. Printful and Stripe repeat
 * what was sent to them (an address, an email) in their messages, so theirs is cut to the words
 * before the first colon.
 */
export function publicText(error: unknown, fallback: string, where: string): string {
  if (isPublicError(error)) return error.message;
  const { name, code, message } = described(error);
  const from = outsideCall(error);
  const said = typeof message === "string" ? message : String(error);
  console.error(`[${where}]`, {
    name: typeof name === "string" ? name : typeof error,
    status: statusOf(error),
    code: typeof code === "string" || typeof code === "number" ? code : undefined,
    reason: (from ? (said.split(/[:\n]/)[0] ?? "") : said).trim().slice(0, from ? 80 : 200),
  });
  if (from && statusOf(error) === 429) return from === "printer" ? PRINTER_BUSY : PAYMENTS_BUSY;
  // A timeout (ours is a 504, the platform's a TimeoutError or AbortError) gets the fallback,
  // which already says to try again.
  return fallback;
}

/** Errors the caller must see as they are: sign-in, cross-site refusals, and router redirects. */
function passesThrough(error: unknown): boolean {
  // Printful or Stripe turning the shop's key away is a 401 too, but it is no reason to sign the shopper in.
  if (outsideCall(error)) return false;
  return (
    isUnauthorized(error) ||
    described(error).name === "CrossSiteRequestError" ||
    isRedirect(error) ||
    isNotFound(error)
  );
}

/**
 * Runs a shopper or designer server function so whatever it throws reads as a plain sentence.
 * `map` may name a sentence for an error this function understands better than the fallback.
 */
export async function withPublicErrors<T>(
  where: string,
  fallback: string,
  run: () => Promise<T>,
  map?: (error: unknown) => string | null,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (passesThrough(error) || isPublicError(error)) throw error;
    const said = publicText(error, fallback, where);
    // Our own status, never the outside one: a 401 would read as "sign in", a 404 or a 200 as nonsense.
    throw new PublicError(map?.(error) ?? said, outsideCall(error) ? 503 : 500);
  }
}
