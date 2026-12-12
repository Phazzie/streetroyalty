import { beforeEach, describe, expect, it, vi } from "vitest";

// A printer that lets the test act while the draft order is being made: after the cart
// has its price and files, before the order row is written.
const during = vi.hoisted(() => ({ draft: null as null | (() => Promise<unknown>) }));
vi.mock("../pod/index.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../pod/index.ts")>();
  return {
    ...real,
    getPodProvider: (...args: Parameters<typeof real.getPodProvider>) => {
      const provider = real.getPodProvider(...args);
      return {
        ...provider,
        async createDraftOrder(...draft: Parameters<typeof provider.createDraftOrder>) {
          const made = await provider.createDraftOrder(...draft);
          await during.draft?.();
          return made;
        },
      };
    },
  };
});

const { addToCart } = await import("./cart.server.ts");
const { getDesign, publishDesign, saveDesign, storePrintFile } = await import("./designs.server.ts");
const { completeSandboxPayment, startCheckout } = await import("./orders.server.ts");
const { getSql } = await import("../db.ts");
const { STITCH_FEE_CENTS_PER_SPOT: FEE } = await import("../pod/embroidery.ts");
const { earningsFor } = await import("../stores/stores.server.ts");
const { truncateAll } = await import("../../test/db.ts");
const { pngDataUrl } = await import("../../test/png.ts");
const { RECIPIENT, seedUser } = await import("../../test/seed.ts");

const word = (text: string) => [{ id: text, type: "text" as const, text, x: 0.5, y: 0.5, scale: 1, rotation: 0 }];

/** A dad hat stitched on the front, and on the back too when `back` is set. */
async function hat(id?: string, back?: string) {
  const spots = back
    ? [{ placement: "embroidery_back", layers: word(back), printFileId: await storePrintFile("ada", pngDataUrl(400, 200)) }]
    : undefined;
  return saveDesign("ada", {
    id,
    title: "Cap",
    productId: "cap-dad",
    variantId: "cap-dad-black-one-size",
    placement: "embroidery_front",
    layers: word("SR"),
    printFile: pngDataUrl(800, 350),
    mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
    spots,
  });
}

beforeEach(async () => {
  during.draft = null;
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

describe("a stitched spot removed while an order of it is starting", () => {
  it("still makes that file's fee due: the order carried the file to the printer", async () => {
    const design = await hat(undefined, "BK");
    await publishDesign("ada", design.id, 2 * FEE);
    const back = (await getDesign("ada", design.id)).spots.find((spot) => spot.placement === "embroidery_back")?.printFileId;
    expect(back).toBeTruthy();

    await addToCart("bo", design.id, "cap-dad-black-one-size");
    // The maker clears the back while the draft, back file and all, is with the printer.
    during.draft = () => hat(design.id);
    const started = await startCheckout("bo", { recipient: RECIPIENT, shippingMethod: "STANDARD" });
    during.draft = null;
    await completeSandboxPayment("bo", started.orderId);

    const sql = await getSql();
    // The race happened: the back's file left the piece before the order row was written.
    const [timing] = await sql<{ status: string; ended_first: boolean }>`
      select o.status, f.ended_at < o.created_at as ended_first
      from orders o, stitch_fees f
      where o.id = ${started.orderId} and f.design_id = ${design.id} and f.print_file_id = ${back}
    `;
    expect(timing).toEqual({ status: "submitted", ended_first: true });
    expect((await getDesign("ada", design.id)).spots.map((spot) => spot.placement)).toEqual(["embroidery_front"]);

    const [line] = await sql<{ maker_cents: number }>`select maker_cents from sale_splits where order_id = ${started.orderId}`;
    const maker = Number(line?.maker_cents);
    expect(maker).toBeGreaterThan(2 * FEE);
    // Both files went to Printful, so both fees come out of this piece, not the house.
    expect(await earningsFor("ada")).toMatchObject({ owedCents: maker - 2 * FEE, stitchFeesCents: 2 * FEE });
  });
});
