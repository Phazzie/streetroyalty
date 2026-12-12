import { signPrintfulBody } from "@/lib/pod/signature.ts";
import { signStripeBody } from "@/lib/payments/stripe.ts";

export const STRIPE_WEBHOOK_SECRET = "whsec_test_secret";
export const PRINTFUL_WEBHOOK_SECRET = "printful-test-secret";

export type SignedWebhook = { raw: string; signature: string };

/** A Stripe event signed the way Stripe signs it, timestamped now. */
export function stripeEvent(input: {
  id: string;
  type?: string;
  orderId?: string;
  amountCents?: number;
  /** Sales tax inside amountCents, as Stripe reports it in total_details. */
  taxCents?: number;
  paymentStatus?: string;
  livemode?: boolean;
}): SignedWebhook {
  const raw = JSON.stringify({
    id: input.id,
    type: input.type ?? "checkout.session.completed",
    ...(input.livemode === undefined ? {} : { livemode: input.livemode }),
    data: {
      object: {
        payment_status: input.paymentStatus ?? "paid",
        amount_total: input.amountCents,
        ...(input.taxCents === undefined ? {} : { total_details: { amount_tax: input.taxCents } }),
        client_reference_id: input.orderId,
        metadata: input.orderId ? { order_id: input.orderId } : {},
      },
    },
  });
  return {
    raw,
    signature: signStripeBody(raw, STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)),
  };
}

function signed(event: Record<string, unknown>): SignedWebhook {
  const raw = JSON.stringify(event);
  return {
    raw,
    signature: signStripeBody(raw, STRIPE_WEBHOOK_SECRET, Math.floor(Date.now() / 1000)),
  };
}

const mode = (livemode: boolean | undefined) => (livemode === undefined ? {} : { livemode });

/** A Checkout Session event of any type (expired, async_payment_failed, completed) for one page. */
export function stripeSessionEvent(input: {
  id: string;
  type: string;
  sessionId: string;
  orderId?: string;
  paymentStatus?: string;
  amountCents?: number;
  paymentIntentId?: string;
  livemode?: boolean;
}): SignedWebhook {
  return signed({
    id: input.id,
    type: input.type,
    ...mode(input.livemode),
    data: {
      object: {
        id: input.sessionId,
        object: "checkout.session",
        payment_status: input.paymentStatus ?? "unpaid",
        amount_total: input.amountCents,
        payment_intent: input.paymentIntentId ?? null,
        client_reference_id: input.orderId,
        metadata: input.orderId ? { order_id: input.orderId } : {},
      },
    },
  });
}

/** A charge.refunded event: Stripe's running refund total on one charge. */
export function stripeChargeEvent(input: {
  id: string;
  paymentIntentId?: string;
  /** metadata.order_id, copied from the PaymentIntent when the charge was made. */
  orderId?: string;
  amountCents: number;
  amountRefundedCents: number;
  livemode?: boolean;
  type?: string;
}): SignedWebhook {
  return signed({
    id: input.id,
    type: input.type ?? "charge.refunded",
    ...mode(input.livemode),
    data: {
      object: {
        id: `ch_${input.paymentIntentId ?? input.id}`,
        object: "charge",
        amount: input.amountCents,
        amount_refunded: input.amountRefundedCents,
        refunded: input.amountRefundedCents >= input.amountCents,
        payment_intent: input.paymentIntentId ?? null,
        metadata: input.orderId ? { order_id: input.orderId } : {},
      },
    },
  });
}

/** A dispute event. Disputes never carry our order id, only the payment. */
export function stripeDisputeEvent(input: {
  id: string;
  type: "charge.dispute.created" | "charge.dispute.closed" | string;
  disputeId?: string;
  paymentIntentId?: string;
  status: string;
  amountCents?: number;
  /** The dispute's own created time, unix seconds. */
  created?: number;
  livemode?: boolean;
}): SignedWebhook {
  return signed({
    id: input.id,
    type: input.type,
    ...mode(input.livemode),
    data: {
      object: {
        id: input.disputeId ?? "dp_1",
        object: "dispute",
        ...(input.created === undefined ? {} : { created: input.created }),
        amount: input.amountCents ?? 0,
        status: input.status,
        charge: `ch_${input.paymentIntentId ?? "none"}`,
        payment_intent: input.paymentIntentId ?? null,
        metadata: {},
      },
    },
  });
}

/** A Printful event for one order. `at` keeps two events of the same type distinct. */
export function printfulEvent(input: {
  type: string;
  orderId: string;
  providerOrderId: string;
  status?: string;
  trackingNumber?: string;
  at?: string;
  /** Printful's own words, as data.reason. */
  reason?: string;
  /** Approval sheet links, as data.approval_files[].approval_sheet. */
  approvalFiles?: string[];
}): SignedWebhook {
  const raw = JSON.stringify({
    type: input.type,
    occurred_at: input.at ?? "2026-03-01T12:00:00Z",
    data: {
      order: { id: input.providerOrderId, external_id: input.orderId, status: input.status },
      shipment: input.trackingNumber
        ? { id: `ship-${input.trackingNumber}`, tracking_number: input.trackingNumber }
        : undefined,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.approvalFiles === undefined
        ? {}
        : {
            approval_files: input.approvalFiles.map((sheet, index) => ({
              confirm_hash: `hash-${index}`,
              approval_sheet: sheet,
            })),
          }),
    },
  });
  return { raw, signature: signPrintfulBody(raw, PRINTFUL_WEBHOOK_SECRET) };
}
