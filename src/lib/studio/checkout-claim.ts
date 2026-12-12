import { getSql } from "../db.ts";
import { PublicError } from "../errors.ts";

const HOLD_MS = 30 * 60 * 1000;

export const ALREADY_PAID_MESSAGE =
  "Your last checkout for this bag already went through. Check Orders before paying again.";
export const TRY_AGAIN_MESSAGE = "Checkout didn't start. Try again in a moment.";
/** For a page of another checkout, which may be another bag. */
export const PAYMENT_PENDING_MESSAGE =
  "A payment from your last checkout is still going through. Give it a minute, then refresh.";

/** Done with: the same bag again is a new order. */
const SETTLED = ["shipped", "delivered"];

/** An unpaid order that still has a Stripe page someone could pay. */
export type OpenCheckout = { id: string; sessionId: string; providerOrderId: string | null };

/**
 * Closes an old order's Stripe page and, once it is closed, the order and its draft.
 * Lives in orders.server.ts so this file stays free of Stripe and Printful.
 * Answers what Stripe said; throws when Stripe can't be reached.
 */
export type CloseCheckout = (order: OpenCheckout) => Promise<"expired" | "complete" | "open">;

/** Throw the buyer's sentence unless the old page is closed for good. */
export function assertClosed(
  state: "expired" | "complete" | "open",
  paidMessage = ALREADY_PAID_MESSAGE,
): void {
  if (state === "complete") throw new PublicError(paidMessage);
  if (state === "open") throw new PublicError(TRY_AGAIN_MESSAGE);
}

export type CheckoutReplay =
  | { mode: "sandbox"; orderId: string; totalCents: number }
  | { mode: "stripe"; orderId: string; totalCents: number; url: string };

type Claim =
  | { owner: true }
  | { owner: false; replay: CheckoutReplay | null };

/**
 * Take the one open slot for this account and cart. The loser is handed the winner's order.
 * A slot whose order was paid and not yet dealt with is refused, so a full bag is not paid for
 * twice; one whose order was canceled, or failed before anyone paid, is retaken once its page is shut. One whose hold or Stripe page ran
 * out is retaken only after its page is closed, so the same bag never has two payable pages.
 */
export async function claimCheckout(
  userId: string,
  key: string,
  orderId: string,
  close?: CloseCheckout,
): Promise<Claim> {
  const sql = await getSql();
  const inserted = await sql<{ order_id: string }>`
    insert into checkout_claims (user_id, idempotency_key, order_id)
    values (${userId}, ${key}, ${orderId})
    on conflict (user_id, idempotency_key) do nothing
    returning order_id
  `;
  if (inserted.length > 0) return { owner: true };
  const rows = await sql<{ order_id: string; created_at: string }>`
    select order_id, created_at from checkout_claims
    where user_id = ${userId} and idempotency_key = ${key}
  `;
  const row = rows[0];
  if (!row) return claimCheckout(userId, key, orderId, close);
  const retake = async () => {
    await sql`
      delete from checkout_claims
      where user_id = ${userId} and idempotency_key = ${key} and order_id = ${row.order_id}
    `;
    return claimCheckout(userId, key, orderId, close);
  };
  const orders = await sql<{
    status: string;
    paid: boolean;
    payment_session_id: string | null;
    provider_order_id: string | null;
    expired: boolean;
    handled: boolean;
    page_live: boolean;
  }>`
    select status, payment_status = 'paid' as paid, payment_session_id, provider_order_id,
      coalesce(payment_expires_at <= now(), false) as expired, shop_handled_at is not null as handled,
      -- Our own closes stamp payment_expires_at; pages from before it existed lasted 24 hours.
      payment_status = 'unpaid' and payment_session_id is not null
        and coalesce(payment_expires_at > now(), created_at > now() - interval '24 hours') as page_live
    from orders where id = ${row.order_id} and user_id = ${userId}
  `;
  const held = orders[0];
  const age = Date.now() - new Date(row.created_at).getTime();
  const open = held?.status === "awaiting_payment";
  // The payment decides, not the status: Printful can fail an unpaid draft. Once the shop has
  // refunded or sorted it out, or it shipped, the same bag again is a new order.
  const paid = held && (held.paid || held.status === "paid" || held.status === "submitted");
  if (held && !open && paid && !held.handled && !SETTLED.includes(held.status)) {
    throw new PublicError(ALREADY_PAID_MESSAGE);
  }
  // Printful can cancel or fail an unpaid draft without anyone closing its Stripe page.
  if (held && !open && held.page_live && held.payment_session_id && close) {
    assertClosed(
      await close({
        id: row.order_id,
        sessionId: held.payment_session_id,
        providerOrderId: held.provider_order_id,
      }),
    );
  }
  if (held && !open) return retake();
  // No order yet: the other tab is still opening it, unless that start died long ago.
  if (!held) return age > HOLD_MS ? retake() : { owner: false, replay: null };
  if (age > HOLD_MS || held.expired) {
    // Sandbox payment orders have no page to close.
    if (held.payment_session_id && close) {
      assertClosed(
        await close({
          id: row.order_id,
          sessionId: held.payment_session_id,
          providerOrderId: held.provider_order_id,
        }),
      );
    }
    return retake();
  }
  return { owner: false, replay: await readReplay(userId, row.order_id) };
}

export async function releaseCheckout(userId: string, key: string, orderId: string): Promise<void> {
  const sql = await getSql();
  await sql`
    delete from checkout_claims
    where user_id = ${userId} and idempotency_key = ${key} and order_id = ${orderId}
  `;
}

export async function readReplay(userId: string, orderId: string): Promise<CheckoutReplay | null> {
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    total_cents: number;
    checkout_url: string | null;
    status: string;
    payment_provider: string;
  }>`
    select id, total_cents, checkout_url, status, payment_provider
    from orders where id = ${orderId} and user_id = ${userId}
  `;
  const row = rows[0];
  if (!row || row.status !== "awaiting_payment") return null;
  const totalCents = Number(row.total_cents);
  // Payment, not printing, decides the replay: Stripe test cards print in sandbox but pay on Stripe.
  if (row.payment_provider === "sandbox") return { mode: "sandbox", orderId: row.id, totalCents };
  if (!row.checkout_url) return null;
  return { mode: "stripe", orderId: row.id, totalCents, url: row.checkout_url };
}

/** The other tab is still talking to the printer. Wait until its order is readable. */
export async function waitForReplay(userId: string, key: string): Promise<CheckoutReplay | null> {
  const sql = await getSql();
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const rows = await sql<{ order_id: string }>`
      select order_id from checkout_claims
      where user_id = ${userId} and idempotency_key = ${key}
    `;
    const orderId = rows[0]?.order_id;
    if (orderId) {
      const replay = await readReplay(userId, orderId);
      if (replay) return replay;
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return null;
}
