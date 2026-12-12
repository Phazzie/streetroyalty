import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "../auth/middleware.ts";

/** Every piece the studio can make, on shelves by kind, priced for shoppers. */
export const allPieces = createServerFn({ method: "GET" }).handler(async () => {
  const [{ listPieces }, { shelves }, { readMarkup }] = await Promise.all([
    import("../pod/catalog.server.ts"),
    import("../pod/piece-cards.ts"),
    import("../pod/index.ts"),
  ]);
  let summaries: Awaited<ReturnType<typeof listPieces>> = [];
  let complete = true;
  try {
    summaries = await listPieces();
  } catch (error) {
    // The house pieces still show if the catalog can't be read.
    console.error("all pieces", error);
    complete = false;
  }
  // The neck labels show on the cards in practice mode only; live mode checks them per piece.
  const list = shelves(summaries, readMarkup(process.env), { labels: process.env.POD_MODE?.trim().toLowerCase() === "sandbox" });
  return {
    shelves: list,
    count: list.reduce((sum, shelf) => sum + shelf.pieces.length, 0),
    /** False when only the house pieces came back because the catalog couldn't be read. */
    complete,
  };
});

async function requireAdmin(userId: string): Promise<void> {
  const { readStudioAccess } = await import("./orders.server.ts");
  if (!(await readStudioAccess(userId)).admin) throw new Error("Only a store admin can see this.");
}

/** For the owner: how the catalog stands and why each left-out piece is left out. */
export const catalogReport = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireAdmin(context.userId);
    const { catalogStatus } = await import("../pod/catalog.server.ts");
    return catalogStatus();
  });

/** For the owner: read Printful's catalog now instead of waiting for the daily run. */
export const refreshCatalog = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await requireAdmin(context.userId);
    const { catalogReaderFromEnv, syncCatalog } = await import("../pod/catalog.server.ts");
    const deadline = Date.now() + 230_000;
    return syncCatalog({ reader: catalogReaderFromEnv(process.env, deadline), force: true, deadline });
  });
