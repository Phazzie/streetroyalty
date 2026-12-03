import { getSql, type Sql } from "../db.ts";
import { HOUSE_MAKER_IDS } from "../label/launch.ts";
import { getPodProvider, readPodMode } from "../pod/index.ts";
import { formatMoney } from "../pod/money.ts";
import { isStudioAdmin } from "../studio/admin.ts";
import { activePrinter, catalogLookupId } from "../studio/garments.ts";
import { findVariant } from "../studio/garment-bridge.ts";
import { ownedDesign, type DesignRow } from "../studio/shared.server.ts";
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
  created_at: string;
  updated_at: string;
};

/** A store's id comes from its owner's, so two servers making it at once land on one row. */
export function storeIdFor(ownerId: string): string {
  return `st_${ownerId}`;
}

export function storeKindFor(ownerId: string): StoreKind {
  return HOUSE_MAKER_IDS.has(ownerId) ? "house" : "designer";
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
  const sql = await getSql();
  const rows = await sql<{
    email: string | null;
  }>`select email from "user" where "id" = ${ownerId}`;
  if (isStudioAdmin(rows[0]?.email, process.env.STUDIO_ADMIN_EMAILS)) return;
  throw new Error("New stores are invite-only right now. Ask the shop to let you in.");
}

export type SaleLine = {
  designId: string;
  variantId: string;
  colorwayId?: string | null;
  quantity: number;
  unitCents: number;
  makingCents: number;
  makerId: string;
};

export function saleLineKey(line: Pick<SaleLine, "designId" | "variantId" | "colorwayId">): string {
  return `${line.designId}:${line.variantId}${line.colorwayId ? `:${line.colorwayId}` : ""}`;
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
  const splits = splitOrder(keyed, settings.houseBps, shippingCents);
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
  payouts: "record";
};

export async function earningsFor(ownerId: string): Promise<Earnings> {
  // Test-mode orders never count as real money. In test mode they show, marked as practice.
  const practice = readPodMode(process.env) === "sandbox";
  const sql = await getSql();
  // Owed: paid and on its way to the buyer. Waiting: not paid yet, or paid but held at the
  // printer for a retry. A canceled order, or one held for a refund, counts for nothing.
  const rows = await sql<{ bucket: string; cents: number | string; pieces: number | string }>`
    select
      case
        when o.payment_status = 'paid' and o.status in ('paid', 'submitted', 'shipped', 'delivered') then 'owed'
        when o.status in ('draft', 'awaiting_payment', 'failed') then 'waiting'
        else 'none'
      end as bucket,
      coalesce(sum(s.maker_cents), 0) as cents,
      coalesce(sum(s.quantity), 0) as pieces
    from sale_splits s
    join orders o on o.id = s.order_id
    where s.maker_id = ${ownerId} and s.store_kind = 'designer' and o.sandbox = ${practice}
    group by 1
  `;
  const owed = rows.find((row) => row.bucket === "owed");
  const waiting = rows.find((row) => row.bucket === "waiting");
  return {
    owedCents: Number(owed?.cents ?? 0),
    practice,
    piecesSold: Number(owed?.pieces ?? 0),
    waitingCents: Number(waiting?.cents ?? 0),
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
