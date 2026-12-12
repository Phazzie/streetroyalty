import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import type { StudioKit } from "./studio-kit.ts";

/**
 * The signed-in designer's studio kit, for what the studio shows them. Takes no id from
 * the browser; the AI routes look the kit up again themselves.
 */
export const myStudioKit = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<StudioKit> => {
    const { studioKitFor } = await import("./studio-kit.server.ts");
    return studioKitFor(context.userId);
  });
