import type { ClaudeDay } from "./claude-day-text.ts";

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
