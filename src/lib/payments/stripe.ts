import { createHmac } from "node:crypto";
import { safeEqualText } from "../pod/signature.ts";

const TOLERANCE_SECONDS = 300;

/** Stripe refuses a page that closes sooner than 30 minutes on its own clock; a minute more covers skew. */
export const CHECKOUT_PAGE_MS = 31 * 60 * 1000;

export type StripeSession = {
  id: string;
  url: string;
  /** When Stripe closes the page, in ms. */
  expiresAt: number;
};

export type SessionStatus = "open" | "complete" | "expired";

export type StripeCheckoutEvent = {
  id: string;
  type: string;
  orderId?: string;
  paid: boolean;
  amountCents?: number;
  /** Sales tax Stripe Tax added on top of the order, inside amountCents. */
  taxCents?: number;
  /** Stripe's own flag: true for real money, false for test mode. */
  livemode?: boolean;
  /** The id of data.object: a session, charge or dispute. */
  objectId?: string;
  paymentIntentId?: string;
  /** metadata.order_id on a charge, copied from the PaymentIntent when the charge was made. */
  chargeMetadataOrderId?: string;
  /** A charge's running refund total. */
  amountRefundedCents?: number;
  /** What the charge took, the yardstick for a full refund. */
  chargeAmountCents?: number;
  refundedInFull?: boolean;
  disputeStatus?: string;
  /** When the dispute was opened, in ms, from the dispute's own `created`. */
  disputeCreatedAt?: number;
};

export type CheckoutLine = {
  name: string;
  quantity: number;
  unitAmountCents: number;
  /** Stripe Tax product tax code, such as clothing or shipping. Used only when tax is on. */
  taxCode?: string;
};

/** Where the order ships. Stripe Tax works the sales tax out from this address. */
export type TaxAddress = {
  name: string;
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  postalCode: string;
  country: string;
  phone?: string;
};

export type CreateCheckoutInput = {
  orderId: string;
  currency: string;
  lines: CheckoutLine[];
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string;
  /** Set to collect sales tax with Stripe Tax on the shipping address. Prices are before tax. */
  taxShipTo?: TaxAddress;
};

/** Stripe Tax product tax codes. https://docs.stripe.com/tax/tax-codes */
export const TAX_CODES = {
  clothing: "txcd_30011000",
  goods: "txcd_99999999",
  shipping: "txcd_92010001",
} as const;

/** The tax code for a piece: bags are general goods, everything worn is clothing. */
export function taxCodeFor(productType: string | undefined): string {
  return /\b(tote|bag)\b/i.test(productType ?? "") ? TAX_CODES.goods : TAX_CODES.clothing;
}

type FetchLike = typeof fetch;

/**
 * True once Stripe Tax is set up on the account (origin address saved, so its
 * status is "active"). Checkout asks for tax only then, because a session that
 * asks for it earlier is refused and nobody could pay.
 */
export async function stripeTaxActive(options: {
  secretKey: string;
  fetchImpl?: FetchLike;
}): Promise<boolean> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl("https://api.stripe.com/v1/tax/settings", {
    headers: { Authorization: `Bearer ${options.secretKey}` },
  });
  const json = (await response.json()) as { status?: string; error?: { message?: string } };
  if (!response.ok) {
    throw new Error(json.error?.message || `Stripe tax settings lookup failed (${response.status})`);
  }
  return json.status === "active";
}

/** A Stripe customer that carries the shipping address, so Stripe Tax uses where the order goes. */
async function createTaxCustomer(
  input: { orderId: string; email?: string; shipTo: TaxAddress },
  options: { secretKey: string; fetchImpl: FetchLike },
): Promise<string> {
  const body = new URLSearchParams();
  const { shipTo } = input;
  body.set("name", shipTo.name.slice(0, 200));
  if (input.email) body.set("email", input.email);
  body.set("metadata[order_id]", input.orderId);
  body.set("shipping[name]", shipTo.name.slice(0, 200));
  if (shipTo.phone) body.set("shipping[phone]", shipTo.phone);
  body.set("shipping[address][line1]", shipTo.line1);
  if (shipTo.line2) body.set("shipping[address][line2]", shipTo.line2);
  body.set("shipping[address][city]", shipTo.city);
  if (shipTo.state) body.set("shipping[address][state]", shipTo.state);
  body.set("shipping[address][postal_code]", shipTo.postalCode);
  body.set("shipping[address][country]", shipTo.country);
  const response = await options.fetchImpl("https://api.stripe.com/v1/customers", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      // A retried checkout for the same order reuses the same customer.
      "Idempotency-Key": `tax-customer-${input.orderId}`,
    },
    body: body.toString(),
  });
  const json = (await response.json()) as { id?: string; error?: { message?: string } };
  if (!response.ok || !json.id) {
    throw new Error(json.error?.message || `Stripe customer failed (${response.status})`);
  }
  return json.id;
}

function taxCentsOf(totalDetails: unknown): number | undefined {
  const tax = (totalDetails as { amount_tax?: unknown } | null | undefined)?.amount_tax;
  return typeof tax === "number" && Number.isFinite(tax) && tax >= 0 ? tax : undefined;
}

/**
 * Stripe Checkout via the REST API. The secret key stays on the server.
 * `fetchImpl` is injectable so tests never touch the network.
 */
export async function createCheckoutSession(
  input: CreateCheckoutInput,
  options: { secretKey: string; fetchImpl?: FetchLike; now?: number },
): Promise<StripeSession> {
  const body = new URLSearchParams();
  const expiresAt = Math.floor(((options.now ?? Date.now()) + CHECKOUT_PAGE_MS) / 1000);
  body.set("mode", "payment");
  // Cards only: a delayed method could settle after the page and the cart hold are gone.
  body.set("payment_method_types[0]", "card");
  body.set("expires_at", String(expiresAt));
  body.set("success_url", input.successUrl);
  body.set("cancel_url", input.cancelUrl);
  body.set("client_reference_id", input.orderId);
  body.set("metadata[order_id]", input.orderId);
  // Copied onto the charge, so a refund or dispute can be traced back to the order.
  body.set("payment_intent_data[metadata][order_id]", input.orderId);
  const fetchImpl = options.fetchImpl ?? fetch;
  const taxed = Boolean(input.taxShipTo);
  if (input.taxShipTo) {
    // Stripe refuses customer_email next to a customer; the customer carries the email.
    const customer = await createTaxCustomer(
      { orderId: input.orderId, email: input.customerEmail, shipTo: input.taxShipTo },
      { secretKey: options.secretKey, fetchImpl },
    );
    body.set("customer", customer);
    body.set("automatic_tax[enabled]", "true");
  } else if (input.customerEmail) {
    body.set("customer_email", input.customerEmail);
  }
  input.lines.forEach((line, index) => {
    body.set(`line_items[${index}][quantity]`, String(line.quantity));
    body.set(`line_items[${index}][price_data][currency]`, input.currency.toLowerCase());
    body.set(`line_items[${index}][price_data][unit_amount]`, String(line.unitAmountCents));
    body.set(`line_items[${index}][price_data][product_data][name]`, line.name.slice(0, 120));
    if (taxed) {
      // Shop prices are before tax. Tax is added on top at checkout.
      body.set(`line_items[${index}][price_data][tax_behavior]`, "exclusive");
      body.set(
        `line_items[${index}][price_data][product_data][tax_code]`,
        line.taxCode ?? TAX_CODES.goods,
      );
    }
  });
  // Stripe substitutes this token only when the braces are left unencoded.
  const encoded = body.toString().replaceAll("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}");
  const response = await fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: encoded,
  });
  const json = (await response.json()) as { id?: string; url?: string; error?: { message?: string } };
  if (!response.ok || !json.id || !json.url) {
    throw new Error(json.error?.message || `Stripe checkout failed (${response.status})`);
  }
  return { id: json.id, url: json.url, expiresAt: expiresAt * 1000 };
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function cents(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function sessionStatus(value: unknown): SessionStatus | undefined {
  return value === "open" || value === "complete" || value === "expired" ? value : undefined;
}

export async function retrieveCheckoutSession(
  sessionId: string,
  options: { secretKey: string; fetchImpl?: FetchLike },
): Promise<{
  id: string;
  paid: boolean;
  orderId?: string;
  amountCents?: number;
  taxCents?: number;
  paymentIntentId?: string;
  status?: SessionStatus;
}> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${options.secretKey}` },
  });
  const json = (await response.json()) as {
    id?: string;
    payment_status?: string;
    amount_total?: number;
    total_details?: { amount_tax?: number } | null;
    client_reference_id?: string;
    metadata?: { order_id?: string };
    payment_intent?: unknown;
    status?: unknown;
    error?: { message?: string };
  };
  if (!response.ok || !json.id) {
    throw new Error(json.error?.message || `Stripe session lookup failed (${response.status})`);
  }
  return {
    id: json.id,
    paid: json.payment_status === "paid",
    orderId: json.metadata?.order_id || json.client_reference_id || undefined,
    amountCents: typeof json.amount_total === "number" ? json.amount_total : undefined,
    taxCents: taxCentsOf(json.total_details),
    paymentIntentId: text(json.payment_intent),
    status: sessionStatus(json.status),
  };
}

/** "live" or "test" from a Stripe key or session id prefix (sk_live_, rk_test_, cs_live_...). */
function stripeMode(id: string): "live" | "test" | undefined {
  const match = /^[a-z]+_(live|test)_/.exec(id);
  return match ? (match[1] as "live" | "test") : undefined;
}

/**
 * Close an open Stripe page so nobody can pay it. When Stripe refuses, the
 * session itself says why (already paid, already closed, or still open);
 * the error text never decides. A session this key can't see (Stripe answers
 * 404, or it was made in the other mode, as after a switch from test to live
 * keys) can't be paid with this key, so it counts as expired. A network
 * failure or a 5xx throws.
 */
export async function expireCheckoutSession(
  sessionId: string,
  options: { secretKey: string; fetchImpl?: FetchLike },
): Promise<SessionStatus> {
  const keyMode = stripeMode(options.secretKey);
  const sessionMode = stripeMode(sessionId);
  if (keyMode && sessionMode && keyMode !== sessionMode) return "expired";
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`;
  const headers = { Authorization: `Bearer ${options.secretKey}` };
  const refuse = async (response: Response, what: string) => {
    const json = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
    return new Error(json.error?.message || `Stripe could not ${what} (${response.status})`);
  };
  const expired = await fetchImpl(`${url}/expire`, { method: "POST", headers });
  if (expired.ok || expired.status === 404) return "expired";
  if (expired.status >= 500) throw await refuse(expired, "close the checkout");
  const read = await fetchImpl(url, { headers });
  if (read.status === 404) return "expired";
  if (!read.ok) throw await refuse(read, "read the checkout");
  const status = sessionStatus(((await read.json()) as { status?: unknown }).status);
  if (!status) throw new Error("Stripe did not say whether the checkout is still open.");
  return status;
}

/** The order behind a payment, from the checkout session that made it. For orders older than payment_intent_id. */
export async function checkoutSessionForPaymentIntent(
  paymentIntentId: string,
  options: { secretKey: string; fetchImpl?: FetchLike },
): Promise<string | undefined> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const query = new URLSearchParams({ payment_intent: paymentIntentId, limit: "1" });
  const response = await fetchImpl(`https://api.stripe.com/v1/checkout/sessions?${query}`, {
    headers: { Authorization: `Bearer ${options.secretKey}` },
  });
  const json = (await response.json()) as {
    data?: Array<{ metadata?: { order_id?: unknown }; client_reference_id?: unknown }>;
    error?: { message?: string };
  };
  if (!response.ok) {
    throw new Error(json.error?.message || `Stripe session search failed (${response.status})`);
  }
  const session = json.data?.[0];
  return text(session?.metadata?.order_id) ?? text(session?.client_reference_id);
}

/** Stripe-Signature: `t=unix,v1=hex`. Signed payload is `${t}.${rawBody}`. */
export function signStripeBody(rawBody: string, secret: string, timestamp: number): string {
  const payload = `${timestamp}.${rawBody}`;
  const hex = createHmac("sha256", secret).update(payload, "utf8").digest("hex");
  return `t=${timestamp},v1=${hex}`;
}

export function verifyStripeSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string,
  now = Date.now(),
): boolean {
  if (!header || !secret) return false;
  const parts = header.split(",").map((part) => part.trim());
  const timestampPart = parts.find((part) => part.startsWith("t="));
  const signatures = parts.filter((part) => part.startsWith("v1=")).map((part) => part.slice(3));
  if (!timestampPart || signatures.length === 0) return false;
  const timestamp = Number(timestampPart.slice(2));
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(now / 1000 - timestamp) > TOLERANCE_SECONDS) return false;
  const payload = `${timestampPart.slice(2)}.${rawBody}`;
  const expected = createHmac("sha256", secret).update(payload, "utf8").digest("hex");
  return signatures.some((signature) => safeEqualText(expected, signature.toLowerCase()));
}

export function parseStripeEvent(rawBody: string): StripeCheckoutEvent {
  const body = JSON.parse(rawBody) as {
    id?: unknown;
    type?: unknown;
    livemode?: unknown;
    data?: {
      object?: {
        payment_status?: unknown;
        amount_total?: unknown;
        total_details?: unknown;
        client_reference_id?: unknown;
        metadata?: { order_id?: unknown } | null;
        id?: unknown;
        payment_intent?: unknown;
        amount?: unknown;
        amount_refunded?: unknown;
        refunded?: unknown;
        status?: unknown;
        created?: unknown;
      };
    };
  };
  const object = body.data?.object ?? {};
  const type = String(body.type ?? "");
  const isCharge = type.startsWith("charge.") && !type.startsWith("charge.dispute.");
  const paid = object.payment_status === "paid" || type === "checkout.session.async_payment_succeeded";
  const orderFromMeta = object.metadata?.order_id;
  return {
    id: String(body.id ?? ""),
    type,
    orderId: orderFromMeta != null && orderFromMeta !== "" ? String(orderFromMeta) : object.client_reference_id ? String(object.client_reference_id) : undefined,
    paid,
    amountCents: typeof object.amount_total === "number" ? object.amount_total : undefined,
    taxCents: taxCentsOf(object.total_details),
    livemode: typeof body.livemode === "boolean" ? body.livemode : undefined,
    objectId: text(object.id),
    paymentIntentId: text(object.payment_intent),
    chargeMetadataOrderId: isCharge ? text(object.metadata?.order_id) : undefined,
    amountRefundedCents: cents(object.amount_refunded),
    chargeAmountCents: isCharge ? cents(object.amount) : undefined,
    refundedInFull: isCharge && typeof object.refunded === "boolean" ? object.refunded : undefined,
    disputeStatus: type.startsWith("charge.dispute.") ? text(object.status) : undefined,
    disputeCreatedAt:
      type.startsWith("charge.dispute.") && cents(object.created) !== undefined
        ? Number(object.created) * 1000
        : undefined,
  };
}
