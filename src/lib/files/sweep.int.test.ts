import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { printFileToken, SANDBOX_PRINT_SECRET } from "../pod/print-access.ts";
import { STITCH_FEE_CENTS_PER_SPOT } from "../pod/embroidery.ts";
import { addToCart } from "../studio/cart.server.ts";
import { getDesign, publishDesign, saveDesign, storePrintFile } from "../studio/designs.server.ts";
import { completeSandboxPayment, startCheckout } from "../studio/orders.server.ts";
import { Route as printFileRoute } from "@/routes/api/print-files/$id.ts";
import { dbBackend } from "./db-store.server.ts";
import { removeFile } from "./store.server.ts";
import { stillFree, sweepFiles } from "./sweep.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { seedOrderRow } from "../../test/seed-order.ts";
import { RECIPIENT, TEE, seedUser } from "../../test/seed.ts";

// These cases test what the sweep would remove once it is switched on. The switch itself is
// off in the code, and routes.int.test.ts proves nothing is removed while it is.
vi.mock("./limits.ts", async (original) => ({ ...(await original<typeof import("./limits.ts")>()), SWEEP_REMOVES: true }));

const MOCK = "data:image/svg+xml;utf8,%3Csvg%2F%3E";
const text = (word: string) => [{ id: word, type: "text", text: word, x: 0.5, y: 0.4, scale: 1, rotation: 0 }];

/** A tee saved the way the studio saves it: fresh files for every printing spot, every time. */
async function tee(userId: string, options: { id?: string; front?: string; back?: string; size?: number } = {}) {
  const back = options.back
    ? [{ placement: "back", layers: text(options.back), printFileId: await storePrintFile(userId, pngDataUrl(40, 50)) }]
    : undefined;
  return saveDesign(userId, {
    id: options.id,
    title: "Crown Tee",
    productId: TEE.productId,
    variantId: TEE.variantId,
    placement: "front",
    layers: text(options.front ?? "CROWN"),
    printFile: pngDataUrl(options.size ?? 60, 80),
    mockupUrl: MOCK,
    spots: back,
  });
}

/** A loose file nobody's piece names, as "Real photos" or a failed save leaves behind. */
const loose = (userId: string, size = 20) => storePrintFile(userId, pngDataUrl(size, size));

async function age(days = 2, where: { id?: string } = {}) {
  const sql = await getSql();
  if (where.id)
    await sql`update print_files set created_at = now() - ${`${days} days`}::interval where id = ${where.id}`;
  else await sql`update print_files set created_at = now() - ${`${days} days`}::interval`;
}

/** Moves every mark a day and more into the past, as if the next daily run came. */
async function nextDay() {
  const sql = await getSql();
  await sql`update print_files set sweep_marked_at = sweep_marked_at - interval '25 hours' where sweep_marked_at is not null`;
}

const sweep = (limit = 500, deadline = Date.now() + 60_000) => sweepFiles({ limit, deadline });

/** Two daily runs: the first marks, the second removes what is still free. */
async function twoRuns() {
  await sweep();
  await nextDay();
  return sweep();
}

async function state(id: string) {
  const sql = await getSql();
  const rows = await sql<{ deleted_at: string | null; data_base64: string; sweep_marked_at: string | null }>`
    select deleted_at, data_base64, sweep_marked_at from print_files where id = ${id}
  `;
  const row = rows[0];
  if (!row) return "no row";
  return row.deleted_at ? (row.data_base64 === "" ? "removed" : "broken tombstone") : "live";
}

async function liveFiles() {
  const sql = await getSql();
  const rows = await sql<{ id: string }>`select id from print_files where deleted_at is null order by id`;
  return rows.map((row) => row.id);
}

async function practiceOrder(buyer: string, ...designIds: string[]) {
  await seedUser(buyer);
  for (const id of designIds) await addToCart(buyer, id, TEE.variantId);
  const { orderId } = await startCheckout(buyer, { recipient: RECIPIENT, shippingMethod: "STANDARD" });
  return orderId;
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a file nothing names", () => {
  it("is marked on the first run and removed on a run a day later, as a tombstone", async () => {
    const id = await loose("ada");
    await age();
    const first = await sweep();
    expect(first.marked.count).toBe(1);
    expect(first.removed.count).toBe(0);
    expect(await state(id)).toBe("live");
    await nextDay();
    const second = await sweep();
    expect(second.removed).toMatchObject({ count: 1, oldestId: id });
    expect(await state(id)).toBe("removed");
  });

  it("is not marked while it is under a day old", async () => {
    const id = await loose("ada");
    await age(23 / 24);
    const report = await sweep();
    expect(report.marked.count).toBe(0);
    expect(report.kept.young.count).toBe(1);
    await nextDay();
    await sweep();
    expect(await state(id)).toBe("live");
  });

  it.each([
    ["a picture a layer links to (its own rules come later)", "kind = 'art'"],
    ["an upload still coming in", "upload_pending = true"],
  ])("is left alone when it is %s", async (_what, change) => {
    const id = await loose("ada");
    await age();
    const sql = await getSql();
    await sql.query(`update print_files set ${change} where id = $1`, [id]);
    const report = await twoRuns();
    expect(report.live.count).toBe(0);
    expect(report.marked.count + report.wouldRemove.count).toBe(0);
    expect(await state(id)).toBe("live");
  });

  it("stays until its mark is a day old, however old the file is", async () => {
    const id = await loose("ada");
    await age(30);
    await sweep();
    const sql = await getSql();
    await sql`update print_files set sweep_marked_at = now() - interval '23 hours'`;
    expect((await sweep()).removed.count).toBe(0);
    expect(await state(id)).toBe("live");
  });
});

describe("files a piece names", () => {
  it("keeps a piece's main file", async () => {
    const design = await tee("ada");
    await age();
    const report = await twoRuns();
    expect(await state(design.printFileId ?? "")).toBe("live");
    expect(report.kept.named.count).toBe(1);
  });

  it("keeps a file named only inside another person's spots", async () => {
    const bos = await loose("bo");
    const design = await tee("ada", { back: "BK" });
    const sql = await getSql();
    const spots = JSON.parse((await sql<{ spots_json: string }>`select spots_json from designs where id = ${design.id}`)[0]!.spots_json);
    spots[1].printFileId = bos;
    await sql`update designs set spots_json = ${JSON.stringify(spots)} where id = ${design.id}`;
    await age();
    await twoRuns();
    expect(await state(bos)).toBe("live");
  });

  it("takes the mark off a file a piece names again before the next run", async () => {
    const back = await loose("ada");
    await age();
    await sweep();
    await nextDay();
    // An open tab saves the old file onto a spot: the save claims it.
    const design = await saveDesign("ada", {
      title: "Crown Tee",
      productId: TEE.productId,
      variantId: TEE.variantId,
      placement: "front",
      layers: text("CROWN"),
      printFile: pngDataUrl(60, 80),
      mockupUrl: MOCK,
      spots: [{ placement: "back", layers: text("BK"), printFileId: back }],
    });
    // The very next save drops it again, before any run sees it named.
    await tee("ada", { id: design.id });
    expect((await sweep()).removed.count).toBe(0);
    expect(await state(back)).toBe("live");
    await nextDay();
    await sweep();
    expect(await state(back)).toBe("removed");
  });

  it("leaves a two-spot piece saved three times with only its current two files", async () => {
    const first = await tee("ada", { back: "ONE" });
    const before = await liveFiles();
    await tee("ada", { id: first.id, back: "TWO", front: "TWO" });
    const last = await tee("ada", { id: first.id, back: "THREE", front: "THREE" });
    expect((await liveFiles()).length).toBe(6);
    await age();
    await twoRuns();
    const now = await getDesign("ada", last.id);
    expect(await liveFiles()).toEqual(now.spots.map((spot) => spot.printFileId).sort());
    expect((await liveFiles()).length).toBe(2);
    for (const id of before) expect(await state(id)).toBe("removed");
  });

  it("keeps a stitched spot's one file through saves with unchanged art, so its fee still matches", async () => {
    const input = async (id?: string) => ({
      id,
      title: "Cap",
      productId: "cap-dad",
      variantId: "cap-dad-black-one-size",
      placement: "embroidery_front",
      layers: text("SR"),
      printFile: pngDataUrl(800, 350),
      mockupUrl: MOCK,
    });
    const design = await saveDesign("ada", await input());
    await publishDesign("ada", design.id, STITCH_FEE_CENTS_PER_SPOT);
    await saveDesign("ada", await input(design.id));
    await saveDesign("ada", await input(design.id));
    await age();
    await twoRuns();
    const sql = await getSql();
    const fees = await sql<{ print_file_id: string }>`select print_file_id from stitch_fees where design_id = ${design.id}`;
    expect(fees.map((fee) => fee.print_file_id)).toEqual([design.printFileId]);
    expect((await getDesign("ada", design.id)).printFileId).toBe(design.printFileId);
    expect(await liveFiles()).toEqual([design.printFileId]);
  });
});

describe("files an order used", () => {
  it("keeps a practice order's file after its piece is saved with new art", async () => {
    const design = await tee("ada");
    await publishDesign("ada", design.id);
    await practiceOrder("cy", design.id);
    const after = await tee("ada", { id: design.id, front: "NEW" });
    const replaced = after.printFileId;
    await tee("ada", { id: design.id, front: "NEWER" });
    await age();
    const report = await twoRuns();
    expect(await state(design.printFileId ?? "")).toBe("live");
    expect(await state(replaced ?? "")).toBe("removed");
    expect(report.kept.ordered.count).toBe(1);
  });

  it("serves an order's exact old bytes after later saves and sweeps, and 404s the replaced file", async () => {
    const design = await tee("ada", { size: 61 });
    await publishDesign("ada", design.id);
    const orderId = await practiceOrder("cy", design.id);
    await completeSandboxPayment("cy", orderId);
    const replaced = (await tee("ada", { id: design.id, front: "NEW", size: 62 })).printFileId ?? "";
    await tee("ada", { id: design.id, front: "NEWER", size: 63 });
    await age();
    await twoRuns();
    const get = (printFileRoute as unknown as {
      options: { server: { handlers: { GET: (ctx: { request: Request; params: Record<string, string> }) => Promise<Response> } } };
    }).options.server.handlers.GET;
    const fetchFile = (id: string) =>
      get({
        request: new Request(`https://streetroyalty.test/api/print-files/${id}?token=${printFileToken(id, SANDBOX_PRINT_SECRET)}`),
        params: { id },
      });
    const old = await fetchFile(design.printFileId ?? "");
    expect(old.status).toBe(200);
    expect(Buffer.from(await old.arrayBuffer()).toString("base64")).toBe(pngDataUrl(61, 80).split(",")[1]);
    expect((await fetchFile(replaced)).status).toBe(404);
  });

  it("keeps a refunded order's file", async () => {
    const design = await tee("ada");
    await publishDesign("ada", design.id);
    const orderId = await practiceOrder("cy", design.id);
    await completeSandboxPayment("cy", orderId);
    const sql = await getSql();
    await sql`
      update orders set status = 'canceled', payment_status = 'refunded', refunded_cents = total_cents, refunded_at = now()
      where id = ${orderId}
    `;
    await tee("ada", { id: design.id, front: "NEW" });
    await age();
    await twoRuns();
    expect(await state(design.printFileId ?? "")).toBe("live");
  });

  it("keeps an unpaid order's file", async () => {
    const design = await tee("ada");
    await publishDesign("ada", design.id);
    await practiceOrder("cy", design.id);
    const sql = await getSql();
    await sql`update orders set status = 'expired'`;
    await tee("ada", { id: design.id, front: "NEW" });
    await age();
    await twoRuns();
    expect(await state(design.printFileId ?? "")).toBe("live");
  });
});

describe("orders from before order_files", () => {
  /** An order as it stood before 0032: items name the piece, no row says which file went. */
  async function oldOrder(designId: string, makerId: string, options: { daysAgo: number; splits: boolean; sandbox?: boolean }) {
    const orderId = crypto.randomUUID();
    await seedOrderRow(
      { id: orderId, status: "paid", paymentStatus: "paid", totalCents: 3000, providerOrderId: null } as never,
      { userId: "cy", items: [{ title: "Crown Tee", designId, variantId: TEE.variantId, quantity: 1 }] },
    );
    const sql = await getSql();
    await sql`
      update orders set created_at = now() - ${`${options.daysAgo} days`}::interval, sandbox = ${options.sandbox ?? false}
      where id = ${orderId}
    `;
    if (options.splits)
      await sql`
        insert into sale_splits (order_id, line_key, design_id, store_id, store_kind, maker_id, quantity, unit_cents,
          gross_cents, making_cents, card_fee_cents, house_bps, house_cents, maker_cents)
        values (${orderId}, ${`${designId}:x`}, ${designId}, 'house', 'designer', ${makerId}, 1, 3000, 3000, 1500, 100, 1000, 300, 1100)
      `;
    return orderId;
  }

  it.each([
    ["named by its items", false, false],
    ["named by its split", true, false],
    ["a practice order", false, true],
  ])("keep the maker's files made before an order %s, and not the ones made after", async (_what, splits, sandbox) => {
    const design = await tee("ada");
    const older = await loose("ada");
    const newer = await loose("ada");
    await age(10);
    await age(2, { id: newer });
    await oldOrder(design.id, "ada", { daysAgo: 5, splits, sandbox });
    await tee("ada", { id: design.id, front: "NEW" });
    const report = await twoRuns();
    expect(await state(design.printFileId ?? "")).toBe("live");
    expect(await state(older)).toBe("live");
    expect(await state(newer)).toBe("removed");
    expect(report.kept.legacy.count).toBeGreaterThanOrEqual(2);
  });

  it("keeps them by the split's maker when the order's piece is gone", async () => {
    const design = await tee("ada");
    await age(10);
    await oldOrder(design.id, "ada", { daysAgo: 5, splits: true });
    const sql = await getSql();
    await sql`delete from designs where id = ${design.id}`;
    const report = await twoRuns();
    expect(await state(design.printFileId ?? "")).toBe("live");
    expect(report.kept.legacy).toMatchObject({ count: 1, oldestId: design.printFileId });
  });

  it("protects another maker's files only for that maker's piece", async () => {
    const design = await tee("ada");
    const bos = await loose("bo");
    await age(10);
    await oldOrder(design.id, "ada", { daysAgo: 5, splits: false });
    await twoRuns();
    expect(await state(bos)).toBe("removed");
  });

  it("protect by line: a two-line order with one line recorded keeps only the unrecorded maker's older files", async () => {
    const adas = await tee("ada");
    const bos = await tee("bo");
    await publishDesign("ada", adas.id);
    await publishDesign("bo", bos.id);
    const adaLoose = await loose("ada");
    const boLoose = await loose("bo");
    await age(10);
    const orderId = await practiceOrder("cy", adas.id, bos.id);
    const sql = await getSql();
    // The order is as old as a pre-0032 one would be, and only ada's line kept its files.
    await sql`update orders set created_at = now() - interval '5 days' where id = ${orderId}`;
    await sql`delete from order_files where order_id = ${orderId} and design_id = ${bos.id}`;
    await tee("ada", { id: adas.id, front: "NEW" });
    await tee("bo", { id: bos.id, front: "NEW" });
    const report = await twoRuns();
    expect(report.kept.legacy.count).toBe(2);
    expect(report.removed).toMatchObject({ count: 1, oldestId: adaLoose });
    expect(await state(adas.printFileId ?? "")).toBe("live");
    expect(await state(bos.printFileId ?? "")).toBe("live");
    expect(await state(boLoose)).toBe("live");
    expect(await state(adaLoose)).toBe("removed");
  });
});

describe("one run", () => {
  it("removes at most its limit, oldest first", async () => {
    const oldest = await loose("ada", 11);
    const middle = await loose("ada", 12);
    const newest = await loose("ada", 13);
    await age(4, { id: oldest });
    await age(3, { id: middle });
    await age(2, { id: newest });
    await sweep();
    await nextDay();
    const report = await sweep(2);
    expect(report.removed.count).toBe(2);
    expect(report.wouldRemove.count).toBe(3);
    expect(await state(oldest)).toBe("removed");
    expect(await state(middle)).toBe("removed");
    expect(await state(newest)).toBe("live");
  });

  it("removes nothing once its deadline has passed", async () => {
    await loose("ada");
    await age();
    await sweep();
    await nextDay();
    const report = await sweep(500, Date.now() - 1);
    expect(report.removed.count).toBe(0);
  });

  it("finishes when a store can't delete a file's bytes: that row is a tombstone and the bytes are counted as left over", async () => {
    const first = await loose("ada", 11);
    const second = await loose("ada", 12);
    await age(3, { id: first });
    await age(2, { id: second });
    await sweep();
    await nextDay();
    const spy = vi.spyOn(dbBackend, "remove").mockRejectedValueOnce(new Error("store down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const report = await sweep();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(report.failed).toBe(1);
    expect(report.removed.count).toBe(2);
    expect(await state(first)).toBe("removed");
    expect(await state(second)).toBe("removed");
  });

  it("says how long it took", async () => {
    const report = await sweep();
    expect(report.durationMs).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(report.durationMs)).toBe(true);
  });
});

describe("pieces whose saved text the database can't read as JSON", () => {
  it("finishes when a spots_json is not JSON at all, and still keeps what other pieces name", async () => {
    const design = await tee("ada");
    const free = await loose("ada");
    await age();
    const sql = await getSql();
    await sql`insert into designs (id, user_id, title, slug, product_id, product_name, product_type, variant_id, variant_label,
        color_name, color_hex, size_label, placement, technique, layers_json, retail_cents, spots_json)
      values ('broken', 'ada', 'B', 'broken', 'p', 'p', 'tee', 'v', 'v', 'c', '#000', 'm', 'front', 'dtg', '[]', 100, '[not json')`;
    const report = await twoRuns();
    expect(report.error).toBeUndefined();
    expect(await state(design.printFileId ?? "")).toBe("live");
    expect(await state(free)).toBe("removed");
  });

  it.each([
    ["a NUL", "A\u0000B"],
    ["a lone surrogate", "A\ud83dB"],
  ])("finishes when a spot's text holds %s, and still protects that piece's files and an order's", async (_what, word) => {
    const design = await tee("ada", { back: word });
    await publishDesign("ada", design.id);
    const sql = await getSql();
    const [saved] = await sql<{ spots_json: string }>`select spots_json from designs where id = ${design.id}`;
    expect(saved?.spots_json).toContain(JSON.stringify(word).slice(1, -1));
    // An order from before order_files names the piece, so the maker's older files stay too.
    const older = await loose("ada");
    await age(10);
    const orderId = crypto.randomUUID();
    await seedOrderRow(
      { id: orderId, status: "paid", paymentStatus: "paid", totalCents: 3000, providerOrderId: null } as never,
      { userId: "cy", items: [{ title: word, designId: design.id, variantId: TEE.variantId, quantity: 1 }] },
    );
    await sql`update orders set created_at = now() - interval '5 days' where id = ${orderId}`;
    const report = await twoRuns();
    expect(report.error).toBeUndefined();
    expect(report.live.count).toBe(3);
    for (const spot of (await getDesign("ada", design.id)).spots) expect(await state(spot.printFileId ?? "")).toBe("live");
    expect(await state(older)).toBe("live");
    expect(report.kept.legacy.count).toBe(3);
  });
});

describe("the check made again in the statement that removes a file", () => {
  /** A file the run found free and marked over a day ago; `at` is when the run read the names. */
  async function ripe() {
    const id = await loose("ada");
    const sql = await getSql();
    await sql`update print_files set created_at = now() - interval '5 days', sweep_marked_at = now() - interval '2 days' where id = ${id}`;
    const [{ at } = { at: "" }] = await sql<{ at: string }>`select now()::text as at`;
    return { id, at, sql };
  }

  it("removes a file that is still free", async () => {
    const { id, at } = await ripe();
    expect(await removeFile(id, stillFree(at))).toBe("removed");
  });

  it.each([
    ["its mark is under a day old", async (id: string, sql: Awaited<ReturnType<typeof getSql>>) => {
      await sql`update print_files set sweep_marked_at = now() - interval '23 hours' where id = ${id}`;
    }],
    ["the save took its mark off", async (id: string, sql: Awaited<ReturnType<typeof getSql>>) => {
      await sql`update print_files set sweep_marked_at = null where id = ${id}`;
    }],
    ["a piece names it as its main file", async (id: string, sql: Awaited<ReturnType<typeof getSql>>) => {
      const design = await tee("ada");
      await sql`update designs set print_file_id = ${id} where id = ${design.id}`;
    }],
    ["a piece saved since the run names it in a spot", async (id: string) => {
      await saveDesign("ada", {
        title: "Crown Tee", productId: TEE.productId, variantId: TEE.variantId, placement: "front",
        layers: text("CROWN"), printFile: pngDataUrl(60, 80), mockupUrl: MOCK,
        spots: [{ placement: "back", layers: text("BK"), printFileId: id }],
      });
      // The save's claim is undone here, to show the spot check holds on its own.
      const sql = await getSql();
      await sql`update print_files set sweep_marked_at = now() - interval '2 days' where id = ${id}`;
    }],
    ["an order line carried it", async (id: string, sql: Awaited<ReturnType<typeof getSql>>) => {
      await sql`insert into order_files (order_id, design_id, print_file_id) values ('o1', 'd1', ${id})`;
    }],
    ["an order line of its maker has no order_files rows yet", async (_id: string, sql: Awaited<ReturnType<typeof getSql>>) => {
      await seedOrderRow({ id: "o2", status: "awaiting_payment", paymentStatus: "unpaid", totalCents: 3000, providerOrderId: null } as never);
      await sql`
        insert into sale_splits (order_id, line_key, design_id, store_id, store_kind, maker_id, quantity, unit_cents,
          gross_cents, making_cents, card_fee_cents, house_bps, house_cents, maker_cents)
        values ('o2', 'd2:x', 'd2', 'house', 'designer', 'ada', 1, 3000, 3000, 1500, 100, 1000, 300, 1100)
      `;
    }],
    ["an older order names its maker's piece only in its items", async () => {
      const design = await tee("ada");
      await seedOrderRow(
        { id: "o3", status: "paid", paymentStatus: "paid", totalCents: 3000, providerOrderId: null } as never,
        { userId: "cy", items: [{ title: "Crown Tee", designId: design.id, variantId: TEE.variantId, quantity: 1 }] },
      );
    }],
  ])("removes nothing when %s", async (_what, change) => {
    const { id, at, sql } = await ripe();
    await change(id, sql);
    expect(await removeFile(id, stillFree(at))).toBeNull();
    expect(await state(id)).toBe("live");
  });
});
