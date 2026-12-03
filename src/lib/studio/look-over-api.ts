import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";

/**
 * Claude looks over a signed-in designer's piece before it goes up: what will print or
 * read badly, and the store listing. One of the day's text asks.
 */
export const lookOver = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { pictures?: unknown; facts?: unknown } | undefined) => ({
    pictures: input?.pictures,
    facts: input?.facts,
  }))
  .handler(async ({ data, context }) => {
    const { lookOverPiece } = await import("./look-over.server.ts");
    return lookOverPiece(context.userId, data);
  });
