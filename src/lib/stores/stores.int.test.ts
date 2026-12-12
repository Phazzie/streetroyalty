import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { LABEL_MAKER } from "../label/launch.ts";
import { addToCart, listCart, priceCart } from "../studio/cart.server.ts";
import { getShopDesign } from "../studio/designs.server.ts";
import { completeSandboxPayment, dbStore, startCheckout } from "../studio/orders.server.ts";
import { truncateAll } from "../../test/db.ts";
import { RECIPIENT, TEE, seedDesign, seedUser } from "../../test/seed.ts";
import { floorCents } from "./pricing.ts";
import { earningsFor, ensureStore, setPiecePrice, storeIdFor } from "./stores.server.ts";

const TEE_PRICE = 4400; // the site price: wholesale 1975 at the 2.2 markup, rounded up
const TEE_MAKING = 1975;
const STANDARD = { recipient: RECIPIENT, shippingMethod: "STANDARD" };

async function splits(orderId: string) {
  const sql = await getSql();
  return sql<
    Record<string, unknown>
  >`select * from sale_splits where order_id = ${orderId} order by line_key`;
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("ada");
  await seedUser("bo");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a designer's store", () => {
  it("puts the designer's own name and logo on the piece, not the site's", async () => {
    const piece = await seedDesign("ada", { published: true });
    const sql = await getSql();
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    await sql`
      update stores set look_json = ${JSON.stringify({ accent: "#ffb020", logo })}
      where id = ${storeIdFor("ada")}
    `;
    await sql`
      insert into profiles (user_id, handle, display_name) values ('ada', 'ada', 'Moth & Rust')
      on conflict (user_id) do update set display_name = excluded.display_name
    `;
    const shown = await getShopDesign(piece.slug);
    expect(shown.store.brand).toEqual({ name: "Moth & Rust", mark: logo, accent: "#ffb020" });

    // A rename after the store opened shows on the next tag, as it does on the store page.
    await sql`update profiles set display_name = 'Moth and Rust' where user_id = 'ada'`;
    expect((await getShopDesign(piece.slug)).store.brand?.name).toBe("Moth and Rust");
  });

  it("opens the first time they publish, and the piece belongs to it", async () => {
    const piece = await seedDesign("ada", { published: true });
    const sql = await getSql();
    const [store] = await sql<{ id: string; kind: string; owner_id: string }>`select * from stores`;
    expect(store).toMatchObject({ id: storeIdFor("ada"), owner_id: "ada", kind: "designer" });
    const [row] = await sql<{
      store_id: string;
    }>`select store_id from designs where id = ${piece.id}`;
    expect(row?.store_id).toBe(storeIdFor("ada"));
  });

  it("is made once, even when asked for twice at the same time", async () => {
    await Promise.all([ensureStore("ada"), ensureStore("ada"), ensureStore("ada")]);
    const sql = await getSql();
    const rows = await sql<{ n: number }>`select count(*) as n from stores`;
    expect(rows[0]?.n).toBe(1);
  });

  it("brings pieces made before stores into the owner's store", async () => {
    const piece = await seedDesign("ada");
    const sql = await getSql();
    await sql`update designs set store_id = null where id = ${piece.id}`;
    await ensureStore("ada");
    const [row] = await sql<{
      store_id: string | null;
    }>`select store_id from designs where id = ${piece.id}`;
    expect(row?.store_id).toBe(storeIdFor("ada"));
  });

  it("is a house store for the label's own shop", async () => {
    await seedUser(LABEL_MAKER.id);
    expect((await ensureStore(LABEL_MAKER.id)).kind).toBe("house");
  });

  it("stays closed to new designers when the shop is invite-only", async () => {
    vi.stubEnv("STORE_SIGNUP", "admins");
    vi.stubEnv("STUDIO_ADMIN_EMAILS", "bo@example.com");
    await expect(seedDesign("ada", { published: true })).rejects.toThrow(/invite-only/);
    await expect(seedDesign("bo", { published: true })).resolves.toMatchObject({
      status: "published",
    });
  });
});

describe("the designer's own price", () => {
  it("is refused below the floor, so a piece never sells at a loss", async () => {
    const piece = await seedDesign("ada", { published: true });
    await expect(setPiecePrice("ada", piece.id, 1200)).rejects.toThrow(
      /lowest price for this piece is \$22/,
    );
  });

  it("can only be set by the piece's owner", async () => {
    const piece = await seedDesign("ada", { published: true });
    await expect(setPiecePrice("bo", piece.id, 5000)).rejects.toThrow(/not in your store/);
  });

  it("is what the bag, the piece page and checkout charge, and bigger sizes keep their surcharge", async () => {
    const piece = await seedDesign("ada", { published: true });
    const before = await getShopDesign(piece.slug);
    const sitePriceL =
      before.sizes.find((size) => size.variantId === TEE.otherSize)?.retailCents ?? 0;

    const set = await setPiecePrice("ada", piece.id, 4800);
    expect(set).toMatchObject({ unitCents: 4800, siteCents: TEE_PRICE, makingCents: TEE_MAKING });

    const after = await getShopDesign(piece.slug);
    expect(after.retailCents).toBe(4800);
    expect(after.sizes.find((size) => size.variantId === TEE.variantId)).toMatchObject({
      retailCents: 4800,
      makingCents: TEE_MAKING,
    });
    expect(after.sizes.find((size) => size.variantId === TEE.otherSize)?.retailCents).toBe(
      sitePriceL + 4800 - TEE_PRICE,
    );

    await addToCart("bo", piece.id, TEE.variantId);
    expect((await listCart("bo"))[0]?.unitCents).toBe(4800);
    const { lines } = await priceCart("bo");
    expect(lines[0]).toMatchObject({ unitCents: 4800, makingCents: TEE_MAKING, makerId: "ada" });
  });

  it("survives the designer saving the piece again", async () => {
    const piece = await seedDesign("ada", { published: true });
    await setPiecePrice("ada", piece.id, 4200);
    const { saveDesign } = await import("../studio/designs.server.ts");
    const saved = await saveDesign("ada", {
      id: piece.id,
      title: "Crown Tee Again",
      productId: TEE.productId,
      variantId: TEE.variantId,
      placement: "front",
      layers: piece.layers,
    });
    expect(saved.retailCents).toBe(4200);
  });

  it("is refused below a floor raised by a higher card fee setting", async () => {
    const piece = await seedDesign("ada", { published: true });
    vi.stubEnv("MONEY_CARD_FEE_PERCENT", "10");
    const raised = floorCents(TEE_MAKING, {
      houseBps: 0,
      minKeepCents: 0,
      fees: { cardFeeBps: 1000, cardFeeFixedCents: 30, shippingAllowanceCents: 2500 },
    });
    expect(raised).toBeGreaterThan(1800);
    await expect(setPiecePrice("ada", piece.id, 1800)).rejects.toThrow(
      `lowest price for this piece is $${raised / 100}.`,
    );
    await expect(setPiecePrice("ada", piece.id, raised)).resolves.toMatchObject({
      unitCents: raised,
    });
  });

  it("keeps a saved price when the fee goes up, and checkout charges the new floor", async () => {
    const piece = await seedDesign("ada", { published: true });
    await setPiecePrice("ada", piece.id, 2200);
    vi.stubEnv("MONEY_CARD_FEE_PERCENT", "10");
    const sql = await getSql();
    const [row] = await sql<{ retail_cents: number }>`
      select retail_cents from designs where id = ${piece.id}
    `;
    expect(Number(row?.retail_cents)).toBe(2200);
    await addToCart("bo", piece.id, TEE.variantId);
    const { lines } = await priceCart("bo");
    expect(lines[0]?.unitCents).toBeGreaterThan(2200);
  });
});

describe("the split of a sale", () => {
  it("is written per line when checkout starts, and only counts as owed once paid", async () => {
    const piece = await seedDesign("ada", { published: true });
    await setPiecePrice("ada", piece.id, 4500);
    await addToCart("bo", piece.id, TEE.variantId);
    await addToCart("bo", piece.id, TEE.variantId);

    const started = await startCheckout("bo", STANDARD);
    const [line] = await splits(started.orderId);
    const gross = 4500 * 2;
    // The card fee is on the whole charge, sandbox standard shipping (845) included.
    const fee = Math.round((gross + 845) * 0.029) + 30;
    expect(line).toMatchObject({
      design_id: piece.id,
      store_id: storeIdFor("ada"),
      store_kind: "designer",
      maker_id: "ada",
      quantity: 2,
      unit_cents: 4500,
      gross_cents: gross,
      making_cents: TEE_MAKING * 2,
      card_fee_cents: fee,
      house_bps: 0,
      house_cents: 0,
      maker_cents: gross - TEE_MAKING * 2 - fee,
    });

    expect(await earningsFor("ada")).toMatchObject({
      owedCents: 0,
      piecesSold: 0,
      waitingCents: gross - TEE_MAKING * 2 - fee,
    });
    await completeSandboxPayment("bo", started.orderId);
    expect(await earningsFor("ada")).toMatchObject({
      owedCents: gross - TEE_MAKING * 2 - fee,
      piecesSold: 2,
      waitingCents: 0,
      payouts: "record",
    });
    expect(await earningsFor("bo")).toMatchObject({ owedCents: 0, piecesSold: 0 });
  });

  it("takes the card fee at the rate in the settings", async () => {
    vi.stubEnv("MONEY_CARD_FEE_PERCENT", "3.5");
    vi.stubEnv("MONEY_CARD_FEE_FIXED_CENTS", "40");
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const [line] = await splits(started.orderId);
    // Two tees ship for 845 in sandbox standard, as in the test above.
    const fee = Math.round((TEE_PRICE * 2 + 845) * 0.035) + 40;
    expect(line).toMatchObject({
      card_fee_cents: fee,
      maker_cents: TEE_PRICE * 2 - TEE_MAKING * 2 - fee,
    });
  });

  it("takes the site's cut when one is set", async () => {
    vi.stubEnv("STORE_HOUSE_CUT_PERCENT", "10");
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const [line] = await splits(started.orderId);
    expect(line).toMatchObject({ house_bps: 1000, house_cents: TEE_PRICE / 10 });
  });

  it("never counts test-mode orders as real money once the shop is live", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    await completeSandboxPayment("bo", started.orderId);
    const practice = await earningsFor("ada");
    expect(practice.practice).toBe(true);
    expect(practice.owedCents).toBeGreaterThan(0);
    vi.stubEnv("POD_MODE", "live");
    expect(await earningsFor("ada")).toMatchObject({
      practice: false,
      owedCents: 0,
      piecesSold: 0,
    });
  });

  it("does not count an order held for a refund", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'needs_review', payment_status = 'paid' where id = ${started.orderId}`;
    expect(await earningsFor("ada")).toMatchObject({
      owedCents: 0,
      piecesSold: 0,
      waitingCents: 0,
    });
  });

  it("does not count canceled orders", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'canceled' where id = ${started.orderId}`;
    expect(await earningsFor("ada")).toMatchObject({ owedCents: 0, waitingCents: 0 });
  });
});

describe("refunds and disputes on a designer's earnings", () => {
  /** A paid sandbox order of one tee from each piece; answers the order and each line's maker cents. */
  async function paidOrder(buyer: string, pieces: { id: string }[]) {
    for (const piece of pieces) await addToCart(buyer, piece.id, TEE.variantId);
    const started = await startCheckout(buyer, STANDARD);
    await completeSandboxPayment(buyer, started.orderId);
    const lines = await splits(started.orderId);
    return { orderId: started.orderId, makers: lines.map((line) => Number(line.maker_cents)) };
  }
  const store = async () => dbStore(await getSql());

  it("owes nothing for an order refunded in full and shows it as taken back", async () => {
    const piece = await seedDesign("ada", { published: true });
    const { orderId, makers } = await paidOrder("bo", [piece]);
    const maker = makers[0] ?? 0;
    expect(maker).toBeGreaterThan(0);
    await (await store()).recordRefund(orderId, { amountRefundedCents: 9000, chargeAmountCents: 9000, refundedInFull: true });
    expect(await earningsFor("ada")).toMatchObject({
      owedCents: 0,
      takenBackCents: maker,
      disputedCents: 0,
      piecesSold: 0,
      waitingCents: 0,
    });
  });

  it("takes back the same share of every line for a partial refund, never another order's", async () => {
    const one = await seedDesign("ada", { published: true });
    const two = await seedDesign("ada", { published: true });
    const { orderId, makers } = await paidOrder("bo", [one, two]);
    await seedUser("cy");
    const other = await paidOrder("cy", [one]);
    const otherMaker = other.makers[0] ?? 0;
    // A $40 charge with $10 back: each line keeps floor(maker x 30 / 40).
    await (await store()).recordRefund(orderId, { amountRefundedCents: 1000, chargeAmountCents: 4000 });
    const kept = makers.map((maker) => Math.floor((maker * 3000) / 4000));
    const total = makers.reduce((sum, maker) => sum + maker, 0);
    expect(await earningsFor("ada")).toMatchObject({
      owedCents: kept[0]! + kept[1]! + otherMaker,
      takenBackCents: total - kept[0]! - kept[1]!,
      piecesSold: 3,
    });
  });

  it("holds the lines while a dispute is open, gives them back when won, and takes them when lost", async () => {
    const piece = await seedDesign("ada", { published: true });
    const { orderId, makers } = await paidOrder("bo", [piece]);
    const maker = makers[0] ?? 0;
    const orders = await store();

    await orders.recordDispute(orderId, { status: "open", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: 0, disputedCents: maker, takenBackCents: 0, piecesSold: 0 });

    await orders.recordDispute(orderId, { status: "won", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: maker, disputedCents: 0, takenBackCents: 0, piecesSold: 1 });

    await orders.recordDispute(orderId, { status: "open", disputeId: "dp_2" });
    await orders.recordDispute(orderId, { status: "lost", disputeId: "dp_2" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: 0, disputedCents: 0, takenBackCents: maker, piecesSold: 0 });
  });

  it("reverses a sale once when it is refunded and the dispute is lost too", async () => {
    const piece = await seedDesign("ada", { published: true });
    const { orderId, makers } = await paidOrder("bo", [piece]);
    const orders = await store();
    await orders.recordRefund(orderId, { amountRefundedCents: 2000, chargeAmountCents: 4000 });
    await orders.recordDispute(orderId, { status: "lost", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({ owedCents: 0, takenBackCents: makers[0] });
  });

  it("never touches another designer's earnings", async () => {
    const mine = await seedDesign("ada", { published: true });
    await seedUser("cy");
    const theirs = await seedDesign("cy", { published: true });
    const { orderId } = await paidOrder("bo", [mine]);
    const before = await earningsFor("cy");
    await paidOrder("bo", [theirs]);
    const cyOwed = (await earningsFor("cy")).owedCents;
    expect(cyOwed).toBeGreaterThan(before.owedCents);
    await (await store()).recordRefund(orderId, { amountRefundedCents: 9000, chargeAmountCents: 9000 });
    expect(await earningsFor("cy")).toMatchObject({ owedCents: cyOwed, takenBackCents: 0, disputedCents: 0 });
  });

  it("leaves an unpaid order refunded in full out of what is waiting", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'failed', payment_status = 'paid' where id = ${started.orderId}`;
    expect((await earningsFor("ada")).waitingCents).toBeGreaterThan(0);
    await (await store()).recordRefund(started.orderId, { amountRefundedCents: 9000, chargeAmountCents: 9000 });
    expect(await earningsFor("ada")).toMatchObject({ waitingCents: 0, owedCents: 0, takenBackCents: 0 });
  });
  it("applies refunds and disputes to a failed order's waiting share too", async () => {
    const piece = await seedDesign("ada", { published: true });
    await addToCart("bo", piece.id, TEE.variantId);
    const started = await startCheckout("bo", STANDARD);
    const sql = await getSql();
    await sql`update orders set status = 'failed', payment_status = 'paid' where id = ${started.orderId}`;
    const maker = Number((await splits(started.orderId))[0]?.maker_cents);
    const orders = await store();
    expect((await earningsFor("ada")).waitingCents).toBe(maker);

    await orders.recordRefund(started.orderId, { amountRefundedCents: 1000, chargeAmountCents: 4000 });
    expect(await earningsFor("ada")).toMatchObject({
      waitingCents: Math.floor((maker * 3000) / 4000),
      owedCents: 0,
      takenBackCents: 0,
    });

    await orders.recordDispute(started.orderId, { status: "open", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({ waitingCents: 0, disputedCents: maker });

    await orders.recordDispute(started.orderId, { status: "won", disputeId: "dp_1" });
    expect(await earningsFor("ada")).toMatchObject({
      waitingCents: Math.floor((maker * 3000) / 4000),
      disputedCents: 0,
    });

    await orders.recordDispute(started.orderId, { status: "lost", disputeId: "dp_2" });
    expect(await earningsFor("ada")).toMatchObject({ waitingCents: 0, disputedCents: 0, owedCents: 0 });
  });
});
