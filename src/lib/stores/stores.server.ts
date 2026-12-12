import { getSql, type Sql } from "../db.ts";
import { isHouseMaker } from "../brand/house.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import { formatMoney } from "../pod/money.ts";
import { runsShop } from "../studio/admin.server.ts";
import { activePrinter, catalogLookupId, findVariant } from "../studio/garment-bridge.ts";
import { ownedDesign, type DesignRow } from "../studio/shared.server.ts";
import { readMoneyFees } from "../made/money-settings.ts";
import { pricePiece, type PiecePrice } from "./price.server.ts";
import { splitOrder } from "./pricing.ts";
import { readStoreSettings } from "./settings.ts";

export type StoreKind = "house" | "designer";

export type StoreRow = {
  id: string;
  owner_id: string;
  name: string;
  kind: StoreKind;
  look_json: string;
  /** The store's brand kit, or null when no kit-aware code has saved it. Read it with storeKit. */
  kit_json: string | null;
  created_at: string;
  updated_at: string;
};

/** A store's id comes from its owner's, so two servers making it at once land on one row. */
export function storeIdFor(ownerId: string): string {
  return `st_${ownerId}`;
}

export function storeKindFor(ownerId: string): StoreKind {
  return isHouseMaker(ownerId) ? "house" : "designer";
}

async function nameFor(sql: Sql, ownerId: string): Promise<string> {
  const rows = await sql<{ display_name: string | null }>`
    select display_name from profiles where user_id = ${ownerId}
  `;
  const name = String(rows[0]?.display_name ?? "").trim();
  return name || "Maker";
}

/** The owner's store, made the first time it is needed. */
export async function ensureStore(ownerId: string): Promise<StoreRow> {
  const sql = await getSql();
  const id = storeIdFor(ownerId);
  const kind = storeKindFor(ownerId);
  const existing = await sql<StoreRow>`select * from stores where id = ${id}`;
  if (existing[0]) {
    if (existing[0].kind === kind) return existing[0];
    const fixed = await sql<StoreRow>`
      update stores set kind = ${kind}, updated_at = now() where id = ${id} returning *
    `;
    return fixed[0] ?? existing[0];
  }
  const name = await nameFor(sql, ownerId);
  await sql`
    insert into stores (id, owner_id, name, kind) values (${id}, ${ownerId}, ${name}, ${kind})
    on conflict do nothing
  `;
  // Pieces made before stores existed join the owner's store now.
  await sql`update designs set store_id = ${id} where user_id = ${ownerId} and store_id is null`;
  const rows = await sql<StoreRow>`select * from stores where id = ${id}`;
  if (!rows[0]) throw new Error("The store did not open.");
  return rows[0];
}

/** With STORE_SIGNUP=admins, only the house shops and studio admins may put pieces up. */
export async function assertMayOpenStore(ownerId: string): Promise<void> {
  if (readStoreSettings().signup === "open") return;
  if (storeKindFor(ownerId) === "house") return;
  if (await runsShop(ownerId)) return;
  throw new Error("New stores are invite-only right now. Ask the shop to let you in.");
}

export type SaleLine = {
  designId: string;
  variantId: string;
  quantity: number;
  unitCents: number;
  makingCents: number;
  makerId: string;
  /** The print files the line carries to the printer. A stitch file fee is due only for these. */
  printFileIds?: readonly string[];
};

export function saleLineKey(line: Pick<SaleLine, "designId" | "variantId">): string {
  return `${line.designId}:${line.variantId}`;
}

/**
 * Writes who gets what from each line of an order, once, when checkout starts. The rows
 * are never edited. What a designer is owed is read from the orders that were paid.
 */
export async function recordSaleSplits(
  sql: Sql,
  orderId: string,
  lines: readonly SaleLine[],
  shippingCents = 0,
) {
  const settings = readStoreSettings();
  const keyed = lines.map((line) => ({ ...line, key: saleLineKey(line) }));
  const splits = splitOrder(keyed, settings.houseBps, shippingCents, readMoneyFees());
  for (const [index, split] of splits.entries()) {
    const line = keyed[index];
    if (!line) continue;
    await sql`
      insert into sale_splits (
        order_id, line_key, design_id, store_id, store_kind, maker_id, quantity, unit_cents,
        gross_cents, making_cents, card_fee_cents, house_bps, house_cents, maker_cents
      ) values (
        ${orderId}, ${split.key}, ${line.designId}, ${storeIdFor(line.makerId)}, ${storeKindFor(line.makerId)},
        ${line.makerId}, ${split.quantity}, ${split.unitCents}, ${split.grossCents},
        ${split.makingCents}, ${split.cardFeeCents}, ${split.houseBps}, ${split.houseCents},
        ${split.makerCents}
      )
      on conflict do nothing
    `;
    for (const file of line.printFileIds ?? []) {
      await sql`
        insert into order_files (order_id, design_id, print_file_id)
        values (${orderId}, ${line.designId}, ${file})
        on conflict do nothing
      `;
    }
  }
}

export type Earnings = {
  /** Owed from paid orders. Nothing has been paid out: payouts are record-only for now. */
  owedCents: number;
  /** True while the shop is in test mode: these are practice orders, not money owed. */
  practice: boolean;
  piecesSold: number;
  /** Orders started but not paid yet. */
  waitingCents: number;
  /** Paid sales reversed by a refund (the same share of every line) or a lost dispute. */
  takenBackCents: number;
  /** Paid sales held while a buyer disputes the charge. Won gives them back. */
  disputedCents: number;
  /** Stitch file fees taken from what stitched pieces earned, already off owedCents. */
  stitchFeesCents: number;
  payouts: "record";
};

export async function earningsFor(ownerId: string): Promise<Earnings> {
  // Test-mode orders never count as real money. In test mode they show, marked as practice.
  const practice = readPodMode(process.env) === "sandbox";
  const sql = await getSql();
  // Owed: paid and on its way to the buyer. Waiting: not paid yet, or paid but held at the
  // printer for a retry. A canceled order, or one held for a refund, counts for nothing.
  // The per-order refund and dispute rule lives here once, in "ruled", so every reader of a
  // line's owed maker cents (4.3b's stitch fee) gets the same numbers. It applies to waiting
  // lines too: a refund shrinks them, a lost dispute or full refund empties them, an open
  // dispute holds them. sale_splits is never edited.
  //
  // Stitch file fees (stitch_fees, one row per stitched file the designer agreed to): a row
  // is due once its file was really ordered: an owed order of that piece, made at or after
  // the agreement, that carried that very file to the printer (order_files). Matching the
  // file, not the time, means a save made while an order was starting never loses the fee
  // of a file the order still sends. An order refunded in full
  // before it went to print never reached Printful, so it makes nothing due. Each piece pays
  // its due fees out of its own owed cents from its first due agreement on, never more than
  // it earned and never from another piece. A refunded or lost first sale keeps its fee due:
  // Printful stitched the file, so the piece's next sales cover it.
  const rows = await sql<{
    bucket: string;
    cents: number | string;
    taken: number | string;
    disputed: number | string;
    pieces: number | string;
    fees: number | string;
  }>`
    with lines as (
      select s.order_id, s.design_id, o.created_at, s.maker_cents, s.quantity, o.status, o.payment_status, o.dispute_status, o.refunded_cents,
        -- What the charge took; orders refunded before charged_cents existed fall back to the order.
        greatest(coalesce(o.charged_cents, o.total_cents + o.tax_cents), 0) as paid
      from sale_splits s
      join orders o on o.id = s.order_id
      where s.maker_id = ${ownerId} and s.store_kind = 'designer' and o.sandbox = ${practice}
    ),
    priced as (
      select *, least(refunded_cents, paid) as back,
        refunded_cents > 0 and refunded_cents >= paid as refunded_in_full
      from lines
    ),
    ruled as (
      select *,
        case
          when payment_status = 'paid' and status in ('paid', 'submitted', 'shipped', 'delivered') then 'owed'
          when status in ('draft', 'awaiting_payment', 'failed') then 'waiting'
          else 'none'
        end as bucket,
        case
          when dispute_status in ('open', 'lost') then 0
          when paid = 0 then maker_cents
          else floor(maker_cents::numeric * (paid - back) / paid)
        end as kept,
        case when dispute_status = 'open' then maker_cents else 0 end as held
      from priced
    ),
    due as (
      select f.design_id, sum(f.fee_cents) as fee, min(f.accepted_at) as since
      from stitch_fees f
      where f.maker_id = ${ownerId} and exists (
        select 1 from ruled r
        join order_files c on c.order_id = r.order_id and c.design_id = r.design_id
        where r.design_id = f.design_id and c.print_file_id = f.print_file_id
          and r.bucket = 'owed'
          and not (r.refunded_in_full and r.status = 'paid')
          and r.created_at >= f.accepted_at
      )
      group by f.design_id
    ),
    fees as (
      select coalesce(sum(least(d.fee, (
        select coalesce(sum(r.kept), 0) from ruled r
        where r.design_id = d.design_id and r.bucket = 'owed' and r.created_at >= d.since
      ))), 0) as cents
      from due d
    )
    select bucket,
      (select cents from fees) as fees,
      coalesce(sum(kept), 0) as cents,
      coalesce(sum(maker_cents - kept - held), 0) as taken,
      coalesce(sum(held), 0) as disputed,
      coalesce(sum(case when refunded_in_full or dispute_status in ('open', 'lost') then 0 else quantity end), 0) as pieces
    from ruled
    group by 1
  `;
  const owed = rows.find((row) => row.bucket === "owed");
  const waiting = rows.find((row) => row.bucket === "waiting");
  const owedCents = Number(owed?.cents ?? 0);
  const stitchFeesCents = Math.min(Number(rows[0]?.fees ?? 0), owedCents);
  return {
    owedCents: owedCents - stitchFeesCents,
    practice,
    piecesSold: Number(owed?.pieces ?? 0),
    waitingCents: Number(waiting?.cents ?? 0),
    // Taken back from what was owed; a waiting line that shrinks was never owed.
    takenBackCents: Number(owed?.taken ?? 0),
    disputedCents: Number(owed?.disputed ?? 0) + Number(waiting?.disputed ?? 0),
    stitchFeesCents,
    payouts: readStoreSettings().payouts,
  };
}

/** The price of a piece in the size it was made in, read from the printer's catalog now. */
export async function basePrice(row: DesignRow): Promise<PiecePrice> {
  const printer = activePrinter(readPodMode(process.env));
  const lookup = catalogLookupId(
    printer,
    row.template_id ?? row.product_id,
    row.provider_catalog_id,
  );
  if (!lookup) throw new Error("That piece is not on the printer's list right now.");
  const product = await getPodProvider().getProduct(lookup);
  // A piece saved in sandbox keeps its sandbox size id. Map it to the printer's before looking.
  const variant = findVariant(product, printer, row.variant_id);
  const price = variant ? pricePiece(row, product, variant) : null;
  if (!price) throw new Error("The printer has no price for that piece right now.");
  return price;
}

/**
 * The designer sets their own price. It is kept as a change on the site price, so every
 * size moves together, and it is refused below the floor.
 */
export async function setPiecePrice(
  ownerId: string,
  designId: string,
  priceCents: number,
): Promise<PiecePrice> {
  if (!Number.isFinite(priceCents) || priceCents <= 0) throw new Error("Type a price.");
  const asked = Math.round(priceCents);
  const sql = await getSql();
  const row = await ownedDesign(sql, ownerId, designId);
  if (!row) throw new Error("That piece is not in your store.");
  const price = await basePrice({ ...row, price_delta_cents: 0 });
  if (asked < price.floorCents) {
    throw new Error(`The lowest price for this piece is ${formatMoney(price.floorCents)}.`);
  }
  if (asked > 100_000) throw new Error("Keep the price under $1,000.");
  const store = await ensureStore(ownerId);
  const delta = asked - price.siteCents;
  await sql`
    update designs
    set price_delta_cents = ${delta}, retail_cents = ${asked}, store_id = ${store.id}, updated_at = now()
    where id = ${row.id} and user_id = ${ownerId}
  `;
  return { ...price, unitCents: asked };
}
