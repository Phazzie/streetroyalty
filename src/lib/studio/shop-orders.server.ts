import { getSql } from "../db.ts";
import { CLAIM_HOLD_MS, IN_PROGRESS, fulfillPaidOrder } from "../pod/order-flow.ts";
import { getPodProvider } from "../pod/index.ts";
import type { ShopOrder, ShopOrderBoard } from "./models.ts";
import { dbStore, readStudioAccess } from "./orders.server.ts";
import { readStudioConfig } from "./shared.server.ts";
import { SHOP_ONLY, sentToPrinter } from "./shop-orders.ts";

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

function toShopOrder(row: Record<string, unknown>, stale: string): ShopOrder {
  const recipient = parse<{ name?: unknown; email?: unknown }>(row.recipient_json, {});
  const items = parse<unknown[]>(row.items_json, []);
  const status = String(row.status);
  const updatedAt = String(row.updated_at);
  const handled = Boolean(row.shop_handled_at);
  let stuck: ShopOrder["stuck"] = null;
  if (!handled && status === "needs_review") stuck = status;
  if (!handled && status === "failed")
    stuck = sentToPrinter(row.provider_status) ? "printer" : "failed";
  if (!handled && status === "paid" && new Date(updatedAt).getTime() < new Date(stale).getTime()) {
    stuck = "stalled";
  }
  return {
    id: String(row.id),
    status,
    totalCents: Number(row.total_cents),
    currency: String(row.currency || "USD"),
    sandbox: row.sandbox === true || row.sandbox === "t" || row.sandbox === "true",
    buyerName: String(recipient.name ?? "").trim(),
    buyerEmail: String(recipient.email ?? "").trim(),
    failureReason: row.failure_reason ? String(row.failure_reason) : null,
    providerStatus: row.provider_status ? String(row.provider_status) : null,
    trackingUrl: row.tracking_url ? String(row.tracking_url) : null,
    createdAt: String(row.created_at),
    updatedAt,
    items: (Array.isArray(items) ? items : []).map((item) => {
      const line = (item ?? {}) as Record<string, unknown>;
      return {
        title: String(line.title ?? "Piece"),
        quantity: Number(line.quantity ?? 1),
        variantLabel: String(line.variantLabel ?? ""),
      };
    }),
    stuck,
  };
}

/**
 * Every paid order that is stuck, oldest first, then the latest paid orders.
 * Stuck means the printer refused it, the amount did not match, or a print claim
 * died partway and nothing has picked it up since.
 */
export async function listShopOrders(userId: string): Promise<ShopOrderBoard> {
  await assertRunsShop(userId);
  const sql = await getSql();
  const stale = stalledBefore();
  const stuck = await sql<Record<string, unknown>>`
    select id, status, (total_cents + tax_cents) as total_cents, currency, sandbox, recipient_json, items_json, failure_reason,
      provider_status, tracking_url, shop_handled_at, created_at::text as created_at, updated_at::text as updated_at
    from orders
    where payment_status = 'paid' and (
      (status in ('failed', 'needs_review') and shop_handled_at is null)
      or (status = 'paid' and updated_at < ${stale}::timestamptz and shop_handled_at is null)
    )
    order by created_at asc limit 200
  `;
  const recent = await sql<Record<string, unknown>>`
    select id, status, (total_cents + tax_cents) as total_cents, currency, sandbox, recipient_json, items_json, failure_reason,
      provider_status, tracking_url, shop_handled_at, created_at::text as created_at, updated_at::text as updated_at
    from orders where payment_status = 'paid' order by created_at desc limit 25
  `;
  return {
    stuck: stuck.map((row) => toShopOrder(row, stale)),
    recent: recent.map((row) => toShopOrder(row, stale)),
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
 * Takes a stuck order off the board once someone has dealt with it outside the
 * site, such as a refund in Stripe. Its status stays what it was, so the record is honest.
 */
export async function markShopOrderHandled(userId: string, orderId: string) {
  await assertRunsShop(userId);
  const sql = await getSql();
  const rows = await sql<{ id: string }>`
    update orders set shop_handled_at = now()
    where id = ${orderId} and payment_status = 'paid' and status in ('failed', 'needs_review')
      and shop_handled_at is null
    returning id
  `;
  if (!rows[0]) throw new Error("That order is not waiting on the shop.");
  return { orderId, handled: true as const };
}
