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

/** The "Your store" page: look, pieces with prices, earnings and the rules. Owner only. */
export const getMyStore = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { myStore } = await import("./my-store.server.ts");
    return myStore(context.userId);
  });

/** Saves the owner's look. The server cleans it with the same menu the page shows. */
export const saveMyLook = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { look?: unknown }) => ({ look: input?.look }))
  .handler(async ({ data, context }) => {
    const { saveLook } = await import("./my-store.server.ts");
    return saveLook(context.userId, data.look);
  });

/** Claude styles the store from a sentence. A preview only; nothing is saved. */
export const describeMyStore = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { description?: unknown; current?: unknown }) => ({
    description: String(input?.description ?? "").slice(0, 600),
    current: input?.current,
  }))
  .handler(async ({ data, context }) => {
    const { describeStore } = await import("./my-store.server.ts");
    return describeStore(context.userId, data);
  });
