import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { addToCart } from "../studio/cart.server.ts";
import { publishDesign, saveDesign } from "../studio/designs.server.ts";
import { startCheckout } from "../studio/orders.server.ts";
import { sweepFiles } from "./sweep.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { RECIPIENT, TEE, seedUser } from "../../test/seed.ts";

// The sweep as it will be once switched on (routes.int.test.ts proves it is off today).
vi.mock("./limits.ts", async (original) => ({ ...(await original<typeof import("./limits.ts")>()), SWEEP_REMOVES: true }));

/** Holds checkout at the printer's draft, after it read the piece's files and before any order row. */
const gate = vi.hoisted(() => {
  let open: () => void = () => undefined;
  let reached: () => void = () => undefined;
  const state = {
    hold: false,
    reached: Promise.resolve(),
    opened: Promise.resolve(),
    arm() {
      state.hold = true;
      state.reached = new Promise<void>((resolve) => (reached = resolve));
      state.opened = new Promise<void>((resolve) => (open = resolve));
    },
    arrive() {
      reached();
      return state.opened;
    },
    release() {
      state.hold = false;
      open();
    },
  };
  return state;
});

vi.mock("../pod/index.ts", async (original) => {
  const real = await original<typeof import("../pod/index.ts")>();
  return {
    ...real,
    getPodProvider: (...args: Parameters<typeof real.getPodProvider>) => {
      const provider = real.getPodProvider(...args);
      return {
        ...provider,
        createDraftOrder: async (input: Parameters<typeof provider.createDraftOrder>[0]) => {
          if (gate.hold) await gate.arrive();
          return provider.createDraftOrder(input);
        },
      };
    },
  };
});

const text = (word: string) => [{ id: word, type: "text", text: word, x: 0.5, y: 0.4, scale: 1, rotation: 0 }];
const save = (id?: string, word = "CROWN") =>
  saveDesign("ada", {
    id,
    title: "Crown Tee",
    productId: TEE.productId,
    variantId: TEE.variantId,
    placement: "front",
    layers: text(word),
    printFile: pngDataUrl(60, 80),
    mockupUrl: "data:image/svg+xml;utf8,%3Csvg%2F%3E",
  });

async function state(id: string) {
  const sql = await getSql();
  const rows = await sql<{ deleted_at: string | null; marked: boolean }>`
    select deleted_at, sweep_marked_at is not null as marked from print_files where id = ${id}
  `;
  return rows[0];
}

const sweep = () => sweepFiles({ limit: 500, deadline: Date.now() + 60_000 });
const nextDay = async () => {
  const sql = await getSql();
  await sql`update print_files set sweep_marked_at = sweep_marked_at - interval '25 hours' where sweep_marked_at is not null`;
};

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("cy");
});

describe("a checkout part way through", () => {
  it("keeps the old file it read, though the piece was saved again and no order row names the file yet", async () => {
    const design = await save();
    await publishDesign("ada", design.id);
    const sql = await getSql();
    await sql`update print_files set created_at = now() - interval '3 days'`;
    await addToCart("cy", design.id, TEE.variantId);

    gate.arm();
    const checkout = startCheckout("cy", { recipient: RECIPIENT, shippingMethod: "STANDARD" });
    await gate.reached;
    // Mid-checkout: the maker saves new art, and the daily run comes.
    await save(design.id, "NEW");
    const during = await sweep();
    expect(during.removed.count).toBe(0);
    expect(await state(design.printFileId ?? "")).toMatchObject({ deleted_at: null, marked: true });

    gate.release();
    const { orderId } = await checkout;
    const ordered = await sql<{ print_file_id: string }>`select print_file_id from order_files where order_id = ${orderId}`;
    expect(ordered.map((row) => row.print_file_id)).toEqual([design.printFileId]);

    // The next day's run finds the order and takes the mark off; later runs keep it for good.
    await nextDay();
    expect((await sweep()).removed.count).toBe(0);
    expect(await state(design.printFileId ?? "")).toMatchObject({ deleted_at: null, marked: false });
    await nextDay();
    await sweep();
    expect(await state(design.printFileId ?? "")).toMatchObject({ deleted_at: null });
  });
});
