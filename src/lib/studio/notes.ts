import { isUnauthorized } from "@/lib/ai/access";

/** What the studio tells the designer when something it asked the server for failed. */
export function studioErrorText(error: unknown): string {
  if (isUnauthorized(error)) return "Sign in to keep this. Your design stays right here while you do.";
  return error instanceof Error ? error.message : "That did not land.";
}
