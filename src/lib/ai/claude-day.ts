import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import type { ClaudeDay } from "./claude-day-text.ts";

export type { ClaudeDay };

/** The caller's own Claude day, or null when they have no own pot. Takes no id from the browser. */
export const myClaudeDay = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<ClaudeDay | null> => {
    try {
      const { claudeDayFor } = await import("./own-pot.server.ts");
      return await claudeDayFor(context.userId);
    } catch (error) {
      console.error("ai claude day", error);
      return null;
    }
  });

/** The same figures, for an answer that has just settled. Null when they can't be read. */
export async function claudeDayOf(userId: string): Promise<ClaudeDay | null> {
  try {
    const { claudeDayFor } = await import("./own-pot.server.ts");
    return await claudeDayFor(userId);
  } catch (error) {
    console.error("ai claude day", error);
    return null;
  }
}

/** The field an answer carries, left off when this person has no own day to show. */
export async function claudeDayField(userId: string): Promise<{ claudeDay?: ClaudeDay }> {
  const claudeDay = await claudeDayOf(userId);
  return claudeDay ? { claudeDay } : {};
}
