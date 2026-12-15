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
