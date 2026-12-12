import type { PaymentsMode, PodProvider } from "./types.ts";
import { verifyPrintfulSignature } from "./signature.ts";
import { parseStripeEvent, verifyStripeSignature } from "../payments/stripe.ts";

export type OrderStatus =
  | "draft"
  | "awaiting_payment"
  | "paid"
  | "submitted"
  | "failed"
  | "needs_review"
  | "canceled"
  | "shipped"
  | "delivered";

export const ORDER_STATUSES: OrderStatus[] = [
  "draft",
  "awaiting_payment",
  "paid",
  "submitted",
  "failed",
  "needs_review",
  "canceled",
  "shipped",
  "delivered",
];

/** An order can be claimed for printing from these. Anything later already went to the printer or was stopped. */
export const CLAIMABLE: OrderStatus[] = ["draft", "awaiting_payment", "failed"];

/**
 * An order can be held for a human from these. Canceled is here because a
 * buyer can still pay a Stripe session for an order that was canceled after
 * the session was made, and that money has to be refunded by someone.
 */
export const HOLDABLE: OrderStatus[] = ["draft", "awaiting_payment", "failed", "canceled"];

/** Another caller holds the print claim right now. Ask again shortly. */
export const IN_PROGRESS = "in_progress";

/**
 * How long a claim holds before another paid signal may take it over, in case the first one died
 * mid-confirm. Longer than a confirm can take with every Printful time limit and retry used
 * (printful.ts `confirmWorstMs`, about 4.8 minutes; a test keeps them in step).
 */
export const CLAIM_HOLD_MS = 6 * 60 * 1000;

export type FulfillmentOrder = {
  id: string;
  status: OrderStatus;
  paymentStatus: "unpaid" | "paid";
  totalCents: number;
  providerOrderId: string | null;
  /** Refunded, disputed (open or lost) or marked handled by the shop: it never goes to print. */
  stopped?: true;
};

export type ProviderEvent = {
  id: string;
  type: string;
  orderExternalId?: string;
  providerOrderId?: string;
  providerStatus?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  /** Printful's own words when it fails, cancels or holds an order. */
  failureReason?: string;
  /** When Printful says it happened (ISO), or when it arrived if that can't be read. Holds settle by it. */
  occurredAt: string;
  /** The first approval sheet link, kept only when it is https on printful.com. For the shop only. */
  holdLink?: string;
};

export interface OrderStore {
  getOrder(id: string): Promise<FulfillmentOrder | null>;
  findByExternalId(externalId: string): Promise<FulfillmentOrder | null>;
  findByProviderOrderId(providerOrderId: string): Promise<FulfillmentOrder | null>;
  /**
   * Take the right to send this order to the printer, in one step, so that two
   * paid signals arriving together cannot both confirm it. True for exactly one
   * caller. The order reads `paid` while the claim is held.
   */
  claimForPrint(id: string): Promise<boolean>;
  markSubmitted(id: string, providerStatus: string): Promise<void>;
  /** Payment was captured but the printer rejected or dropped the confirm. Retryable. Not a refund. */
  markFulfillmentFailed(id: string, reason: string): Promise<void>;
  /** The captured amount does not match the order. Do not print. A human refunds in Stripe. */
  markNeedsReview(id: string, reason: string): Promise<void>;
  /** The sales tax Stripe collected on top of the order total. */
  recordTax(id: string, taxCents: number): Promise<void>;
  /** A status the order cannot legally move to is dropped. Tracking and printer status are kept either way. */
  applyProviderUpdate(
    id: string,
    patch: {
      status?: OrderStatus;
      providerStatus?: string;
      trackingNumber?: string;
      trackingUrl?: string;
      /** Printful's reason, kept as the order's failure note when it moves to failed. */
      failureReason?: string;
    },
  ): Promise<void>;
  hasEvent(id: string): Promise<boolean>;
  recordEvent(id: string, provider: string, type: string): Promise<void>;
  /** Drop the cart rows that this paid order just bought. */
  clearPurchasedLines(orderId: string): Promise<void>;
  /** Keep Stripe's PaymentIntent id, which refunds and disputes are found by. The first one stays. */
  recordPaymentIntent(id: string, paymentIntentId: string): Promise<void>;
  findByPaymentIntent(paymentIntentId: string): Promise<FulfillmentOrder | null>;
  /**
   * Stripe closed this order's page unpaid. Cancels it only while it still awaits that page
   * (or no page), unpaid, and frees its cart claim. True only for the call that canceled it.
   */
  expireCheckout(id: string, sessionId: string | undefined): Promise<boolean>;
  /**
   * Stripe's running refund total for the charge; it never goes down. Once the charge is
   * refunded in full, an order not yet with the printer never goes to print.
   */
  recordRefund(id: string, refund: ChargeRefund): Promise<void>;
  /**
   * One row per dispute: open starts it, won or lost closes it, lost is final, and a late open
   * changes nothing. The order reads lost if any dispute is lost, else open if any is open, else won.
   */
  recordDispute(
    id: string,
    dispute: { status: DisputeStatus; disputeId: string; /** The dispute's own created time, ms. */ createdAt?: number },
  ): Promise<void>;
  /**
   * Printful held this paid order at `at` (ISO). It lands only when no older than the last hold and
   * newer than the last release, so a late delivery never reopens a newer release. While a hold is
   * open, a notice with no words or sheet keeps the ones it has. The shop is told, unless the hold
   * is only an order status saying onhold: the hold notice itself brings the words for the email.
   */
  applyHold(id: string, hold: { at: string; reason: string; link?: string; statusOnly?: boolean }): Promise<void>;
  /** A hold ended at `at`. The latest release is kept even when it arrives before its hold. */
  clearHold(id: string, at: string): Promise<void>;
}

export type DisputeStatus = "open" | "won" | "lost";

export type ChargeRefund = {
  amountRefundedCents: number;
  /** What the charge took. Refunded in full is measured against this, never the order total. */
  chargeAmountCents?: number;
  /** Stripe's own `refunded` flag on the charge. */
  refundedInFull?: boolean;
};

/** Said on an order whose charge was refunded in full before its payment reached the site. */
export const REFUNDED_UNPAID_NOTE =
  "Stripe refunded this charge in full before its payment reached the site. Nothing was printed.";

/** Refunded in full, by the charge's own numbers. */
export function chargeRefundedInFull(refund: ChargeRefund, chargedCents?: number | null): boolean {
  if (refund.refundedInFull) return true;
  const charged = refund.chargeAmountCents ?? chargedCents;
  return charged != null && charged > 0 && refund.amountRefundedCents >= charged;
}

export type FulfillmentResult =
  { ok: true; action: "confirmed" | "ignored"; reason?: string } | { ok: false; reason: string };

const FORWARD: OrderStatus[] = [
  "draft",
  "awaiting_payment",
  "paid",
  "submitted",
  "shipped",
  "delivered",
];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  if (from === to) return true;
  if (from === "needs_review") return false;
  if (from === "failed" && to === "submitted") return true;
  if (to === "failed" || to === "canceled")
    return from !== "delivered" && from !== "canceled" && from !== "shipped";
  const fromRank = FORWARD.indexOf(from);
  const toRank = FORWARD.indexOf(to);
  if (fromRank < 0 || toRank < 0) return false;
  return toRank >= fromRank;
}

/**
 * Live Printful orders bill the store wallet the moment they are confirmed.
 * A sandbox payment must never be allowed to do that.
 */
export function assertFulfillmentAllowed(
  podMode: "live" | "sandbox",
  paymentsMode: PaymentsMode,
): void {
  if (podMode === "live" && paymentsMode !== "live") {
    throw new Error(
      "Practice payment (sandbox or a Stripe test card) cannot confirm a live print order.",
    );
  }
}

/** A card charge with no printer would take money and confirm an in-memory draft. */
export function assertLivePaymentHasPrinter(
  podMode: "live" | "sandbox",
  paymentsMode: PaymentsMode,
): void {
  if (paymentsMode === "live" && podMode !== "live") {
    throw new Error("Live payment cannot checkout while printing is sandboxed.");
  }
}

export function purchasedLineKeys(items: unknown): { designId: string; variantId: string }[] {
  if (!Array.isArray(items)) return [];
  const keys: { designId: string; variantId: string }[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const row = item as { designId?: unknown; variantId?: unknown };
    const designId = typeof row.designId === "string" ? row.designId : "";
    const variantId = typeof row.variantId === "string" ? row.variantId : "";
    if (designId && variantId) keys.push({ designId, variantId });
  }
  return keys;
}

export function decidePaymentFulfillment(
  order: FulfillmentOrder | null,
  payment: { paid: boolean; amountCents?: number; taxCents?: number },
): FulfillmentResult {
  if (!order) return { ok: false, reason: "not_found" };
  if (!payment.paid) return { ok: false, reason: "unpaid" };
  // Sales tax rides on top of the order total, so the order is what was paid less the tax.
  const tax = payment.taxCents ?? 0;
  if (!Number.isInteger(tax) || tax < 0) return { ok: false, reason: "amount_mismatch" };
  if (payment.amountCents != null && payment.amountCents - tax !== order.totalCents) {
    return { ok: false, reason: "amount_mismatch" };
  }
  if (order.status === "canceled") return { ok: false, reason: "canceled" };
  if (order.status === "needs_review") return { ok: false, reason: "needs_review" };
  if (order.status === "submitted" || order.status === "shipped" || order.status === "delivered") {
    return { ok: true, action: "ignored", reason: "already_fulfilled" };
  }
  // claimForPrint enforces the same rule atomically; this read only answers without a retry loop.
  // Refunded in part or disputed before its payment reached the site: held for a human.
  if (order.stopped) return { ok: false, reason: order.paymentStatus === "unpaid" ? "refunded_before_paid" : "stopped" };
  if (!order.providerOrderId) return { ok: false, reason: "missing_provider_order" };
  if (!canTransition(order.status, "submitted")) return { ok: false, reason: "illegal_transition" };
  return { ok: true, action: "confirmed" };
}

/** Statuses a printer update may move an order from, to reach `to`. */
export function statusesThatCanBecome(to: OrderStatus): OrderStatus[] {
  return ORDER_STATUSES.filter((from) => canTransition(from, to));
}

function refusalSaysConfirmed(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /already (confirmed|fulfilled|being fulfilled)|status is (pending|inprocess|in_process)/i.test(
    message,
  );
}

/**
 * A confirm can fail because the order is already with the printer. The
 * printer's own record settles that. The wording of its error is only a
 * fallback for when that record cannot be read.
 */
async function printerAlreadyHasIt(
  provider: PodProvider,
  providerOrderId: string,
  error: unknown,
): Promise<boolean> {
  try {
    return (await provider.getOrder(providerOrderId)).confirmed;
  } catch {
    return refusalSaysConfirmed(error);
  }
}

export async function fulfillPaidOrder(
  store: OrderStore,
  provider: PodProvider,
  input: {
    orderId: string;
    paid: boolean;
    amountCents?: number;
    taxCents?: number;
    podMode: "live" | "sandbox";
    paymentsMode: PaymentsMode;
  },
): Promise<FulfillmentResult> {
  const order = await store.getOrder(input.orderId);
  const decision = decidePaymentFulfillment(order, {
    paid: input.paid,
    amountCents: input.amountCents,
    taxCents: input.taxCents,
  });
  if (!decision.ok || decision.action === "ignored") return decision;
  assertLivePaymentHasPrinter(input.podMode, input.paymentsMode);
  assertFulfillmentAllowed(input.podMode, input.paymentsMode);
  const providerOrderId = order?.providerOrderId;
  if (!providerOrderId) return { ok: false, reason: "missing_provider_order" };
  // The read above can be stale by now. Only the caller that wins the claim talks to the printer.
  if (!(await store.claimForPrint(input.orderId))) {
    // Someone else holds it. That is not success: if they died mid-confirm the
    // order is still unprinted, so the caller has to be able to come back.
    return { ok: false, reason: IN_PROGRESS };
  }
  try {
    await provider.confirmOrder(providerOrderId);
  } catch (error) {
    if (!(await printerAlreadyHasIt(provider, providerOrderId, error))) {
      const message =
        error instanceof Error ? error.message : "The printer did not accept the order.";
      await store.markFulfillmentFailed(input.orderId, message);
      throw error;
    }
  }
  await store.markSubmitted(input.orderId, "pending");
  return { ok: true, action: "confirmed" };
}

const HOLD_REASONS: Record<string, string> = {
  amount_mismatch:
    "Stripe captured an amount that does not match this order. The print was not submitted. Refund the charge in Stripe.",
  canceled:
    "Payment arrived for an order that was already canceled. Nothing was printed. Refund the charge in Stripe.",
  refunded_before_paid:
    "Refunded in part or disputed before its payment reached the site, so nothing was printed. Check it in Stripe and refund the rest, then mark it handled.",
};

/**
 * A card payment reported by Stripe, from the webhook or from the buyer's
 * return to the site. It prints the order when it can. When money was taken
 * and the order cannot print, it holds the order for a human instead of leaving
 * a charge with nothing on record.
 */
/**
 * Keeps the sales tax Stripe took on the order. Done as soon as a paid payment
 * is seen, before printing or holding, so the "order placed" email, the buyer's
 * orders page and a refund alert all show what was really charged, held or not.
 */
export async function recordPaidTax(
  store: OrderStore,
  orderId: string,
  payment: { paid: boolean; taxCents?: number },
): Promise<void> {
  const tax = payment.taxCents;
  if (!payment.paid || tax == null || !Number.isInteger(tax) || tax <= 0) return;
  await store.recordTax(orderId, tax);
}

export async function settleCardPayment(
  store: OrderStore,
  provider: PodProvider,
  input: Parameters<typeof fulfillPaidOrder>[2],
): Promise<FulfillmentResult> {
  const result = await fulfillPaidOrder(store, provider, input);
  if (!result.ok && input.paid) {
    const reason = HOLD_REASONS[result.reason];
    if (reason) await store.markNeedsReview(input.orderId, reason);
  }
  return result;
}

/** Printful's event time, or now when it is missing or not a date. */
function eventTime(value: unknown): string {
  const ms = typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? Date.parse(value) : NaN;
  return new Date(Number.isFinite(ms) ? ms : Date.now()).toISOString();
}

/** The first approval sheet that is plain https on printful.com or one of its subdomains. */
function approvalSheet(files: unknown): string | undefined {
  if (!Array.isArray(files)) return undefined;
  for (const file of files) {
    const sheet: unknown = file && typeof file === "object" ? (file as { approval_sheet?: unknown }).approval_sheet : undefined;
    if (typeof sheet !== "string" || !URL.canParse(sheet.trim())) continue;
    const url = new URL(sheet.trim());
    const host = url.hostname.toLowerCase();
    const printful = host === "printful.com" || host.endsWith(".printful.com");
    if (url.protocol === "https:" && printful && !url.username && !url.password) return url.href;
  }
  return undefined;
}

/** A value Printful sent, as text, or undefined when it is missing or empty. */
function filled(value: unknown): string | undefined {
  return value != null && value !== "" ? String(value) : undefined;
}

export function parsePrintfulEvent(rawBody: string): ProviderEvent {
  const body = JSON.parse(rawBody) as {
    type?: unknown;
    occurred_at?: unknown;
    data?: {
      order?: Record<string, unknown>;
      shipment?: Record<string, unknown>;
      reason?: unknown;
      approval_files?: unknown;
    };
  };
  const type = String(body.type ?? "unknown");
  const order = body.data?.order ?? {};
  const shipment = body.data?.shipment ?? {};
  const occurred = String(body.occurred_at ?? "");
  const orderId = order.id != null ? String(order.id) : "";
  const shipmentId = shipment.id != null ? String(shipment.id) : "";
  return {
    id: `${type}:${orderId}:${shipmentId}:${occurred}`,
    type,
    orderExternalId:
      order.external_id != null && order.external_id !== "" ? String(order.external_id) : undefined,
    providerOrderId: orderId || undefined,
    providerStatus: order.status != null ? String(order.status) : undefined,
    trackingNumber: filled(shipment.tracking_number),
    trackingUrl: filled(shipment.tracking_url),
    failureReason: typeof body.data?.reason === "string" && body.data.reason.trim() ? body.data.reason.trim() : undefined,
    occurredAt: eventTime(body.occurred_at),
    holdLink: approvalSheet(body.data?.approval_files),
  };
}

/** Printful put the order or one of its parcels on hold. These never end a hold, whatever status they carry. */
const HOLD_NOTICES = ["order_put_hold", "order_put_hold_approval", "shipment_put_hold", "shipment_put_hold_approval"];
/** A hold is over: Printful lifted it, a parcel went out, or the order was canceled. */
const RELEASE_NOTICES = ["order_remove_hold", "shipment_remove_hold", "shipment_sent", "shipment_delivered", "order_canceled"];
/** Order statuses with no way back to a hold. Not inprocess: a parcel can be held while its order reads that. */
const PAST_ANY_HOLD = ["fulfilled", "canceled", "cancelled"];

/** Whether a Printful notice puts a hold on, takes it off, or says nothing about holds. */
export function holdChange(event: Pick<ProviderEvent, "type" | "providerStatus">): "hold" | "release" | null {
  if (HOLD_NOTICES.includes(event.type)) return "hold";
  const status = (event.providerStatus ?? "").toLowerCase();
  if (RELEASE_NOTICES.includes(event.type) || PAST_ANY_HOLD.includes(status)) return "release";
  const update = event.type === "order_created" || event.type === "order_updated";
  return update && (status === "onhold" || status === "on_hold") ? "hold" : null;
}

export function statusFromProviderEvent(event: ProviderEvent): OrderStatus | null {
  switch (event.type) {
    case "shipment_sent":
      return "shipped";
    case "shipment_delivered":
      return "delivered";
    case "order_failed":
    case "shipment_canceled":
      return "failed";
    case "order_canceled":
      return "canceled";
    case "order_created":
    case "order_updated":
    case "order_put_hold":
    case "order_put_hold_approval": {
      const status = (event.providerStatus ?? "").toLowerCase();
      if (status === "fulfilled" || status === "shipped") return "shipped";
      if (status === "canceled" || status === "cancelled") return "canceled";
      if (status === "failed") return "failed";
      if (status === "onhold" || status === "on_hold") return null;
      return null;
    }
    default:
      return null;
  }
}

export async function processPrintfulWebhook(args: {
  rawBody: string;
  signature: string | null;
  secret: string;
  store: OrderStore;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!args.secret) return { status: 503, body: { error: "webhook secret is not configured" } };
  if (!verifyPrintfulSignature(args.rawBody, args.signature, args.secret)) {
    return { status: 401, body: { error: "invalid signature" } };
  }
  let event: ProviderEvent;
  try {
    event = parsePrintfulEvent(args.rawBody);
  } catch {
    return { status: 400, body: { error: "invalid payload" } };
  }
  if (await args.store.hasEvent(event.id)) return { status: 200, body: { duplicate: true } };
  const order =
    (event.orderExternalId ? await args.store.findByExternalId(event.orderExternalId) : null) ??
    (event.providerOrderId ? await args.store.findByProviderOrderId(event.providerOrderId) : null);
  if (!order) {
    await args.store.recordEvent(event.id, "printful", event.type);
    return { status: 200, body: { ignored: true } };
  }
  const next = statusFromProviderEvent(event);
  if (next && canTransition(order.status, next)) {
    await args.store.applyProviderUpdate(order.id, {
      status: next,
      providerStatus: event.providerStatus ?? event.type,
      trackingNumber: event.trackingNumber,
      trackingUrl: event.trackingUrl,
      failureReason: event.failureReason,
    });
  } else if (event.providerStatus || event.trackingNumber) {
    await args.store.applyProviderUpdate(order.id, {
      providerStatus: event.providerStatus ?? event.type,
      trackingNumber: event.trackingNumber,
      trackingUrl: event.trackingUrl,
    });
  }
  // A hold sits beside the status, so the print, payment and earnings rules never see it.
  const hold = holdChange(event);
  if (hold === "hold") {
    await args.store.applyHold(order.id, {
      at: event.occurredAt,
      reason: event.failureReason ?? "",
      link: event.holdLink,
      statusOnly: !HOLD_NOTICES.includes(event.type),
    });
  } else if (hold === "release") {
    await args.store.clearHold(order.id, event.occurredAt);
  }
  await args.store.recordEvent(event.id, "printful", event.type);
  return { status: 200, body: { ok: true, orderId: order.id, status: next ?? order.status } };
}

/** Stripe closed a page nobody paid: the buyer walked away, or a delayed payment failed. */
const CLOSED_PAGE_EVENTS = ["checkout.session.expired", "checkout.session.async_payment_failed"];
/** These carry a charge or a dispute, not our session, so the order is found by the payment. */
const CHARGE_EVENTS = ["charge.refunded", "charge.dispute.created", "charge.dispute.closed"];

type StripeEventArgs = Parameters<typeof processStripeWebhook>[0];
type StripeEvent = ReturnType<typeof parseStripeEvent>;

async function closeUnpaidOrder(args: StripeEventArgs, event: StripeEvent) {
  const order = event.orderId ? await args.store.getOrder(event.orderId) : null;
  if (!order) return { ignored: true };
  const canceled = await args.store.expireCheckout(order.id, event.objectId);
  // Only the delivery that canceled the order lets go of its draft. A leftover draft is never billed.
  if (canceled && order.providerOrderId) {
    await args.provider.cancelOrder(order.providerOrderId).catch((error: unknown) => {
      console.error("printful draft cancel failed", error instanceof Error ? error.message : error);
    });
  }
  return { ok: true, orderId: order.id, action: canceled ? "canceled" : "unchanged" };
}

/** The charge's own order id first, then the payment, then Stripe's record of the session. */
async function findChargeOrder(args: StripeEventArgs, event: StripeEvent) {
  const tagged = event.chargeMetadataOrderId
    ? await args.store.getOrder(event.chargeMetadataOrderId)
    : null;
  if (tagged || !event.paymentIntentId) return tagged;
  const stored = await args.store.findByPaymentIntent(event.paymentIntentId);
  if (stored || !args.findOrderForPaymentIntent) return stored;
  const found = await args.findOrderForPaymentIntent(event.paymentIntentId);
  return found ? args.store.getOrder(found) : null;
}

function disputeOutcome(event: StripeEvent): DisputeStatus | undefined {
  if (event.type === "charge.dispute.created") return event.disputeStatus === "lost" ? "lost" : "open";
  if (event.disputeStatus === "lost") return "lost";
  const kept = ["won", "warning_closed", "prevented"];
  return event.disputeStatus && kept.includes(event.disputeStatus) ? "won" : undefined;
}

async function applyChargeEvent(args: StripeEventArgs, event: StripeEvent) {
  const order = await findChargeOrder(args, event);
  if (!order) {
    // Ids only: never the buyer or the card.
    console.warn("stripe event for no known order", event.id, event.paymentIntentId ?? "no payment intent");
    return { ignored: true };
  }
  if (event.paymentIntentId) await args.store.recordPaymentIntent(order.id, event.paymentIntentId);
  if (event.type === "charge.refunded") {
    if (event.amountRefundedCents == null) return { ignored: true, orderId: order.id };
    await args.store.recordRefund(order.id, {
      amountRefundedCents: event.amountRefundedCents,
      chargeAmountCents: event.chargeAmountCents,
      refundedInFull: event.refundedInFull,
    });
    return { ok: true, orderId: order.id, action: "refund" };
  }
  const status = disputeOutcome(event);
  if (!status || !event.objectId) return { ignored: true, orderId: order.id };
  await args.store.recordDispute(order.id, { status, disputeId: event.objectId, createdAt: event.disputeCreatedAt });
  return { ok: true, orderId: order.id, action: `dispute_${status}` };
}

export async function processStripeWebhook(args: {
  rawBody: string;
  signature: string | null;
  secret: string;
  store: OrderStore;
  provider: PodProvider;
  podMode: "live" | "sandbox";
  paymentsMode: PaymentsMode;
  now?: number;
  /** Asks Stripe which order a payment belongs to, for orders older than payment_intent_id. */
  findOrderForPaymentIntent?: (paymentIntentId: string) => Promise<string | undefined>;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!args.secret) return { status: 503, body: { error: "webhook secret is not configured" } };
  if (!verifyStripeSignature(args.rawBody, args.signature, args.secret, args.now)) {
    return { status: 401, body: { error: "invalid signature" } };
  }
  let event: ReturnType<typeof parseStripeEvent>;
  try {
    event = parseStripeEvent(args.rawBody);
  } catch {
    return { status: 400, body: { error: "invalid payload" } };
  }
  if (!event.id) return { status: 400, body: { error: "missing event id" } };
  if (await args.store.hasEvent(event.id)) return { status: 200, body: { duplicate: true } };
  // A test-mode event must never confirm a real print order, and a real payment must
  // never land in a practice shop. Events that say which they are get checked.
  // Real Stripe events always say which mode they came from. Live takes only live events,
  // test only test events, and the no-card sandbox takes neither.
  const expectedLivemode =
    args.paymentsMode === "live" ? true : args.paymentsMode === "test" ? false : null;
  const otherMode = event.livemode !== undefined && event.livemode !== expectedLivemode;
  const closing = CLOSED_PAGE_EVENTS.includes(event.type);
  if (closing || CHARGE_EVENTS.includes(event.type)) {
    // Refunds, disputes and closed pages never hold or change an order from the other mode.
    if (otherMode) {
      await args.store.recordEvent(event.id, "stripe", event.type);
      return { status: 200, body: { ok: false, reason: "mode_mismatch" } };
    }
    try {
      const body = closing ? await closeUnpaidOrder(args, event) : await applyChargeEvent(args, event);
      // Recorded only once handled: a throw above leaves it for Stripe to send again.
      await args.store.recordEvent(event.id, "stripe", event.type);
      return { status: 200, body };
    } catch (error) {
      const message = error instanceof Error ? error.message : "webhook failed";
      return { status: 500, body: { error: message } };
    }
  }
  const relevant =
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded";
  if (!relevant || !event.orderId) {
    await args.store.recordEvent(event.id, "stripe", event.type);
    return { status: 200, body: { ignored: true } };
  }
  await recordPaidTax(args.store, event.orderId, event);
  if (otherMode) {
    // Holding marks the order paid, so only an event that actually took money is held.
    if (!event.paid) {
      await args.store.recordEvent(event.id, "stripe", event.type);
      return { status: 200, body: { ok: false, reason: "mode_mismatch" } };
    }
    await args.store.markNeedsReview(
      event.orderId,
      event.livemode
        ? "A real Stripe payment arrived while payments are in practice. No garment was sent. Refund the charge in Stripe."
        : "A Stripe test payment arrived while payments are not on test cards. No garment was sent.",
    );
    await args.store.recordEvent(event.id, "stripe", event.type);
    return { status: 200, body: { ok: false, reason: "mode_mismatch" } };
  }
  // Kept only from this mode's payments, so a refund or dispute can find the order.
  if (event.paymentIntentId) await args.store.recordPaymentIntent(event.orderId, event.paymentIntentId);
  // Only once money was actually taken. A completed session whose payment has not
  // cleared goes down the normal path, which answers "unpaid" and changes nothing.
  if (event.paid && args.paymentsMode === "live" && args.podMode !== "live") {
    await args.store.markNeedsReview(
      event.orderId,
      "Live payment arrived while printing is sandboxed. No garment was sent. Refund the charge in Stripe.",
    );
    await args.store.recordEvent(event.id, "stripe", event.type);
    return { status: 200, body: { ok: false, reason: "sandbox_print" } };
  }
  // A test checkout that was still open when printing went live must not print for real,
  // and must not loop on Stripe's retries either. It is held instead.
  if (event.paid && args.paymentsMode !== "live" && args.podMode === "live") {
    await args.store.markNeedsReview(
      event.orderId,
      "A practice payment arrived after printing went live. No garment was sent.",
    );
    await args.store.recordEvent(event.id, "stripe", event.type);
    return { status: 200, body: { ok: false, reason: "practice_payment_live_print" } };
  }
  try {
    const result = await settleCardPayment(args.store, args.provider, {
      orderId: event.orderId,
      paid: event.paid,
      amountCents: event.amountCents,
      taxCents: event.taxCents,
      podMode: args.podMode,
      paymentsMode: args.paymentsMode,
    });
    if (!result.ok && result.reason === IN_PROGRESS) {
      // Not recorded, so Stripe sends it again. By then the holder has either
      // finished, and this is a no-op, or died, and the retry takes the claim over.
      return { status: 503, body: { retry: true, reason: IN_PROGRESS } };
    }
    if (result.ok) await args.store.clearPurchasedLines(event.orderId);
    await args.store.recordEvent(event.id, "stripe", event.type);
    return { status: 200, body: result };
  } catch (error) {
    const message = error instanceof Error ? error.message : "fulfillment failed";
    return { status: 500, body: { error: message } };
  }
}
