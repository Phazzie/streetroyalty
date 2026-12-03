import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";

/** The signed-in designer's earnings: owed from paid orders, never paid out yet. */
export const myEarnings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { earningsFor } = await import("./stores.server.ts");
    return earningsFor(context.userId);
  });

/** The designer sets their own price for one of their pieces. Refused below the floor. */
export const setMyPiecePrice = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { designId?: unknown; priceCents?: unknown }) => ({
    designId: String(input?.designId ?? "").slice(0, 80),
    priceCents: Number(input?.priceCents),
  }))
  .handler(async ({ data, context }) => {
    const { setPiecePrice } = await import("./stores.server.ts");
    return setPiecePrice(context.userId, data.designId, data.priceCents);
  });
