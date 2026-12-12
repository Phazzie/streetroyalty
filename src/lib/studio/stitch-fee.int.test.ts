import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addToCart, priceCart, quoteShipping } from "./cart.server.ts";
import { getDesign, publishDesign, saveDesign, storePrintFile, unpublishDesign } from "./designs.server.ts";
import { completeSandboxPayment, dbStore, startCheckout } from "./orders.server.ts";
import { getSql } from "../db.ts";
import { FALLBACK, withPublicErrors } from "../errors.ts";
import { CHEY_MAKER } from "../label/launch.ts";
import { STITCH_FEE_CENTS_PER_SPOT, stitchFeeRefusal } from "../pod/embroidery.ts";
import { earningsFor } from "../stores/stores.server.ts";
import { truncateAll } from "../../test/db.ts";
import { pngDataUrl } from "../../test/png.ts";
import { RECIPIENT, TEE, seedDesign, seedUser } from "../../test/seed.ts";

const FEE = STITCH_FEE_CENTS_PER_SPOT;
const MOCK = "data:image/svg+xml;utf8,%3Csvg%2F%3E";
const word = (text: string) => [{ id: text, type: "text", text, x: 0.5, y: 0.5, scale: 1, rotation: 0 }];
const LIVE = {
  POD_MODE: "live",
  PRINTFUL_API_KEY: "pf_test_key",
  PRINTFUL_STORE_ID: "1",
  APP_PUBLIC_URL: "https://streetroyalty.com",
  PRINT_FILE_SIGNING_SECRET: "a-long-print-secret",
};

type HatOptions = { id?: string; title?: string; front?: string; back?: string };

/** A dad hat stitched on the front, and on the back too when `back` has words. Each save sends fresh files, as the studio does. */
async function hat(userId: string, options: HatOptions = {}) {
  return saveDesign(userId, await hatInput(userId, options));
}

async function hatInput(userId: string, options: HatOptions = {}) {
  const spots = options.back
    ? [{ placement: "embroidery_back", layers: word(options.back), printFileId: await storePrintFile(userId, pngDataUrl(400, 200)) }]
    : undefined;
  return {
    id: options.id,
    title: options.title ?? "Cap",
    productId: "cap-dad",
    variantId: "cap-dad-black-one-size",
    placement: "embroidery_front",
    layers: word(options.front ?? "SR"),
    printFile: pngDataUrl(800, 350),
    mockupUrl: MOCK as string | undefined,
    spots,
  };
}

async function feeRows(designId: string) {
  const sql = await getSql();
  return sql<{ placement: string; print_file_id: string; maker_id: string; fee_cents: number }>`
    select placement, print_file_id, maker_id, fee_cents from stitch_fees where design_id = ${designId} order by accepted_at, placement
  `;
}

const fileOf = async (userId: string, designId: string, placement: string) =>
  (await getDesign(userId, designId)).spots.find((spot) => spot.placement === placement)?.printFileId;

const saved = { ...process.env };

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const key of Object.keys(LIVE)) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("publishing a stitched piece", () => {
  it("is refused without the fee agreed, or with another amount, and nothing is written", async () => {
    const design = await hat("ada", { back: "BK" });
    await expect(publishDesign("ada", design.id)).rejects.toThrow(stitchFeeRefusal(2));
    await expect(publishDesign("ada", design.id, FEE)).rejects.toMatchObject({ name: "PublicError", message: stitchFeeRefusal(2) });
    expect(stitchFeeRefusal(2)).toBe(
      "This piece is stitched. Printful charges $6.50 for each stitched spot's file, once per file, and publishing adds 2 new files: $13. Tick the box to agree it comes out of what this piece earns, then publish.",
    );
    expect(await feeRows(design.id)).toEqual([]);
    expect((await getDesign("ada", design.id)).status).toBe("draft");
  });

  it("goes up with the quote, one row for each stitched spot's file, in the maker's name", async () => {
    const design = await hat("ada", { back: "BK" });
    const published = await publishDesign("ada", design.id, 2 * FEE);
    expect(published.status).toBe("published");
    expect(await feeRows(design.id)).toEqual(
      expect.arrayContaining([
        { placement: "embroidery_front", print_file_id: await fileOf("ada", design.id, "embroidery_front"), maker_id: "ada", fee_cents: FEE },
        { placement: "embroidery_back", print_file_id: await fileOf("ada", design.id, "embroidery_back"), maker_id: "ada", fee_cents: FEE },
      ]),
    );
    expect(await feeRows(design.id)).toHaveLength(2);
  });

  it("keeps the same files when the art is unchanged, so publishing again needs no new tick", async () => {
    const design = await hat("ada", { back: "BK" });
    await publishDesign("ada", design.id, 2 * FEE);
    const before = [await fileOf("ada", design.id, "embroidery_front"), await fileOf("ada", design.id, "embroidery_back")];
    // A new name, with fresh files from the studio: the stitched files stay the ones agreed.
    await hat("ada", { id: design.id, title: "Cap two", back: "BK" });
    const after = await getDesign("ada", design.id);
    expect(after.title).toBe("Cap two");
    expect([await fileOf("ada", design.id, "embroidery_front"), await fileOf("ada", design.id, "embroidery_back")]).toEqual(before);
    await expect(publishDesign("ada", design.id)).resolves.toMatchObject({ status: "published" });
    expect(await feeRows(design.id)).toHaveLength(2);
  });

  it("needs a new tick for new art, and a new fee for that spot only", async () => {
    const design = await hat("ada", { back: "BK" });
    await publishDesign("ada", design.id, 2 * FEE);
    const front = await fileOf("ada", design.id, "embroidery_front");
    await unpublishDesign("ada", design.id);
    await hat("ada", { id: design.id, back: "NEW" });
    expect(await fileOf("ada", design.id, "embroidery_front")).toBe(front);
    // Only the back's file is new, so that is what publishing adds.
    await expect(publishDesign("ada", design.id)).rejects.toThrow(stitchFeeRefusal(1));
    await publishDesign("ada", design.id, 2 * FEE);
    const rows = await feeRows(design.id);
    expect(rows.map((row) => row.placement).sort()).toEqual(["embroidery_back", "embroidery_back", "embroidery_front"]);
    expect(rows.filter((row) => row.placement === "embroidery_front").map((row) => row.print_file_id)).toEqual([front]);
  });

  it("asks nothing of a house store: no quote, no row", async () => {
    await seedUser(CHEY_MAKER.id);
    const design = await hat(CHEY_MAKER.id);
    await expect(publishDesign(CHEY_MAKER.id, design.id)).resolves.toMatchObject({ status: "published" });
    expect(await feeRows(design.id)).toEqual([]);
  });

  it("skips Printful's store copy in live mode, while a printed piece still syncs", async () => {
    const stitched = await hat("ada");
    const printed = await seedDesign("ada");
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { method?: string }) => {
        calls.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
        return new Response(JSON.stringify({ code: 200, result: { sync_product: { id: 4242 } } }), {
          headers: { "content-type": "application/json" },
        });
      }),
    );
    Object.assign(process.env, LIVE);
    await expect(publishDesign("ada", stitched.id, FEE)).resolves.toMatchObject({ status: "published" });
    expect(calls).toEqual([]);
    expect(await feeRows(stitched.id)).toHaveLength(1);
    await publishDesign("ada", printed.id);
    expect(calls).toEqual(["POST /store/products"]);
  });
});

describe("a refusal after the fee check", () => {
  it("writes no fee row: a stitched piece with the right fee but no mockup, or taken down after a report", async () => {
    const bare = await saveDesign("ada", { ...(await hatInput("ada")), mockupUrl: undefined });
    await expect(publishDesign("ada", bare.id, FEE)).rejects.toThrow("Generate a mockup before publishing.");
    expect(await feeRows(bare.id)).toEqual([]);

    const reported = await hat("ada");
    const sql = await getSql();
    await sql`
      insert into reports (id, reporter_id, kind, target_id, reason, status)
      values ('rp_1', 'bo', 'piece', ${reported.id}, 'other', 'removed')
    `;
    await expect(publishDesign("ada", reported.id, FEE)).rejects.toThrow("The shop took this piece off the rack after a report. Ask the shop.");
    expect(await feeRows(reported.id)).toEqual([]);
  });
});

describe("a stitched file that leaves the piece", () => {
  let buyers = 0;
  /** One paid sandbox order of the hat; answers its maker cents. */
  async function buyHat(designId: string) {
    const buyer = await seedUser(`hat-buyer-${(buyers += 1)}`);
    await addToCart(buyer, designId, "cap-dad-black-one-size");
    const started = await startCheckout(buyer, { recipient: RECIPIENT, shippingMethod: "STANDARD" });
    await completeSandboxPayment(buyer, started.orderId);
    const sql = await getSql();
    const lines = await sql<{ maker_cents: number }>`select maker_cents from sale_splits where order_id = ${started.orderId}`;
    return lines.reduce((sum, line) => sum + Number(line.maker_cents), 0);
  }

  it("takes no fee for a stitched spot cleared before any sale", async () => {
    const design = await hat("ada", { back: "BK" });
    await publishDesign("ada", design.id, 2 * FEE);
    // While on the rack, the back is cleared: only the front's file is ever ordered.
    await expect(hat("ada", { id: design.id })).resolves.toMatchObject({ status: "published" });
    const maker = await buyHat(design.id);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: maker - FEE, stitchFeesCents: FEE });
  });

  it("takes the fee of the file a sale really ordered after unpublish, new art and publishing again", async () => {
    const design = await hat("ada", { back: "BK" });
    await publishDesign("ada", design.id, 2 * FEE);
    await unpublishDesign("ada", design.id);
    await hat("ada", { id: design.id, back: "NEW" });
    await publishDesign("ada", design.id, 2 * FEE);
    const maker = await buyHat(design.id);
    // The front, and the new back: the old back's file was never ordered.
    expect(await earningsFor("ada")).toMatchObject({ owedCents: maker - 2 * FEE, stitchFeesCents: 2 * FEE });

    // Unpublished again, the back cleared, and back up with no new tick: the next sale adds nothing.
    await unpublishDesign("ada", design.id);
    await hat("ada", { id: design.id });
    await expect(publishDesign("ada", design.id)).resolves.toMatchObject({ status: "published" });
    const next = await buyHat(design.id);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: maker + next - 2 * FEE, stitchFeesCents: 2 * FEE });
  });
});

describe("saving a stitched piece on the rack", () => {
  it("goes through for a new name, and is refused for new stitched art", async () => {
    const design = await hat("ada");
    await publishDesign("ada", design.id, FEE);
    await expect(hat("ada", { id: design.id, title: "Renamed" })).resolves.toMatchObject({ title: "Renamed" });
    await expect(hat("ada", { id: design.id, front: "NEW" })).rejects.toMatchObject({
      name: "PublicError",
      message: "This piece is on the rack. New stitched art needs a new stitch file, so remix it and stitch the copy.",
    });
    expect((await getDesign("ada", design.id)).layers.map((layer) => (layer.type === "text" ? layer.text : ""))).toEqual(["SR"]);
  });

  it("keeps the agreed file when the only change is a lock, on the rack and off it", async () => {
    const design = await hat("ada");
    await publishDesign("ada", design.id, FEE);
    const front = await fileOf("ada", design.id, "embroidery_front");
    // Locking a layer changes no stitches: the save goes through on the rack and the file stays.
    const locked = await hatInput("ada", { id: design.id });
    locked.layers = locked.layers.map((layer) => ({ ...layer, locked: true }));
    await expect(saveDesign("ada", locked)).resolves.toMatchObject({ status: "published" });
    expect(await fileOf("ada", design.id, "embroidery_front")).toBe(front);
    // And unlocked again after coming off the rack: publishing needs no new tick.
    await unpublishDesign("ada", design.id);
    await hat("ada", { id: design.id });
    expect(await fileOf("ada", design.id, "embroidery_front")).toBe(front);
    await expect(publishDesign("ada", design.id)).resolves.toMatchObject({ status: "published" });
    expect(await feeRows(design.id)).toHaveLength(1);
  });

  it("leaves no print file behind when it refuses", async () => {
    const design = await hat("ada");
    await publishDesign("ada", design.id, FEE);
    const sql = await getSql();
    const count = async () => Number((await sql<{ n: number }>`select count(*) as n from print_files where user_id = 'ada'`)[0]?.n);
    const before = await count();
    await expect(hat("ada", { id: design.id, front: "NEW" })).rejects.toThrow(/remix it and stitch the copy/);
    expect(await count()).toBe(before);
  });
});

describe("buying a stitched piece in live mode", () => {
  it("is refused until the piece is published with the fee agreed", async () => {
    const design = await hat("ada");
    await addToCart("ada", design.id, "cap-dad-black-one-size");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    Object.assign(process.env, LIVE);
    await expect(priceCart("ada")).rejects.toThrow("Publish Cap first. That is where you agree to the stitch file fee.");
    // Word for word through the shipping-rates server function's wrapper (checkout's first step),
    // which hides anything not written for people.
    await expect(withPublicErrors("shipping-quote", FALLBACK.shipping, () => quoteShipping("ada", RECIPIENT))).rejects.toMatchObject({ name: "PublicError", message: "Publish Cap first. That is where you agree to the stitch file fee." });
    process.env.POD_MODE = "sandbox";
    await publishDesign("ada", design.id, FEE);
    process.env.POD_MODE = "live";
    // Past the fee check: what stops it now is Printful being down in this test.
    await expect(priceCart("ada")).rejects.not.toThrow(/stitch file fee/);
  });
});

describe("the stitch file fee on a designer's earnings", () => {
  const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };

  let buyers = 0;
  /** A paid sandbox order of one tee of each piece, each from a new buyer ("bo" stands for one), or from the owner. */
  async function sale(who: "bo" | "ada", pieces: { id: string }[], paid = true) {
    const buyer = who === "ada" ? who : await seedUser(`buyer-${(buyers += 1)}`);
    for (const piece of pieces) await addToCart(buyer, piece.id, TEE.variantId);
    const started = await startCheckout(buyer, STANDARD);
    if (paid) await completeSandboxPayment(buyer, started.orderId);
    const sql = await getSql();
    const lines = await sql<{ design_id: string; maker_cents: number }>`
      select design_id, maker_cents from sale_splits where order_id = ${started.orderId}
    `;
    return { orderId: started.orderId, maker: lines.reduce((sum, line) => sum + Number(line.maker_cents), 0) };
  }

  /**
   * The designer agreed a fee for one stitched file of `designId`, `ago` before now: by
   * default the piece's own file, the one its orders carry; `file` names an older one.
   */
  async function agree(designId: string, ago = "1 hour", options: { file?: string; fee?: number } = {}) {
    const sql = await getSql();
    const [row] = await sql<{ print_file_id: string }>`select print_file_id from designs where id = ${designId}`;
    await sql`
      insert into stitch_fees (design_id, placement, print_file_id, maker_id, fee_cents, accepted_at)
      values (${designId}, 'embroidery_front', ${options.file ?? row?.print_file_id}, 'ada', ${options.fee ?? FEE}, now() - ${ago}::interval)
    `;
  }

  /** Says `orderId` carried `file` to the printer in place of the piece's file of today. */
  async function carried(orderId: string, file: string) {
    const sql = await getSql();
    await sql`update order_files set print_file_id = ${file} where order_id = ${orderId}`;
  }

  async function setOrder(orderId: string, change: { status?: string; ago?: string }) {
    const sql = await getSql();
    if (change.status) await sql`update orders set status = ${change.status} where id = ${orderId}`;
    if (change.ago) await sql`update orders set created_at = now() - ${change.ago}::interval where id = ${orderId}`;
  }

  it("comes off the first paid sale, once", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id);
    const first = await sale("bo", [piece]);
    expect(first.maker).toBeGreaterThan(FEE);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: first.maker - FEE, stitchFeesCents: FEE, piecesSold: 1 });
    const second = await sale("bo", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: first.maker + second.maker - FEE, stitchFeesCents: FEE, piecesSold: 2 });
  });

  it("is not touched by an order that isn't paid", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id);
    const waiting = await sale("bo", [piece], false);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: 0, waitingCents: waiting.maker, stitchFeesCents: 0 });
  });

  it("is capped by that piece's own earnings and never taken from another piece", async () => {
    const stitched = await seedDesign("ada", { published: true });
    const printed = await seedDesign("ada", { published: true, title: "Plain Tee" });
    await agree(stitched.id, "1 hour", { fee: 99_000 });
    const order = await sale("bo", [stitched, printed]);
    const sql = await getSql();
    const [printedLine] = await sql<{ maker_cents: number }>`
      select maker_cents from sale_splits where order_id = ${order.orderId} and design_id = ${printed.id}
    `;
    const printedCents = Number(printedLine?.maker_cents);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: printedCents, stitchFeesCents: order.maker - printedCents });
  });

  it("leaves a piece that sold whole when another stitched piece has no sales", async () => {
    const unsold = await seedDesign("ada", { published: true });
    const sold = await seedDesign("ada", { published: true, title: "Sold Tee" });
    await agree(unsold.id);
    const order = await sale("bo", [sold]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: order.maker, stitchFeesCents: 0 });
  });

  it("takes one fee for two agreements with no order between them", async () => {
    const piece = await seedDesign("ada", { published: true });
    // The first file was replaced before anyone bought it; only the second is ever ordered.
    await agree(piece.id, "2 hours", { file: "old-file" });
    await agree(piece.id, "1 hour");
    const order = await sale("bo", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: order.maker - FEE, stitchFeesCents: FEE });
  });

  it("takes one fee when one sale came before the first agreement and one after the second", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id, "3 hours", { file: "old-file" });
    await agree(piece.id, "1 hour");
    const early = await sale("bo", [piece]);
    await setOrder(early.orderId, { ago: "4 hours" });
    // It carried the first file (a practice order, say), but before that file was agreed.
    await carried(early.orderId, "old-file");
    const late = await sale("bo", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: early.maker + late.maker - FEE, stitchFeesCents: FEE });
  });

  it("takes nothing for a sale made before the agreement", async () => {
    const piece = await seedDesign("ada", { published: true });
    const order = await sale("bo", [piece]);
    await agree(piece.id, "-1 hour");
    expect(await earningsFor("ada")).toMatchObject({ owedCents: order.maker, stitchFeesCents: 0 });
  });

  it("takes nothing for a canceled or held order, and the next paid order pays it", async () => {
    for (const status of ["canceled", "needs_review"]) {
      await truncateAll();
      await seedUser("ada");
      await seedUser("bo");
      const piece = await seedDesign("ada", { published: true });
      await agree(piece.id);
      const first = await sale("bo", [piece]);
      await setOrder(first.orderId, { status });
      expect(await earningsFor("ada"), status).toMatchObject({ owedCents: 0, stitchFeesCents: 0 });
      const next = await sale("bo", [piece]);
      expect(await earningsFor("ada"), status).toMatchObject({ owedCents: next.maker - FEE, stitchFeesCents: FEE });
    }
  });

  it("comes out of the owner's own purchase like any sale", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id);
    const own = await sale("ada", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: own.maker - FEE, stitchFeesCents: FEE });
  });

  it("stays owed after a printed first sale is refunded in full or lost, and comes out of the next sale", async () => {
    for (const reverse of ["refund", "dispute"] as const) {
      await truncateAll();
      await seedUser("ada");
      await seedUser("bo");
      const piece = await seedDesign("ada", { published: true });
      await agree(piece.id);
      const first = await sale("bo", [piece]);
      await setOrder(first.orderId, { status: "shipped" });
      const orders = dbStore(await getSql());
      if (reverse === "refund") await orders.recordRefund(first.orderId, { amountRefundedCents: 9000, chargeAmountCents: 9000, refundedInFull: true });
      else await orders.recordDispute(first.orderId, { status: "lost", disputeId: "dp_1" });
      // Printful stitched it, so the fee is due, but the sale left nothing to take it from.
      expect(await earningsFor("ada"), reverse).toMatchObject({ owedCents: 0, takenBackCents: first.maker, stitchFeesCents: 0 });
      const next = await sale("bo", [piece]);
      expect(await earningsFor("ada"), reverse).toMatchObject({ owedCents: next.maker - FEE, takenBackCents: first.maker, stitchFeesCents: FEE });
    }
  });

  it("holds nothing back twice while the first sale is disputed, and takes the fee once it is won", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id);
    const first = await sale("bo", [piece]);
    const orders = dbStore(await getSql());
    await orders.recordDispute(first.orderId, { status: "open", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: 0, disputedCents: first.maker, stitchFeesCents: 0 });
    const next = await sale("bo", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: next.maker - FEE, disputedCents: first.maker, stitchFeesCents: FEE });
    await orders.recordDispute(first.orderId, { status: "won", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: first.maker + next.maker - FEE, disputedCents: 0, stitchFeesCents: FEE });
  });

  it("is not due for a file whose only order was refunded in full before it went to print", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id, "3 hours", { file: "old-file" });
    const first = await sale("bo", [piece]);
    await carried(first.orderId, "old-file");
    // Paid, but not with the printer yet when the refund lands, so it never goes to print.
    await setOrder(first.orderId, { status: "paid", ago: "2 hours" });
    await dbStore(await getSql()).recordRefund(first.orderId, { amountRefundedCents: 9000, chargeAmountCents: 9000, refundedInFull: true });
    // New art, a new agreement, and a sale that prints it: one fee, for the file Printful stitched.
    await agree(piece.id, "1 hour");
    const next = await sale("bo", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ owedCents: next.maker - FEE, stitchFeesCents: FEE });
    // Had the first order gone to print, both files were stitched, and both fees are due.
    await setOrder(first.orderId, { status: "shipped" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: next.maker - 2 * FEE, stitchFeesCents: 2 * FEE });
  });

  it("counts practice and live sales apart, each in its own mode", async () => {
    const piece = await seedDesign("ada", { published: true });
    await agree(piece.id);
    const practice = await sale("bo", [piece]);
    expect(await earningsFor("ada")).toMatchObject({ practice: true, owedCents: practice.maker - FEE, stitchFeesCents: FEE });
    vi.stubEnv("POD_MODE", "live");
    vi.stubEnv("PRINTFUL_API_KEY", "pf_test_key");
    expect(await earningsFor("ada")).toMatchObject({ practice: false, owedCents: 0, stitchFeesCents: 0 });
  });
});
