import { getSql } from "../db.ts";
import { CLAIM_HOLD_MS, IN_PROGRESS, fulfillPaidOrder } from "../pod/order-flow.ts";
import { getPodProvider } from "../pod/index.ts";
import type { ShopOrder, ShopOrderBoard } from "./models.ts";
import { dbStore, readStudioAccess } from "./orders.server.ts";
import { readStudioConfig } from "./shared.server.ts";
import { SHOP_ONLY, heldNow, sentToPrinter } from "./shop-orders.ts";
import { mailConfig } from "../email/send.server.ts";

async function assertRunsShop(userId: string): Promise<void> {
  const access = await readStudioAccess(userId);
  if (!access.admin) throw new Error(SHOP_ONLY);
}

function parse<T>(value: unknown, fallback: T): T {
  try {
    return JSON.parse(String(value)) as T;
  } catch {
    return fallback;
  }
}

function stalledBefore(): string {
  return new Date(Date.now() - CLAIM_HOLD_MS).toISOString();
}

/**
 * Why a paid order is on the board, first match wins. A row carries `total_cents` as what
 * the buyer paid (with tax) and `held` read in SQL. The board's where clause matches this.
 */
function stuckKind(row: Record<string, unknown>, stale: string): ShopOrder["stuck"] {
  const status = String(row.status);
  const open = !row.shop_handled_at;
  const refunded = Number(row.refunded_cents ?? 0);
  const refundedInFull = refunded >= Number(row.total_cents);
  // Money went back (any refund, or a dispute open or lost): a hold must not be approved.
  const moneyBack = refunded > 0 || disputed(row);
  const held = heldNow(row.held, status);
  if (open && status === "needs_review") return "needs_review";
  if (open && status === "failed") return sentToPrinter(row.provider_status) ? "printer" : "failed";
  if (open && status === "canceled" && sentToPrinter(row.provider_status) && !refundedInFull) return "canceled";
  if (open && ((status === "submitted" && refunded > 0 && refundedInFull) || (held && moneyBack))) return "refunded";
  if (held && !moneyBack) return "held";
  if (open && status === "paid" && new Date(String(row.updated_at)).getTime() < new Date(stale).getTime()) {
    return "stalled";
  }
  return null;
}

/** The buyer disputed the charge and it is not settled in the shop's favour. */
function disputed(row: Record<string, unknown>): boolean {
  return row.dispute_status === "open" || row.dispute_status === "lost";
}

function toShopOrder(row: Record<string, unknown>, stale: string): ShopOrder {
  const recipient = parse<{ name?: unknown; email?: unknown }>(row.recipient_json, {});
  const items = parse<unknown[]>(row.items_json, []);
  return {
    id: String(row.id),
    status: String(row.status),
    totalCents: Number(row.total_cents),
    currency: String(row.currency || "USD"),
    sandbox: row.sandbox === true || row.sandbox === "t" || row.sandbox === "true",
    buyerName: String(recipient.name ?? "").trim(),
    buyerEmail: String(recipient.email ?? "").trim(),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    providerStatus: row.provider_status ? String(row.provider_status) : null,
    printfulOrderId: row.provider_order_id ? String(row.provider_order_id) : null,
    holdReason: row.hold_reason ? String(row.hold_reason) : null,
    holdLink: row.hold_link ? String(row.hold_link) : null,
    disputed: disputed(row),
    trackingUrl: row.tracking_url ? String(row.tracking_url) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    items: (Array.isArray(items) ? items : []).map((item) => {
      const line = (item ?? {}) as Record<string, unknown>;
      return {
        title: String(line.title ?? "Piece"),
        quantity: Number(line.quantity ?? 1),
        variantLabel: String(line.variantLabel ?? ""),
      };
    }),
    stuck: stuckKind(row, stale),
  };
}

/**
 * Every paid order that is stuck, oldest first, then the latest paid orders. Stuck means
 * the printer refused it, the amount did not match, Printful canceled it before it was
 * refunded, Printful is holding it, it was refunded while Printful still has it, or a
 * print claim died partway and nothing has picked it up since.
 */
export async function listShopOrders(userId: string): Promise<ShopOrderBoard> {
  await assertRunsShop(userId);
  const sql = await getSql();
  const stale = stalledBefore();
  const stuck = await sql<Record<string, unknown>>`
    select id, status, (total_cents + tax_cents) as total_cents, refunded_cents, dispute_status, currency, sandbox, recipient_json, items_json,
      failure_reason, provider_status, provider_order_id, hold_reason, hold_link, tracking_url, shop_handled_at,
      (held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)) as held,
      created_at::text as created_at, updated_at::text as updated_at
    from orders
    where payment_status = 'paid' and (
      (status in ('failed', 'needs_review') and shop_handled_at is null)
      or (status = 'paid' and updated_at < ${stale}::timestamptz and shop_handled_at is null)
      or (status = 'canceled' and shop_handled_at is null and lower(coalesce(provider_status, '')) not in ('', 'draft')
        and refunded_cents < total_cents + tax_cents)
      or (status not in ('canceled', 'shipped', 'delivered') and held_at is not null
        and (hold_cleared_at is null or hold_cleared_at < held_at)
        -- Held after money went back shows as refunded, until the shop marks it handled.
        and (shop_handled_at is null or (refunded_cents = 0 and coalesce(dispute_status not in ('open', 'lost'), true))))
      or (status = 'submitted' and shop_handled_at is null and refunded_cents > 0 and refunded_cents >= total_cents + tax_cents)
    )
    order by created_at asc limit 200
  `;
  const recent = await sql<Record<string, unknown>>`
    select id, status, (total_cents + tax_cents) as total_cents, refunded_cents, dispute_status, currency, sandbox, recipient_json, items_json,
      failure_reason, provider_status, provider_order_id, hold_reason, hold_link, tracking_url, shop_handled_at,
      (held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)) as held,
      created_at::text as created_at, updated_at::text as updated_at
    from orders where payment_status = 'paid' order by created_at desc limit 25
  `;
  return {
    stuck: stuck.map((row) => toShopOrder(row, stale)),
    recent: recent.map((row) => toShopOrder(row, stale)),
    mailOn: mailConfig(process.env) !== null,
  };
}

/**
 * Sends a stuck, paid order to the printer again: one the printer refused, or one
 * whose print claim died partway. Any buyer's order, so only the shop can do it.
 */
export async function retryFulfillment(userId: string, orderId: string) {
  await assertRunsShop(userId);
  const config = readStudioConfig();
  const sql = await getSql();
  const rows = await sql<{
    status: string;
    payment_status: string;
    total_cents: number;
    updated_at: string;
    provider_status: string | null;
    shop_handled_at: unknown;
    refunded_cents: number;
    dispute_status: string | null;
  }>`
    select status, payment_status, total_cents, provider_status, shop_handled_at, updated_at::text as updated_at,
      refunded_cents, dispute_status
    from orders where id = ${orderId}
  `;
  const row = rows[0];
  if (!row) throw new Error("Order not found.");
  const stalled =
    row.status === "paid" &&
    new Date(row.updated_at).getTime() < new Date(stalledBefore()).getTime();
  if (row.payment_status !== "paid" || (row.status !== "failed" && !stalled)) {
    throw new Error("This order is not waiting on a print retry.");
  }
  if (row.shop_handled_at) {
    throw new Error("This order was marked handled, so it stays off the printer.");
  }
  if (Number(row.refunded_cents) > 0) {
    throw new Error("Stripe shows a refund on this order, so it stays off the printer.");
  }
  if (row.dispute_status === "open" || row.dispute_status === "lost") {
    throw new Error("The buyer disputed this charge, so it stays off the printer.");
  }
  if (row.status === "failed" && sentToPrinter(row.provider_status)) {
    throw new Error(
      "Printful already has this order. Sort it out in the Printful dashboard, then mark it handled.",
    );
  }
  const result = await fulfillPaidOrder(dbStore(sql), getPodProvider(), {
    orderId,
    paid: true,
    amountCents: Number(row.total_cents),
    podMode: config.podMode,
    paymentsMode: config.paymentsMode,
  });
  // Someone else (a payment notice, another tab) is sending it right now. Say so, not "sent".
  if (!result.ok && result.reason === IN_PROGRESS)
    return { orderId, status: "in_progress" as const };
  if (!result.ok) throw new Error(`The printer still did not take the order (${result.reason}).`);
  return { orderId, status: "submitted" as const };
}

/**
 * Takes a stuck order off the board once someone has dealt with it outside the site, such
 * as a refund in Stripe or a fix in the Printful dashboard. Its status stays what it was, so
 * the record is honest. A hold is ended instead, so a later hold from Printful puts it back.
 */
export async function markShopOrderHandled(userId: string, orderId: string) {
  await assertRunsShop(userId);
  const sql = await getSql();
  const [row] = await sql<Record<string, unknown>>`
    select status, (total_cents + tax_cents) as total_cents, refunded_cents, dispute_status, provider_status, shop_handled_at,
      (held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)) as held,
      updated_at::text as updated_at
    from orders where id = ${orderId} and payment_status = 'paid'
  `;
  const kind = row ? stuckKind(row, stalledBefore()) : null;
  // Each write checks again what the read saw, so a change in between is refused, not overwritten.
  const done =
    kind === "held"
      ? await sql<{ id: string }>`
          update orders set hold_cleared_at = greatest(held_at, now())
          where id = ${orderId} and payment_status = 'paid'
            and held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)
            -- Money that went back since the read makes it a refunded ticket, not a hold to end.
            and refunded_cents = 0 and (dispute_status is null or dispute_status not in ('open', 'lost'))
          returning id
        `
      : kind && kind !== "stalled"
        ? await sql<{ id: string }>`
            update orders set shop_handled_at = now()
            where id = ${orderId} and payment_status = 'paid' and status = ${String(row?.status)}
              and shop_handled_at is null
            returning id
          `
        : [];
  if (!done[0]) throw new Error("That order is not waiting on the shop.");
  return { orderId, handled: true as const };
}
