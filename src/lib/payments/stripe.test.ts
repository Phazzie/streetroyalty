import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  TAX_CODES,
  createCheckoutSession,
  parseStripeEvent,
  retrieveCheckoutSession,
  signStripeBody,
  stripeTaxActive,
  taxCodeFor,
  verifyStripeSignature,
} from "./stripe.ts";

describe("stripe checkout", () => {
  it("creates a payment session tagged with the order id", async () => {
    let sent = "";
    const fetchImpl: typeof fetch = async (_input, init) => {
      sent = String(init?.body ?? "");
      return new Response(JSON.stringify({ id: "cs_test", url: "https://checkout.stripe.com/c/pay/cs_test" }), { status: 200 });
    };
    const session = await createCheckoutSession(
      {
        orderId: "ord-9",
        currency: "USD",
        successUrl: "https://shop.example/orders?session_id={CHECKOUT_SESSION_ID}",
        cancelUrl: "https://shop.example/checkout",
        customerEmail: "ada@example.com",
        lines: [{ name: "Night Tee", quantity: 1, unitAmountCents: 3200 }],
      },
      { secretKey: "sk_test", fetchImpl },
    );
    assert.equal(session.id, "cs_test");
    assert.match(sent, /metadata%5Border_id%5D=ord-9/);
    assert.match(sent, /unit_amount%5D=3200/);
    assert.match(sent, /mode=payment/);
    assert.match(sent, /\{CHECKOUT_SESSION_ID\}/);
  });

  it("verifies the signature and rejects stale or tampered bodies", () => {
    const body = "{\"id\":\"evt_1\"}";
    const now = 1_700_000_000_000;
    const header = signStripeBody(body, "whsec_test", now / 1000);
    assert.equal(verifyStripeSignature(body, header, "whsec_test", now), true);
    assert.equal(verifyStripeSignature(`${body} `, header, "whsec_test", now), false);
    assert.equal(verifyStripeSignature(body, header, "whsec_test", now + 600_000), false);
    const parsed = parseStripeEvent(
      JSON.stringify({
        id: "evt_1",
        type: "checkout.session.completed",
        data: { object: { payment_status: "paid", amount_total: 1800, metadata: { order_id: "ord-9" } } },
      }),
    );
    assert.equal(parsed.paid, true);
    assert.equal(parsed.orderId, "ord-9");
    assert.equal(parsed.amountCents, 1800);
  });
});

describe("stripe tax", () => {
  const SHIP_TO = {
    name: "Ada Lovelace",
    line1: "1 Main St",
    line2: "Apt 2",
    city: "Chicago",
    state: "IL",
    postalCode: "60601",
    country: "US",
    phone: "5555550100",
  };

  function recorder(responses: Record<string, unknown>) {
    const calls: { url: string; body: URLSearchParams; headers: Headers }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, body: new URLSearchParams(String(init?.body ?? "")), headers: new Headers(init?.headers) });
      const key = Object.keys(responses).find((path) => url.endsWith(path)) ?? "";
      return new Response(JSON.stringify(responses[key] ?? {}), { status: key ? 200 : 400 });
    };
    return { calls, fetchImpl };
  }

  it("charges tax on the shipping address through a customer, with each line's tax code", async () => {
    const { calls, fetchImpl } = recorder({
      "/v1/customers": { id: "cus_1" },
      "/v1/checkout/sessions": { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" },
    });
    await createCheckoutSession(
      {
        orderId: "ord-9",
        currency: "USD",
        successUrl: "https://shop.example/orders",
        cancelUrl: "https://shop.example/checkout",
        customerEmail: "ada@example.com",
        lines: [
          { name: "Night Tee", quantity: 1, unitAmountCents: 3200, taxCode: TAX_CODES.clothing },
          { name: "Tote", quantity: 1, unitAmountCents: 2400 },
          { name: "Standard", quantity: 1, unitAmountCents: 475, taxCode: TAX_CODES.shipping },
        ],
        taxShipTo: SHIP_TO,
      },
      { secretKey: "sk_test", fetchImpl },
    );
    const [customer, session] = calls;
    assert.ok(customer?.url.endsWith("/v1/customers"));
    assert.equal(customer?.headers.get("idempotency-key"), "tax-customer-ord-9");
    assert.equal(customer?.body.get("email"), "ada@example.com");
    assert.equal(customer?.body.get("shipping[address][line1]"), "1 Main St");
    assert.equal(customer?.body.get("shipping[address][line2]"), "Apt 2");
    assert.equal(customer?.body.get("shipping[address][state]"), "IL");
    assert.equal(customer?.body.get("shipping[address][postal_code]"), "60601");
    assert.equal(customer?.body.get("shipping[address][country]"), "US");
    assert.equal(customer?.body.get("shipping[phone]"), "5555550100");
    assert.equal(session?.body.get("customer"), "cus_1");
    assert.equal(session?.body.get("customer_email"), null);
    assert.equal(session?.body.get("automatic_tax[enabled]"), "true");
    assert.equal(session?.body.get("line_items[0][price_data][tax_behavior]"), "exclusive");
    assert.equal(session?.body.get("line_items[0][price_data][product_data][tax_code]"), TAX_CODES.clothing);
    assert.equal(session?.body.get("line_items[1][price_data][product_data][tax_code]"), TAX_CODES.goods);
    assert.equal(session?.body.get("line_items[2][price_data][product_data][tax_code]"), TAX_CODES.shipping);
  });

  it("leaves tax out entirely when it is not asked for", async () => {
    const { calls, fetchImpl } = recorder({
      "/v1/checkout/sessions": { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" },
    });
    await createCheckoutSession(
      {
        orderId: "ord-9",
        currency: "USD",
        successUrl: "https://shop.example/orders",
        cancelUrl: "https://shop.example/checkout",
        lines: [{ name: "Night Tee", quantity: 1, unitAmountCents: 3200, taxCode: TAX_CODES.clothing }],
      },
      { secretKey: "sk_test", fetchImpl },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.body.get("automatic_tax[enabled]"), null);
    assert.equal(calls[0]?.body.get("line_items[0][price_data][product_data][tax_code]"), null);
    assert.equal(calls[0]?.body.get("customer_email"), null);
  });

  it("passes on Stripe's reason when the customer cannot be made, and opens no session", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Invalid postal code" } }), { status: 400 });
    await assert.rejects(
      createCheckoutSession(
        {
          orderId: "ord-9",
          currency: "USD",
          successUrl: "https://shop.example/orders",
          cancelUrl: "https://shop.example/checkout",
          lines: [{ name: "Night Tee", quantity: 1, unitAmountCents: 3200 }],
          taxShipTo: { name: "Ada", line1: "1 Main St", city: "Chicago", postalCode: "x", country: "US" },
        },
        { secretKey: "sk_test", fetchImpl },
      ),
      /Invalid postal code/,
    );
    const bare: typeof fetch = async () => new Response("{}", { status: 500 });
    await assert.rejects(
      createCheckoutSession(
        {
          orderId: "ord-9",
          currency: "USD",
          successUrl: "https://shop.example/orders",
          cancelUrl: "https://shop.example/checkout",
          lines: [],
          taxShipTo: { name: "Ada", line1: "1 Main St", city: "Chicago", postalCode: "1", country: "US" },
        },
        { secretKey: "sk_test", fetchImpl: bare },
      ),
      /Stripe customer failed \(500\)/,
    );
  });

  it("reads whether Stripe Tax is set up", async () => {
    const answer = (body: unknown, status = 200): typeof fetch => async () =>
      new Response(JSON.stringify(body), { status });
    assert.equal(await stripeTaxActive({ secretKey: "sk", fetchImpl: answer({ status: "active" }) }), true);
    assert.equal(await stripeTaxActive({ secretKey: "sk", fetchImpl: answer({ status: "pending" }) }), false);
    await assert.rejects(
      stripeTaxActive({ secretKey: "sk", fetchImpl: answer({ error: { message: "No such key" } }, 401) }),
      /No such key/,
    );
    await assert.rejects(stripeTaxActive({ secretKey: "sk", fetchImpl: answer({}, 500) }), /\(500\)/);
  });

  it("reads the tax Stripe collected from the session and the webhook", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({ id: "cs_1", payment_status: "paid", amount_total: 3889, total_details: { amount_tax: 314 } }),
        { status: 200 },
      );
    const session = await retrieveCheckoutSession("cs_1", { secretKey: "sk", fetchImpl });
    assert.equal(session.taxCents, 314);
    const event = parseStripeEvent(
      JSON.stringify({
        id: "evt_1",
        type: "checkout.session.completed",
        data: { object: { payment_status: "paid", amount_total: 3889, total_details: { amount_tax: 314 } } },
      }),
    );
    assert.equal(event.taxCents, 314);
    const untaxed = parseStripeEvent(
      JSON.stringify({ id: "evt_2", type: "x", data: { object: { total_details: { amount_tax: -1 } } } }),
    );
    assert.equal(untaxed.taxCents, undefined);
  });

  it("files a tote as goods and anything worn as clothing", () => {
    assert.equal(taxCodeFor("Tote Bag"), TAX_CODES.goods);
    assert.equal(taxCodeFor("T-Shirt"), TAX_CODES.clothing);
    assert.equal(taxCodeFor("Hoodie"), TAX_CODES.clothing);
    assert.equal(taxCodeFor(undefined), TAX_CODES.clothing);
  });
});
