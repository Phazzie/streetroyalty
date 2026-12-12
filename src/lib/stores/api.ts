import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";
import type { KitFields, KitSaveInput } from "./my-store.server.ts";

/** About a 150 KB logo with the rest of a brand around it. */
export const KIT_SAVE_MAX_CHARS = 260_000;
const KIT_FIELDS = [
  "extra",
  "garmentColors",
  "typeBody",
  "tagline",
  "avoidWords",
  "markSpots",
  "front",
] as const satisfies readonly (keyof KitFields)[];

/** Shapes a brand save without judging it (saveKit does that), and refuses one too big to be real. */
export function kitSaveInput(sent: KitSaveInput): KitSaveInput {
  // Typed for the editor; anything at all may arrive.
  const input: unknown = sent;
  let size = Infinity;
  try {
    size = JSON.stringify(input ?? null).length;
  } catch {
    // Not JSON at all; refused below.
  }
  if (!(size <= KIT_SAVE_MAX_CHARS)) {
    throw new Error("That's too much to save at once. Try a smaller logo.");
  }
  const raw = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const kit = raw.kit && typeof raw.kit === "object" ? (raw.kit as Record<string, unknown>) : {};
  const fields: KitFields = {};
  // Only the fields sent, so one left out keeps its value.
  for (const name of KIT_FIELDS) if (Object.hasOwn(kit, name)) fields[name] = kit[name];
  return { look: raw.look, kit: fields };
}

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

/** Saves the owner's look and brand kit together. The server keeps picks to real colours and spots. */
export const saveMyKit = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(kitSaveInput)
  .handler(async ({ data, context }) => {
    const { saveKit } = await import("./my-store.server.ts");
    return saveKit(context.userId, data);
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
