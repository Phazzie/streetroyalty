import { randomUUID } from "node:crypto";
import { sendHoldAlert, sendOrderMail, sendShopAlert } from "../email/order-mail.server.ts";
import { dbSource, getSql, type Sql } from "../db.ts";
import {
  CLAIMABLE,
  CLAIM_HOLD_MS,
  HOLDABLE,
  IN_PROGRESS,
  REFUNDED_UNPAID_NOTE,
  assertFulfillmentAllowed,
  assertLivePaymentHasPrinter,
  fulfillPaidOrder,
  processPrintfulWebhook,
  processStripeWebhook,
  purchasedLineKeys,
  recordPaidTax,
  settleCardPayment,
  statusesThatCanBecome,
  type FulfillmentOrder,
  type OrderStatus,
  type OrderStore,
} from "../pod/order-flow.ts";
import { getPodProvider, readStripeSecret } from "../pod/index.ts";
import type { PodProvider, Recipient } from "../pod/types.ts";
import {
  StripeError,
  TAX_CODES,
  checkoutSessionForPaymentIntent,
  createCheckoutSession,
  expireCheckoutSession,
  retrieveCheckoutSession,
  stripeTaxActive,
  taxCodeFor,
} from "../payments/stripe.ts";
import { isPublicHttpUrl, parseRecipient } from "./validate.ts";
import { runsShop } from "./admin.server.ts";
import type { OrderSummary } from "./models.ts";
import { heldNow } from "./shop-orders.ts";
import { shipToFrom } from "./order-words.ts";
import { priceCart } from "./cart.server.ts";
import { assertCheckoutStartAllowed } from "./checkout-limit.ts";
import {
  PAYMENT_PENDING_MESSAGE,
  TRY_AGAIN_MESSAGE,
  assertClosed,
  claimCheckout,
  releaseCheckout,
  waitForReplay,
  type CloseCheckout,
  type OpenCheckout,
} from "./checkout-claim.ts";
import { checkoutAttemptKey } from "./checkout-key.ts";
import { origin, readStudioConfig, sumCents } from "./shared.server.ts";
import { recordSaleSplits } from "../stores/stores.server.ts";
import { PublicError } from "../errors.ts";

/**
 * Printful statuses an order never leaves. Printful's notices can arrive out of order, so
 * a late one must not turn a canceled or fulfilled order back into a draft or pending one,
 * or an order Printful already has back into a draft: the board and the retry guard read it.
 */
const PRINTER_FINAL = ["canceled", "cancelled", "order_canceled", "fulfilled", "shipped"].join(",");

const TAX_CHECK_MS = 5 * 60 * 1000;
/** How old a reading of Stripe's tax setting may be and still stand in when Stripe can't be asked. */
const TAX_STANDS_IN_MS = 60 * 60 * 1000;
type TaxCheck = { key: string; at: number; active: boolean };
const TAX_CACHE = "__srStripeTax";

export const TAX_UNKNOWN_MESSAGE =
  "We couldn't work out sales tax just now, so nothing was charged. Try again in a minute.";

/**
 * Whether checkout adds sales tax, for test and live payments (sandbox has no Stripe).
 * - STRIPE_TAX=off: never. The shop's own choice.
 * - Otherwise Stripe's tax setting decides, read at most every 5 minutes per key: "active" taxes;
 *   anything else (Stripe Tax not set up yet) sells without tax, with a warning in live mode.
 * - A key Stripe says may not read the setting (401/403) sells without tax and logs that, so a
 *   restricted key can't stop every checkout. Any other refusal Stripe itself sent (a 4xx)
 *   sells without tax and logs it. A 4xx that isn't a Stripe error body fails closed.
 * - A timeout, a 5xx, a network error or a 429 that outlasted its retry uses the last reading if
 *   it is under an hour old. With none, checkout is refused before anything is made or charged:
 *   a sale never quietly drops tax that should apply.
 */
export async function collectsTax(
  secretKey: string,
  options: { live?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<boolean> {
  if (process.env.STRIPE_TAX?.trim().toLowerCase() === "off") return false;
  const live = options.live ?? /^[a-z]+_live_/.test(secretKey);
  const globals = globalThis as Record<string, unknown>;
  const key = secretKey.slice(-8);
  const last = globals[TAX_CACHE] as TaxCheck | undefined;
  const cached = last && last.key === key ? last : undefined;
  if (cached && Date.now() - cached.at < TAX_CHECK_MS) return cached.active;
  try {
    const active = await stripeTaxActive({ secretKey, fetchImpl: options.fetchImpl });
    globals[TAX_CACHE] = { key, at: Date.now(), active } satisfies TaxCheck;
    if (!active && live) console.warn("[stripe-tax] Stripe Tax is not active; live checkout runs without tax");
    return active;
  } catch (error) {
    const status = error instanceof StripeError ? error.status : undefined;
    const detail = { status, message: error instanceof Error ? error.message : String(error) };
    // Only Stripe's own refusal counts as one. A proxy's or Cloudflare's HTML page with a 4xx says
    // nothing about the tax setting, so it fails closed below.
    const stripeSaid = error instanceof StripeError && error.type !== undefined;
    if (stripeSaid && (status === 401 || status === 403)) {
      console.error("[stripe-tax] tax settings unreadable: key lacks permission; checkout runs without tax", detail);
      return false;
    }
    if (stripeSaid && status !== undefined && status >= 400 && status < 500 && status !== 429) {
      console.error("[stripe-tax] lookup refused; checkout runs without tax", detail);
      return false;
    }
    if (cached && Date.now() - cached.at < TAX_STANDS_IN_MS) {
      console.error("[stripe-tax] lookup failed; using the reading from the last hour", detail);
      return cached.active;
    }
    console.error("[stripe-tax] lookup failed; checkout refused", detail);
    throw new PublicError(TAX_UNKNOWN_MESSAGE, 503);
  }
}

/** Close an unpaid order's Stripe page; once Stripe says it is closed, cancel the order and its draft. */
async function closeCheckout(
  order: OpenCheckout,
  secretKey: string,
  provider: PodProvider,
): Promise<"expired" | "complete" | "open"> {
  let state: "expired" | "complete" | "open";
  try {
    state = await expireCheckoutSession(order.sessionId, { secretKey });
  } catch (error) {
    console.error("stripe checkout close failed", error instanceof Error ? error.message : error);
    throw new PublicError(TRY_AGAIN_MESSAGE);
  }
  if (state !== "expired") return state;
  const sql = await getSql();
  // The page is shut for good: say so, so nobody asks Stripe about it again.
  await sql`
    update orders set payment_expires_at = now()
    where id = ${order.id} and payment_session_id = ${order.sessionId}
      and (payment_expires_at is null or payment_expires_at > now())
  `;
  const changed = await sql<{ id: string }>`
    update orders set status = 'canceled', updated_at = now()
    where id = ${order.id} and status = 'awaiting_payment' and payment_status = 'unpaid'
      and payment_session_id = ${order.sessionId}
    returning id
  `;
  // Only the call that canceled the order lets go of its draft. A leftover draft is never billed.
  if (changed.length > 0 && order.providerOrderId) {
    await provider.cancelOrder(order.providerOrderId).catch((error: unknown) => {
      console.error("printful draft cancel failed", error instanceof Error ? error.message : error);
    });
  }
  return state;
}

/**
 * One payable Stripe page per account: close every page of this buyer's unpaid orders that may
 * still take a card before a new draft, whatever the order's status. Printful can cancel or fail
 * an unpaid draft without anyone closing its page.
 */
async function closeOtherCheckouts(userId: string, fence: number, close: CloseCheckout): Promise<void> {
  const sql = await getSql();
  // Pages made before payment_expires_at existed stay open for Stripe's old default, 24 hours.
  const open = await sql<{ id: string; payment_session_id: string; provider_order_id: string | null }>`
    select id, payment_session_id, provider_order_id from orders
    where user_id = ${userId} and payment_provider = 'stripe'
      and payment_status = 'unpaid' and payment_session_id is not null
      -- Never a page of an equal or newer start; null is an order from before the fence.
      and (fence_gen is null or fence_gen < ${fence})
      and (payment_expires_at > now()
        or (payment_expires_at is null and created_at > now() - interval '24 hours'))
  `;
  for (const row of open) {
    assertClosed(
      await close({ id: row.id, sessionId: row.payment_session_id, providerOrderId: row.provider_order_id }),
      PAYMENT_PENDING_MESSAGE,
    );
  }
}

/**
 * Bump this buyer's checkout counter and keep the number. Only the start holding the latest number
 * may publish its page, so of two starts the newest wins and the older closes its own page.
 */
async function takeCheckoutFence(userId: string): Promise<number> {
  const sql = await getSql();
  const rows = await sql<{ gen: number }>`
    insert into checkout_fences (user_id, gen) values (${userId}, 1)
    on conflict (user_id) do update set gen = checkout_fences.gen + 1, updated_at = now()
    returning gen
  `;
  return Number(rows[0]?.gen);
}

/** Stop a start a newer one has overtaken before it does any more work. */
async function assertFenceHeld(userId: string, fence: number): Promise<void> {
  const sql = await getSql();
  // A write, not a read: it finds the row only while this start still holds the latest number.
  const held = await sql<{ gen: number }>`
    update checkout_fences set updated_at = now()
    where user_id = ${userId} and gen = ${fence}
    returning gen
  `;
  if (held.length === 0) throw new PublicError(TRY_AGAIN_MESSAGE);
}

/** The longest a shopper waits for checkout to start. Past it the start undoes its own draft and page. */
export const CHECKOUT_DEADLINE_MS = 60_000;
export const CHECKOUT_LATE_MESSAGE = "Checkout took too long, and nothing was charged. Try again in a minute.";

type CheckoutStart = Awaited<ReturnType<typeof runCheckout>>;

/**
 * Starts checkout, answering within one overall deadline. Each Printful and Stripe call has its
 * own time limit, but a few in a row could still keep a shopper waiting, so past the deadline
 * the shopper is told to try again and the start, wherever it is, cancels its own draft, order
 * and page at its next step.
 */
export async function startCheckout(
  userId: string,
  input: { recipient: unknown; shippingMethod: string },
  options: { deadlineMs?: number } = {},
): Promise<CheckoutStart> {
  const deadline = Date.now() + (options.deadlineMs ?? CHECKOUT_DEADLINE_MS);
  // A saved bag can reach checkout before any rack page has settled the label's pieces.
  const { ensureLabelStock } = await import("../label/stock.server.ts");
  await ensureLabelStock();
  const run = runCheckout(userId, input, deadline);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new PublicError(CHECKOUT_LATE_MESSAGE, 504)), Math.max(0, deadline - Date.now()));
  });
  try {
    return await Promise.race([run, late]);
  } catch (error) {
    // A start still running past the deadline ends in its own catch, which cleans up after it.
    if (error instanceof PublicError && error.message === CHECKOUT_LATE_MESSAGE) {
      run.catch(() => undefined);
      console.error("[checkout] gave up at the deadline");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function runCheckout(
  userId: string,
  input: { recipient: unknown; shippingMethod: string },
  deadline: number,
) {
  /** Stops a start that ran past its deadline before it does any more. */
  const inTime = () => {
    if (Date.now() > deadline) throw new PublicError(CHECKOUT_LATE_MESSAGE, 504);
  };
  const recipient: Recipient = parseRecipient(input.recipient);
  const config = readStudioConfig();
  assertLivePaymentHasPrinter(config.podMode, config.paymentsMode);
  // A live draft bills the print wallet once it is confirmed. Sandbox payment must not open one.
  assertFulfillmentAllowed(config.podMode, config.paymentsMode);
  // A missing or wrong-kind Stripe key fails before any draft or order row exists.
  const stripeKey = config.paymentsMode === "sandbox" ? null : readStripeSecret(config.paymentsMode);
  // A line that prints more than one spot already carries one file per spot.
  const { provider, lines } = await priceCart(userId);
  const close: CloseCheckout | undefined = stripeKey
    ? (order) => closeCheckout(order, stripeKey, provider)
    : undefined;
  if (
    config.podMode === "live" &&
    lines.some(
      (line) =>
        !isPublicHttpUrl(line.fileUrl) || line.files?.some((file) => !isPublicHttpUrl(file.url)),
    )
  ) {
    throw new Error("Set APP_PUBLIC_URL so Printful can download print files.");
  }
  const rates = await provider.shippingRates({
    recipient,
    currency: "USD",
    items: lines.map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
      retailCents: line.unitCents,
    })),
  });
  const rate = rates.find((item) => item.id === input.shippingMethod);
  if (!rate) throw new PublicError("Pick a shipping method from the quote.");
  // Whether to add tax is settled before any draft, order row or start is counted, so a tax
  // lookup that can't be answered leaves nothing to undo.
  const taxed = stripeKey ? await collectsTax(stripeKey, { live: config.paymentsMode === "live" }) : false;
  const subtotalCents = sumCents(lines);
  const totalCents = subtotalCents + rate.rateCents;
  const idempotencyKey = checkoutAttemptKey(userId, lines, rate.id, recipient);
  const orderId = crypto.randomUUID();
  const claim = await claimCheckout(userId, idempotencyKey, orderId, close);
  if (!claim.owner) {
    const replay = claim.replay ?? (await waitForReplay(userId, idempotencyKey));
    if (!replay) throw new PublicError(TRY_AGAIN_MESSAGE);
    return replay.mode === "stripe"
      ? {
          mode: "stripe" as const,
          orderId: replay.orderId,
          url: replay.url,
          totalCents: replay.totalCents,
        }
      : { mode: "sandbox" as const, orderId: replay.orderId, totalCents: replay.totalCents };
  }
  let draftId: string | null = null;
  let sessionId: string | null = null;
  try {
    // Count only the request that owns the slot, after the cart has a price and before a draft.
    await assertCheckoutStartAllowed(config.podMode, config.paymentsMode, userId);
    const fence = close ? await takeCheckoutFence(userId) : null;
    if (close && fence !== null) {
      await assertFenceHeld(userId, fence);
      await closeOtherCheckouts(userId, fence, close);
    }
    const draft = await provider.createDraftOrder({
      externalId: orderId,
      recipient,
      shippingMethod: rate.id,
      currency: "USD",
      items: lines.map((line) => ({
        externalId: `${orderId}:${line.designId}:${line.variantId}`,
        variantId: line.variantId,
        quantity: line.quantity,
        retailCents: line.unitCents,
        name: line.title,
        placement: line.placement,
        technique: line.technique,
        fileUrl: line.fileUrl,
        printArea: line.printArea,
        files: line.files,
      })),
    });
    draftId = draft.id;
    inTime();
    const sql = await getSql();
    const itemsJson = JSON.stringify(
      lines.map((line) => ({
        title: line.title,
        designId: line.designId,
        variantId: line.variantId,
        quantity: line.quantity,
        variantLabel: line.variantLabel,
        unitCents: line.unitCents,
        templateId: line.templateId,
        provider: line.provider,
        providerCatalogId: line.providerCatalogId,
        providerVariantId: line.providerVariantId,
      })),
    );
    await sql`
      insert into orders (
        id, user_id, status, currency, subtotal_cents, shipping_cents, total_cents, shipping_method,
        recipient_json, items_json, provider, provider_order_id, provider_status, payment_provider,
        payment_status, sandbox, idempotency_key, fence_gen
      ) values (
        ${orderId}, ${userId}, 'awaiting_payment', 'USD', ${subtotalCents}, ${rate.rateCents}, ${totalCents}, ${rate.id},
        ${JSON.stringify(recipient)}, ${itemsJson}, ${provider.id}, ${draft.id}, 'draft',
        ${config.paymentsMode === "sandbox" ? "sandbox" : "stripe"}, 'unpaid', ${config.podMode === "sandbox"},
        ${idempotencyKey}, ${fence}
      )
    `;
    // Who gets what from each line, written once with the order. No money moves from here.
    await recordSaleSplits(
      sql,
      orderId,
      lines.map((line) => ({
        designId: line.designId,
        variantId: line.variantId,
        quantity: line.quantity,
        unitCents: line.unitCents,
        makingCents: line.makingCents,
        makerId: line.makerId,
        printFileIds: line.printFileIds,
      })),
      rate.rateCents,
    );
    if (config.paymentsMode === "sandbox") {
      inTime();
      return { mode: "sandbox" as const, orderId, totalCents };
    }
    const secret = readStripeSecret(config.paymentsMode);
    const base = origin();
    const session = await createCheckoutSession(
      {
        orderId,
        currency: "USD",
        lines: [
          ...lines.map((line) => ({
            name: line.title,
            quantity: line.quantity,
            unitAmountCents: line.unitCents,
            taxCode: taxCodeFor(line.productType),
          })),
          {
            name: rate.name,
            quantity: 1,
            unitAmountCents: rate.rateCents,
            taxCode: TAX_CODES.shipping,
          },
        ],
        successUrl: `${base}/orders?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${base}/checkout?canceled=1`,
        customerEmail: recipient.email,
        taxShipTo: taxed
          ? {
              name: recipient.name,
              line1: recipient.address1,
              line2: recipient.address2,
              city: recipient.city,
              state: recipient.stateCode,
              postalCode: recipient.zip,
              country: recipient.countryCode,
              phone: recipient.phone,
            }
          : undefined,
      },
      { secretKey: secret },
    ).catch((error: unknown) => {
      // Once tax is on, nothing falls back to an untaxed page: the start fails, in plain words
      // when Stripe can't place the address for tax.
      if (error instanceof StripeError && error.code === "customer_tax_location_invalid") {
        console.error("[checkout] Stripe could not place the address for tax", { orderId, message: error.message });
        throw new PublicError("We couldn't work out tax for that address. Check the street, city, state and ZIP.");
      }
      throw error;
    });
    sessionId = session.id;
    inTime();
    await sql`
      update orders set payment_session_id = ${session.id},
        payment_expires_at = ${new Date(session.expiresAt).toISOString()}::timestamptz, updated_at = now()
      where id = ${orderId} and user_id = ${userId}
    `;
    // Publish only while this start is still the newest and its order still open. A newer start
    // that missed this page (it had no session yet) took the fence, so this start closes its own.
    const published = await sql<{ id: string }>`
      update orders set checkout_url = ${session.url}
      where id = ${orderId} and user_id = ${userId} and status = 'awaiting_payment'
        and exists (select 1 from checkout_fences where user_id = ${userId} and gen = ${fence})
      returning id
    `;
    if (published.length === 0) throw new PublicError(TRY_AGAIN_MESSAGE);
    // The shopper may already have been told this start ran late while those writes ran: then it
    // closes its own page and draft instead of leaving them open behind the timeout.
    inTime();
    return { mode: "stripe" as const, orderId, url: session.url, totalCents };
  } catch (error) {
    // Each step of the clean-up is logged, never swallowed, and none of them can replace the
    // reason the start failed: that is what the shopper is told.
    const failed = (what: string, cause: unknown) =>
      console.error(`[checkout] ${what}`, {
        orderId,
        draftId,
        message: cause instanceof Error ? cause.message : String(cause),
      });
    await releaseCheckout(userId, idempotencyKey, orderId).catch((cause: unknown) => failed("claim release failed", cause));
    // Nobody may pay a page for an order that is about to be canceled.
    let shut = false;
    if (sessionId && stripeKey) {
      const closing = sessionId;
      await expireCheckoutSession(closing, { secretKey: stripeKey }).then(
        (state) => {
          shut = state === "expired";
        },
        (closeError: unknown) => {
          // The order is canceled but its page may still take a card; a late payment is held for review.
          console.error(
            "stripe checkout close failed after a failed start",
            closing,
            closeError instanceof Error ? closeError.message : closeError,
          );
        },
      );
    }
    if (draftId) await provider.cancelOrder(draftId).catch((cause: unknown) => failed("draft cancel failed", cause));
    try {
      const sql = await getSql();
      // A page left open here is closed by the next checkout, which looks for canceled orders' live pages.
      await sql`
        update orders set status = 'canceled', checkout_url = null, updated_at = now(),
          payment_expires_at = case when ${shut}::boolean then now() else payment_expires_at end
        where id = ${orderId} and user_id = ${userId}
      `;
    } catch (cause) {
      failed("order cancel failed", cause);
    }
    if (error instanceof Error) throw error;
    throw new PublicError(TRY_AGAIN_MESSAGE);
  }
}

/** What the shop reads when Printful fails an order it already took: Printful's own reason when it gave one. */
function printerFailureNote(patch: { providerStatus?: string; failureReason?: string }): string {
  const said = patch.failureReason?.trim();
  return said
    ? `Printful reported it failed after it was sent: ${said}`.slice(0, 500)
    : `Printful reported it failed after it was sent (${patch.providerStatus ?? "no status"}).`;
}

/** Printful's reason for canceling, for the shop's ticket. Null keeps whatever note the order had. */
function printerCancelNote(patch: { failureReason?: string }): string | null {
  const said = patch.failureReason?.trim();
  return said ? `Printful canceled it: ${said}`.slice(0, 500) : null;
}

/** The SQL order store. Exported so the store contract can run against it. */
export function dbStore(sql: Sql): OrderStore {
  return {
    async getOrder(id) {
      const rows = await sql<
        FulfillmentOrder & { provider_order_id: string | null; payment_status: string }
      >`
        select id, status, payment_status, total_cents, provider_order_id,
          -- The same stop rule as claimForPrint: refunded, disputed (open or lost), or handled.
          (shop_handled_at is not null or refunded_cents > 0 or coalesce(dispute_status in ('open', 'lost'), false)) as stopped
        from orders where id = ${id}
      `;
      const row = rows[0] as Record<string, unknown> | undefined;
      if (!row) return null;
      return {
        id: String(row.id),
        status: String(row.status) as OrderStatus,
        paymentStatus: row.payment_status === "paid" ? "paid" : "unpaid",
        totalCents: Number(row.total_cents),
        providerOrderId: row.provider_order_id ? String(row.provider_order_id) : null,
        ...(row.stopped === true ? { stopped: true as const } : {}),
      };
    },
    async findByExternalId(externalId) {
      return this.getOrder(externalId);
    },
    async findByProviderOrderId(providerOrderId) {
      const rows = await sql<{
        id: string;
      }>`select id from orders where provider_order_id = ${providerOrderId} limit 1`;
      if (!rows[0]) return null;
      return this.getOrder(rows[0].id);
    },
    async claimForPrint(id) {
      // One statement, so Postgres picks a single winner among callers that arrive together.
      const staleBefore = new Date(Date.now() - CLAIM_HOLD_MS).toISOString();
      const claimed = await sql<{ id: string }>`
        update orders
        set status = 'paid', payment_status = 'paid', updated_at = now()
        where id = ${id}
          -- Once the shop has dealt with an order, any refund, or an open or lost dispute: nothing prints it.
          and shop_handled_at is null and refunded_cents = 0
          and (dispute_status is null or dispute_status not in ('open', 'lost'))
          and (
            status = any(string_to_array(${CLAIMABLE.join(",")}, ','))
            or (status = 'paid' and updated_at < ${staleBefore}::timestamptz)
          )
        returning id
      `;
      return claimed.length === 1;
    },
    async markSubmitted(id, providerStatus) {
      await sql`
        update orders
        set status = 'submitted', payment_status = 'paid', failure_reason = null, provider_status = ${providerStatus}, updated_at = now(),
          -- A refund that landed mid-send marked it handled; Printful has it now, so it goes back on the board.
          shop_handled_at = case when refunded_cents > 0 then null else shop_handled_at end
        where id = ${id}
      `;
      await sendOrderMail(sql, id, "placed");
    },
    async markFulfillmentFailed(id, reason) {
      await sql`
        update orders
        set status = 'failed', payment_status = 'paid', failure_reason = ${reason.slice(0, 500)}, updated_at = now()
        where id = ${id} and status not in ('submitted', 'shipped', 'delivered')
      `;
      await sendShopAlert(sql, id);
    },
    async recordTax(id, taxCents) {
      // Leaves updated_at alone: it times the print claim, and a retry writing the tax
      // must not make a dead claim look fresh.
      await sql`update orders set tax_cents = ${taxCents} where id = ${id}`;
    },
    async markNeedsReview(id, reason) {
      await sql`
        update orders
        set status = 'needs_review', payment_status = 'paid', failure_reason = ${reason.slice(0, 500)}, updated_at = now()
        where id = ${id} and status = any(string_to_array(${HOLDABLE.join(",")}, ','))
      `;
      await sendShopAlert(sql, id);
    },
    async applyProviderUpdate(id, patch) {
      // The legal-move check is part of the write. A check made on an earlier read
      // lets two updates that arrive together land in the wrong order.
      const next = patch.status ?? null;
      const from = next ? statusesThatCanBecome(next).join(",") : "";
      await sql`
        update orders set
          status = case
            when ${next}::text is not null and status = any(string_to_array(${from}, ',')) then ${next}::text
            else status
          end,
          provider_status = case
            when ${patch.providerStatus ?? null}::text is null then provider_status
            when lower(coalesce(provider_status, '')) = any(string_to_array(${PRINTER_FINAL}, ','))
              and lower(${patch.providerStatus ?? null}::text) <> all(string_to_array(${PRINTER_FINAL}, ',')) then provider_status
            when lower(${patch.providerStatus ?? null}::text) = 'draft' and lower(coalesce(provider_status, '')) not in ('', 'draft')
              then provider_status
            else ${patch.providerStatus ?? null}::text
          end,
          -- Every expression here reads the row as it was, so this only fires on the move into failed.
          failure_reason = case
            when ${next}::text = 'failed' and status <> 'failed' and status = any(string_to_array(${from}, ','))
              then ${printerFailureNote(patch)}::text
            when ${next}::text = 'canceled' and status <> 'canceled' and status = any(string_to_array(${from}, ','))
              then coalesce(${printerCancelNote(patch)}::text, failure_reason)
            else failure_reason
          end,
          -- Printful canceling a paid order the shop had handled (a failure sorted out) is news:
          -- back on the rail, unless it was refunded in full.
          shop_handled_at = case
            when ${next}::text = 'canceled' and status <> 'canceled' and status = any(string_to_array(${from}, ','))
              and payment_status = 'paid' and refunded_cents < total_cents + tax_cents then null
            else shop_handled_at
          end,
          tracking_number = coalesce(${patch.trackingNumber ?? null}, tracking_number),
          tracking_url = coalesce(${patch.trackingUrl ?? null}, tracking_url),
          updated_at = now()
        where id = ${id}
      `;
      await sendOrderMail(sql, id, "shipped");
      await sendShopAlert(sql, id);
    },
    async hasEvent(id) {
      const rows = await sql<{ id: string }>`select id from webhook_events where id = ${id}`;
      return Boolean(rows[0]);
    },
    async recordEvent(id, provider, type) {
      await sql`
        insert into webhook_events (id, provider, event_type) values (${id}, ${provider}, ${type})
        on conflict (id) do nothing
      `;
    },
    async clearPurchasedLines(orderId) {
      const rows = await sql<{ user_id: string; items_json: string }>`
        select user_id, items_json from orders where id = ${orderId}
      `;
      const row = rows[0];
      if (!row) return;
      let parsed: unknown = [];
      try {
        parsed = JSON.parse(row.items_json);
      } catch {
        parsed = [];
      }
      for (const line of purchasedLineKeys(parsed)) {
        await sql`
          delete from cart_items
          where user_id = ${row.user_id} and design_id = ${line.designId} and variant_id = ${line.variantId}
        `;
      }
    },
    async recordPaymentIntent(id, paymentIntentId) {
      // Leaves updated_at alone, as recordTax does: it times the print claim.
      await sql`
        update orders set payment_intent_id = ${paymentIntentId}
        where id = ${id} and payment_intent_id is null
      `;
    },
    async findByPaymentIntent(paymentIntentId) {
      const rows = await sql<{ id: string }>`
        select id from orders where payment_intent_id = ${paymentIntentId} order by created_at limit 1
      `;
      return rows[0] ? this.getOrder(rows[0].id) : null;
    },
    async expireCheckout(id, sessionId) {
      const session = sessionId ?? null;
      // The page is shut for good either way, so the next checkout need not ask Stripe about it.
      await sql`
        update orders set payment_expires_at = now()
        where id = ${id} and payment_status = 'unpaid' and payment_session_id = ${session}
          and (payment_expires_at is null or payment_expires_at > now())
      `;
      const changed = await sql<{ id: string }>`
        update orders set status = 'canceled', updated_at = now()
        where id = ${id} and status = 'awaiting_payment' and payment_status = 'unpaid'
          and (payment_session_id is null or payment_session_id = ${session})
        returning id
      `;
      if (changed.length === 0) return false;
      await sql`delete from checkout_claims where order_id = ${id}`;
      return true;
    },
    async recordRefund(id, refund) {
      const amount = refund.amountRefundedCents;
      const charge = refund.chargeAmountCents ?? null;
      const flagged = refund.refundedInFull === true;
      const holdable = HOLDABLE.join(",");
      // One statement: every expression reads the row as it was. "In full" is the charge's own
      // flag or its own amount, never the order total.
      await sql`
        with next as (
          select o.id,
            ${flagged}::boolean or coalesce(greatest(o.refunded_cents, ${amount}) >= nullif(coalesce(${charge}::int, o.charged_cents), 0), false) as full_refund
          from orders o where o.id = ${id}
        )
        update orders o set
          charged_cents = coalesce(${charge}::int, o.charged_cents, case when ${flagged}::boolean then ${amount}::int end),
          refunded_cents = greatest(o.refunded_cents, ${amount}),
          refunded_at = coalesce(o.refunded_at, now()),
          -- Not with the printer yet: it never goes to print, and it leaves the shop's rail.
          shop_handled_at = case
            when next.full_refund and o.status not in ('submitted', 'shipped', 'delivered')
              then coalesce(o.shop_handled_at, now())
            else o.shop_handled_at
          end,
          -- Refunded before its payment was seen: held, so a late payment notice prints nothing.
          status = case
            when next.full_refund and o.payment_status = 'unpaid' and o.status = any(string_to_array(${holdable}, ','))
              then 'needs_review' else o.status
          end,
          failure_reason = case
            when next.full_refund and o.payment_status = 'unpaid' and o.status = any(string_to_array(${holdable}, ','))
              then ${REFUNDED_UNPAID_NOTE} else o.failure_reason
          end,
          payment_status = case
            when next.full_refund and o.status = any(string_to_array(${holdable}, ',')) then 'paid'
            else o.payment_status
          end
        from next where o.id = next.id
      `;
    },
    async recordDispute(id, dispute) {
      const at = dispute.createdAt == null ? null : new Date(dispute.createdAt).toISOString();
      // Each dispute keeps its own row. Lost is final for its row; a late "created" never
      // reopens a closed one (it changes nothing once the row exists).
      await sql`
        insert into order_disputes (dispute_id, order_id, status, dispute_created_at)
        values (${dispute.disputeId}, ${id}, ${dispute.status}, ${at}::timestamptz)
        on conflict (dispute_id) do update set
          status = case
            when excluded.status = 'open' or order_disputes.status = 'lost' then order_disputes.status
            else excluded.status
          end,
          dispute_created_at = coalesce(order_disputes.dispute_created_at, excluded.dispute_created_at),
          updated_at = now()
      `;
      // The order's dispute is derived from its rows: lost if any is lost, else open if any is
      // open, else won. Earnings and the print claim read this cache.
      await sql`
        update orders o set dispute_status = d.status, dispute_id = d.dispute_id, disputed_at = d.at
        from (
          select status, dispute_id, coalesce(dispute_created_at, updated_at) as at
          from order_disputes where order_id = ${id}
          order by case status when 'lost' then 0 when 'open' then 1 else 2 end,
            coalesce(dispute_created_at, updated_at) desc, dispute_id
          limit 1
        ) d
        where o.id = ${id}
      `;
    },
    async applyHold(id, hold) {
      // One statement, reading the row as it was. Leaves updated_at alone: it times the print claim.
      // An open hold keeps words a bare notice doesn't bring. A notice no newer than the open hold
      // (order_updated and the approval notice can share a second, or arrive out of order) only
      // fills in its blanks, and never moves the hold's time back or reopens a released one.
      const reason = hold.reason.slice(0, 500);
      const link = hold.link ?? null;
      const held = await sql<{ id: string }>`
        update orders set
          held_at = greatest(held_at, ${hold.at}::timestamptz),
          hold_reason = case
            when held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)
              and (held_at >= ${hold.at}::timestamptz or ${reason} = '')
              then coalesce(nullif(hold_reason, ''), ${reason})
            else ${reason}
          end,
          hold_link = case
            when held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)
              and (held_at >= ${hold.at}::timestamptz or ${link}::text is null)
              then coalesce(hold_link, ${link}::text)
            else ${link}
          end,
          -- A new hold is emailed again; more about the same hold is not.
          hold_alerted_at = case
            when held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at) then hold_alerted_at
          end
        where id = ${id} and payment_status = 'paid'
          and (hold_cleared_at is null or hold_cleared_at < ${hold.at}::timestamptz)
          and (held_at is null or held_at <= ${hold.at}::timestamptz
            or hold_cleared_at is null or hold_cleared_at < held_at)
        returning id
      `;
      // An order status alone has no words for the email; the hold notice brings them. Printful
      // repeats onhold with every change while it holds, so a hold email that found no mail sender
      // tries again on the next one, and only once the hold has words. A release never retries.
      if (held.length > 0 && !hold.statusOnly) await sendHoldAlert(sql, id);
      else await sendHoldAlert(sql, id, { withDetails: true });
    },
    async clearHold(id, at) {
      // Always the latest release seen, so one that arrives before its hold still ends it.
      await sql`
        update orders set hold_cleared_at = greatest(hold_cleared_at, ${at}::timestamptz)
        where id = ${id}
      `;
    },
  };
}

export async function completeSandboxPayment(userId: string, orderId: string) {
  const config = readStudioConfig();
  if (config.paymentsMode !== "sandbox") throw new PublicError("Sandbox payment is off.");
  const sql = await getSql();
  const rows = await sql<{
    id: string;
  }>`select id from orders where id = ${orderId} and user_id = ${userId}`;
  if (!rows[0]) throw new PublicError("Order not found.", 404);
  const result = await fulfillPaidOrder(dbStore(sql), getPodProvider(), {
    orderId,
    paid: true,
    podMode: config.podMode,
    paymentsMode: config.paymentsMode,
  });
  // A second click while the first is still going in is not a failure. The first one finishes the job.
  if (!result.ok && result.reason === IN_PROGRESS) return { orderId, status: "submitted" };
  if (!result.ok) {
    console.error("[sandbox-pay] the print order did not start", { orderId, reason: result.reason });
    throw new PublicError("Your payment went through, but the print order didn't start. Try again from your orders page.");
  }
  await dbStore(sql).clearPurchasedLines(orderId);
  return { orderId, status: "submitted" };
}

export async function syncStripeReturn(userId: string, sessionId: string) {
  const config = readStudioConfig();
  if (config.paymentsMode === "sandbox") throw new Error("Stripe is not configured.");
  const secret = readStripeSecret(config.paymentsMode);
  const session = await retrieveCheckoutSession(sessionId, { secretKey: secret });
  if (!session.orderId) throw new PublicError("That payment is not tied to an order.");
  const sql = await getSql();
  const rows = await sql<{
    id: string;
  }>`select id from orders where id = ${session.orderId} and user_id = ${userId}`;
  if (!rows[0]) throw new PublicError("Order not found.", 404);
  await recordPaidTax(dbStore(sql), session.orderId, session);
  if (session.paymentIntentId) await dbStore(sql).recordPaymentIntent(session.orderId, session.paymentIntentId);
  const result = await settleCardPayment(dbStore(sql), getPodProvider(), {
    orderId: session.orderId,
    paid: session.paid,
    amountCents: session.amountCents,
    taxCents: session.taxCents,
    podMode: config.podMode,
    paymentsMode: config.paymentsMode,
  });
  if (result.ok) await dbStore(sql).clearPurchasedLines(session.orderId);
  return result;
}

export async function listOrders(userId: string): Promise<OrderSummary[]> {
  const sql = await getSql();
  const rows = await sql<Record<string, unknown>>`
    select id, status, payment_status, currency, subtotal_cents, shipping_cents, total_cents, tax_cents, shipping_method,
      tracking_number, tracking_url, sandbox, created_at::text as created_at, items_json, refunded_cents, recipient_json, dispute_status,
      (held_at is not null and (hold_cleared_at is null or hold_cleared_at < held_at)) as held
    from orders where user_id = ${userId} order by created_at desc limit 40
  `;
  // Printful's words, its order number and its status word are the shop's, never the buyer's.
  return rows.map((row) => ({
    id: String(row.id),
    status: String(row.status),
    paymentStatus: String(row.payment_status),
    currency: String(row.currency),
    subtotalCents: Number(row.subtotal_cents),
    shippingCents: Number(row.shipping_cents),
    taxCents: Number(row.tax_cents ?? 0),
    totalCents: Number(row.total_cents),
    refundedCents: Number(row.refunded_cents ?? 0),
    shippingMethod: String(row.shipping_method),
    onHold: heldNow(row.held, String(row.status)),
    refundedInFull: Number(row.refunded_cents ?? 0) >= Number(row.total_cents) + Number(row.tax_cents ?? 0),
    disputed: row.dispute_status === "open" || row.dispute_status === "lost",
    trackingNumber: row.tracking_number ? String(row.tracking_number) : null,
    trackingUrl: row.tracking_url ? String(row.tracking_url) : null,
    sandbox: row.sandbox === true || row.sandbox === "t" || row.sandbox === "true",
    createdAt: String(row.created_at),
    items: JSON.parse(String(row.items_json)) as OrderSummary["items"],
    shipTo: shipToFrom(row.recipient_json),
  }));
}

export async function receiveStripeWebhook(
  rawBody: string,
  signature: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const sql = await getSql();
  const config = readStudioConfig();
  return processStripeWebhook({
    rawBody,
    signature,
    secret: process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? "",
    store: dbStore(sql),
    provider: getPodProvider(),
    podMode: config.podMode,
    paymentsMode: config.paymentsMode,
    findOrderForPaymentIntent:
      config.paymentsMode === "sandbox"
        ? undefined
        : (paymentIntentId) =>
            checkoutSessionForPaymentIntent(paymentIntentId, {
              secretKey: readStripeSecret(config.paymentsMode),
            }),
  });
}

/** The app_secrets row that holds the key Printful signs its webhooks with. */
const PRINTFUL_WEBHOOK_SECRET_ROW = "printful_webhook";
/** Held while a Connect webhooks press runs, so presses never overlap. */
const PRINTFUL_CONNECTING_ROW = "printful_webhook_connecting";

/**
 * The key Printful signs its webhooks with. The one saved when an admin last pressed
 * Connect webhooks comes first, because registering again gives Printful a new key and
 * the old one stops matching. PRINTFUL_WEBHOOK_SECRET in Vercel is used until then.
 * Empty when there is neither, and the webhook then refuses everything.
 */
export async function printfulWebhookSecret(sql?: Sql): Promise<string> {
  const db = sql ?? (await getSql());
  const rows = await db<{ value: string }>`select value from app_secrets where name = ${PRINTFUL_WEBHOOK_SECRET_ROW}`;
  return rows[0]?.value?.trim() || process.env.PRINTFUL_WEBHOOK_SECRET?.trim() || "";
}

export async function receivePrintfulWebhook(
  rawBody: string,
  signature: string | null,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const sql = await getSql();
  return processPrintfulWebhook({
    rawBody,
    signature,
    secret: await printfulWebhookSecret(sql),
    store: dbStore(sql),
  });
}

export async function readStudioAccess(userId: string): Promise<{ admin: boolean }> {
  return { admin: await runsShop(userId) };
}

export async function connectWebhooks(userId: string) {
  const access = await readStudioAccess(userId);
  if (!access.admin) throw new Error("Only a store admin can reconnect Printful webhooks.");
  const config = readStudioConfig();
  const url = `${origin()}/api/webhooks/printful`;
  if (config.podMode === "sandbox") {
    return { url, mode: "sandbox" as const, events: [] as string[], saved: false, lasting: false };
  }
  // Reach the database before asking Printful for a new key, so a database that is down
  // fails here, while Printful still holds the key the site already knows.
  const sql = await getSql();
  // One press at a time across every server: Printful's active key is the one from the
  // last registration it handled, so two overlapping presses could save the wrong one.
  const lease = randomUUID();
  const held = await sql<{ value: string }>`
    insert into app_secrets (name, value) values (${PRINTFUL_CONNECTING_ROW}, ${lease})
    on conflict (name) do update set value = excluded.value, updated_at = now()
    where app_secrets.updated_at < now() - interval '2 minutes'
    returning value
  `;
  if (held[0]?.value !== lease) {
    throw new Error("Connect webhooks is already running. Try again in a minute.");
  }
  let secret: string | undefined;
  let events: string[];
  try {
    const registration = await getPodProvider().registerWebhooks(url);
    events = registration.events;
    // Kept by the site itself, so nobody copies it into Vercel, and never sent to the browser.
    secret = registration.secretHex?.trim() || undefined;
    if (!secret) {
      // Printful moved to a new key without saying what it is, so the saved one is stale.
      // Drop it, so PRINTFUL_WEBHOOK_SECRET in Vercel (or nothing) decides instead.
      await sql`delete from app_secrets where name = ${PRINTFUL_WEBHOOK_SECRET_ROW}`;
    } else {
      try {
        await sql`
          insert into app_secrets (name, value) values (${PRINTFUL_WEBHOOK_SECRET_ROW}, ${secret})
          on conflict (name) do update set value = excluded.value, updated_at = now()
        `;
      } catch (error) {
        console.error("[printful] could not save the webhook key", error);
        throw new Error(
          "Printful gave a new signing key but the site could not save it. Press Connect webhooks again.",
        );
      }
    }
  } finally {
    await sql`delete from app_secrets where name = ${PRINTFUL_CONNECTING_ROW} and value = ${lease}`.catch(
      (error: unknown) => console.error("[printful] could not release the connect lease", error),
    );
  }
  if (!secret) return { url, mode: "live" as const, events, saved: false, lasting: false };
  // Without DATABASE_URL the key lives in memory and is gone when the site restarts.
  return { url, mode: "live" as const, events, saved: true, lasting: dbSource === "neon" };
}
