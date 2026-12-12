import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import { FALLBACK, withPublicErrors } from "../errors.ts";

/**
 * "Clean it up" for signed-in designers, in two steps. First Claude looks at a small
 * preview and the facts the browser measured, and says what it will do. Then the
 * picture, sized for those steps, goes to the picture service. Both are counted before
 * anything is spent.
 */
export const lookAtArt = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { preview?: unknown; facts?: unknown } | undefined) => ({
    preview: input?.preview,
    facts: input?.facts,
  }))
  .handler(async ({ data, context }) => {
    return withPublicErrors("cleanup", FALLBACK.cleanup, async () => {
      const { lookAtPicture } = await import("./cleanup.server.ts");
      return lookAtPicture(context.userId, data);
    });
  });

export const cleanUpArt = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { image?: unknown; steps?: unknown } | undefined) => ({
    image: input?.image,
    steps: input?.steps,
  }))
  .handler(async ({ data, context }) => {
    return withPublicErrors("cleanup", FALLBACK.cleanup, async () => {
      const { cleanUpPicture } = await import("./cleanup.server.ts");
      return cleanUpPicture(context.userId, data);
    });
  });

/** One part of a cleaned-up picture too big to come back in one answer. */
export const cleanUpArtPart = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { id?: unknown; index?: unknown } | undefined) => ({ id: input?.id, index: input?.index }))
  .handler(async ({ data, context }) => {
    return withPublicErrors("cleanup", FALLBACK.cleanup, async () => {
      const { cleanUpPart } = await import("./cleanup.server.ts");
      return cleanUpPart(context.userId, data);
    });
  });
