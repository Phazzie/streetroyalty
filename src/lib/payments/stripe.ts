import { createHmac } from "node:crypto";
import { safeEqualText } from "../pod/signature.ts";

const TOLERANCE_SECONDS = 300;

export type StripeSession = {
  id: string;
  url: string;
};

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
  options: { secretKey: string; fetchImpl?: FetchLike },
): Promise<StripeSession> {
  const body = new URLSearchParams();
  body.set("mode", "payment");
  body.set("success_url", input.successUrl);
  body.set("cancel_url", input.cancelUrl);
  body.set("client_reference_id", input.orderId);
  body.set("metadata[order_id]", input.orderId);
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
  return { id: json.id, url: json.url };
}

export async function retrieveCheckoutSession(
  sessionId: string,
  options: { secretKey: string; fetchImpl?: FetchLike },
): Promise<{ id: string; paid: boolean; orderId?: string; amountCents?: number; taxCents?: number }> {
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
  };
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
        metadata?: { order_id?: unknown };
      };
    };
  };
  const object = body.data?.object ?? {};
  const type = String(body.type ?? "");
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
  };
}
