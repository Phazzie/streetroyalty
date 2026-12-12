import { isUnauthorized } from "@/lib/ai/access";

const TOO_BIG =
  "That was too big to send in one go. Shrink the biggest picture (Clean it up can make it smaller), or take one off, then save again.";
const DROPPED = "The connection dropped before it got through. Check your signal and try again. Your design is still here.";
const TOO_LONG = "That took too long and stopped. Try again in a moment. Your design is still here.";
const NOT_THROUGH = "That didn't go through. Try again in a moment. Your design is still here.";

/** Words that only ever come from Vercel or a browser, never from our own sentences. */
const TOO_BIG_SIGNS = ["Request Entity Too Large", "Payload Too Large", "FUNCTION_PAYLOAD_TOO_LARGE"];
const DROPPED_SIGNS = ["Failed to fetch", "Load failed", "NetworkError"];
const TOO_LONG_SIGNS = ["FUNCTION_INVOCATION_TIMEOUT", "Gateway Timeout", "Gateway Time-out"];

/**
 * What the studio tells the designer when something it asked the server for failed.
 * Vercel's own pages and the browser's network errors become one plain sentence each;
 * our server's sentences are already written for people and pass through. A missing
 * answer (an empty message or none at all) is the plain "didn't go through".
 */
export function studioErrorText(error: unknown): string {
  if (isUnauthorized(error)) return "Sign in to keep this. Your design stays right here while you do.";
  if (!(error instanceof Error)) return NOT_THROUGH;
  const { name, message } = error;
  const has = (signs: string[]) => signs.some((sign) => message.includes(sign));
  if (has(TOO_BIG_SIGNS)) return TOO_BIG;
  if (name === "TypeError" && has(DROPPED_SIGNS)) return DROPPED;
  if (name === "AbortError" || name === "TimeoutError" || has(TOO_LONG_SIGNS)) return TOO_LONG;
  if (message.trimStart().startsWith("<") || message.length > 240 || !message.trim()) return NOT_THROUGH;
  // Our own sentences end like sentences. Anything else ("Invariant failed: ...", "socket
  // hang up") came from a library or the platform and means nothing to a designer.
  if (!/[.!?]["')]?$/.test(message.trim())) return NOT_THROUGH;
  return message;
}
