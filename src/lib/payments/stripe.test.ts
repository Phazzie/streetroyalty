import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import {
  STRIPE_TIMEOUT_MS,
  StripeError,
  TAX_CODES,
  checkoutSessionForPaymentIntent,
  createCheckoutSession,
  expireCheckoutSession,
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

describe("stripe page lifetime", () => {
  type Call = { url: string; method: string; body: string };
  function stripe(...answers: Array<{ status?: number; body?: unknown } | Error>) {
    const calls: Call[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", body: String(init?.body ?? "") });
      const next = answers.shift();
      if (!next) throw new Error("no answer left");
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next.body ?? {}), { status: next.status ?? 200 });
    };
    return { calls, fetchImpl };
  }

  it("closes the page 31 minutes after it opens, takes cards only, and tags the payment", async () => {
    const now = Date.UTC(2026, 11, 12, 18, 0, 0, 400);
    const { calls, fetchImpl } = stripe({ body: { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" } });
    const session = await createCheckoutSession(
      {
        orderId: "ord-9",
        currency: "USD",
        successUrl: "https://shop.example/orders",
        cancelUrl: "https://shop.example/checkout",
        lines: [{ name: "Night Tee", quantity: 1, unitAmountCents: 3200 }],
      },
      { secretKey: "sk_test", fetchImpl, now },
    );
    const sent = new URLSearchParams(calls[0]?.body);
    const expiresAt = Math.floor(now / 1000) + 1860;
    assert.equal(sent.get("expires_at"), String(expiresAt));
    assert.equal(sent.get("payment_intent_data[metadata][order_id]"), "ord-9");
    assert.equal(sent.get("payment_method_types[0]"), "card");
    assert.deepEqual(session, { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1", expiresAt: expiresAt * 1000 });
  });

  it("reads the payment and the page's state from a session", async () => {
    const { fetchImpl } = stripe(
      { body: { id: "cs_1", status: "complete", payment_status: "paid", payment_intent: "pi_1" } },
      { body: { id: "cs_2", status: "open", payment_intent: { id: "pi_2" } } },
    );
    const done = await retrieveCheckoutSession("cs_1", { secretKey: "sk", fetchImpl });
    assert.equal(done.paymentIntentId, "pi_1");
    assert.equal(done.status, "complete");
    const open = await retrieveCheckoutSession("cs_2", { secretKey: "sk", fetchImpl });
    assert.equal(open.paymentIntentId, undefined);
    assert.equal(open.status, "open");
  });

  it("expires a page, and asks Stripe what happened when it refuses", async () => {
    const ok = stripe({ body: { id: "cs_1", status: "expired" } });
    assert.equal(await expireCheckoutSession("cs_1", { secretKey: "sk", fetchImpl: ok.fetchImpl }), "expired");
    assert.equal(ok.calls[0]?.method, "POST");
    assert.equal(ok.calls[0]?.url, "https://api.stripe.com/v1/checkout/sessions/cs_1/expire");

    for (const status of ["complete", "expired", "open"] as const) {
      const refused = stripe(
        { status: 400, body: { error: { message: "anything at all" } } },
        { body: { id: "cs_1", status } },
      );
      assert.equal(await expireCheckoutSession("cs_1", { secretKey: "sk", fetchImpl: refused.fetchImpl }), status);
      assert.equal(refused.calls[1]?.url, "https://api.stripe.com/v1/checkout/sessions/cs_1");
    }

    const down = stripe({ status: 500, body: { error: { message: "Stripe is down" } } });
    await assert.rejects(expireCheckoutSession("cs_1", { secretKey: "sk", fetchImpl: down.fetchImpl }), /Stripe is down/);
    const offline = stripe(new TypeError("fetch failed"));
    await assert.rejects(expireCheckoutSession("cs_1", { secretKey: "sk", fetchImpl: offline.fetchImpl }), /fetch failed/);
    // The read is a GET, so a 5xx gets its one retry before giving up.
    const unreadable = stripe({ status: 400, body: {} }, { status: 502, body: {} }, { status: 502, body: {} });
    await assert.rejects(expireCheckoutSession("cs_1", { secretKey: "sk", fetchImpl: unreadable.fetchImpl }), /\(502\)/);
  });

  it("counts a page this key can't see as closed, without trusting a 5xx", async () => {
    const missing = stripe({ status: 404, body: { error: { message: "No such checkout.session" } } });
    assert.equal(await expireCheckoutSession("cs_live_1", { secretKey: "sk_live_k", fetchImpl: missing.fetchImpl }), "expired");
    const goneOnRead = stripe({ status: 400, body: {} }, { status: 404, body: {} });
    assert.equal(await expireCheckoutSession("cs_live_1", { secretKey: "sk_live_k", fetchImpl: goneOnRead.fetchImpl }), "expired");

    // A test-mode page left open when the shop switched to live keys, and the other way round.
    const none = stripe();
    assert.equal(await expireCheckoutSession("cs_test_1", { secretKey: "sk_live_k", fetchImpl: none.fetchImpl }), "expired");
    assert.equal(await expireCheckoutSession("cs_live_1", { secretKey: "rk_test_k", fetchImpl: none.fetchImpl }), "expired");
    assert.equal(none.calls.length, 0);

    const down = stripe({ status: 503, body: {} });
    await assert.rejects(expireCheckoutSession("cs_live_1", { secretKey: "sk_live_k", fetchImpl: down.fetchImpl }), /\(503\)/);
  });

  it("finds the order behind a payment from its checkout session", async () => {
    const found = stripe({ body: { data: [{ id: "cs_1", metadata: { order_id: "ord-1" } }] } });
    assert.equal(await checkoutSessionForPaymentIntent("pi_1", { secretKey: "sk", fetchImpl: found.fetchImpl }), "ord-1");
    assert.equal(found.calls[0]?.url, "https://api.stripe.com/v1/checkout/sessions?payment_intent=pi_1&limit=1");
    const byReference = stripe({ body: { data: [{ id: "cs_1", client_reference_id: "ord-2" }] } });
    assert.equal(await checkoutSessionForPaymentIntent("pi_1", { secretKey: "sk", fetchImpl: byReference.fetchImpl }), "ord-2");
    const none = stripe({ body: { data: [] } });
    assert.equal(await checkoutSessionForPaymentIntent("pi_1", { secretKey: "sk", fetchImpl: none.fetchImpl }), undefined);
    const refused = stripe({ status: 401, body: { error: { message: "Invalid API Key" } } });
    await assert.rejects(checkoutSessionForPaymentIntent("pi_1", { secretKey: "sk", fetchImpl: refused.fetchImpl }), /Invalid API Key/);
  });

  it("reads charges, disputes and expired sessions, and never throws on odd shapes", () => {
    const charge = parseStripeEvent(JSON.stringify({
      id: "evt_r", type: "charge.refunded", livemode: true,
      data: { object: { id: "ch_1", amount: 4000, amount_refunded: 1000, refunded: false, payment_intent: "pi_1", metadata: { order_id: "ord-1" } } },
    }));
    assert.equal(charge.objectId, "ch_1");
    assert.equal(charge.paymentIntentId, "pi_1");
    assert.equal(charge.chargeMetadataOrderId, "ord-1");
    assert.equal(charge.amountRefundedCents, 1000);
    assert.equal(charge.chargeAmountCents, 4000);
    assert.equal(charge.refundedInFull, false);
    assert.equal(charge.livemode, true);

    const dispute = parseStripeEvent(JSON.stringify({
      id: "evt_d", type: "charge.dispute.closed",
      data: { object: { id: "dp_1", status: "lost", payment_intent: "pi_1", charge: "ch_1" } },
    }));
    assert.equal(dispute.objectId, "dp_1");
    assert.equal(dispute.disputeStatus, "lost");
    assert.equal(dispute.paymentIntentId, "pi_1");
    assert.equal(dispute.chargeMetadataOrderId, undefined);
    assert.equal(dispute.disputeCreatedAt, undefined);
    const dated = parseStripeEvent(JSON.stringify({
      id: "evt_d2", type: "charge.dispute.created",
      data: { object: { id: "dp_2", status: "needs_response", created: 1765000000 } },
    }));
    assert.equal(dated.disputeCreatedAt, 1765000000000);

    const expired = parseStripeEvent(JSON.stringify({
      id: "evt_e", type: "checkout.session.expired",
      data: { object: { id: "cs_1", object: "checkout.session", metadata: { order_id: "ord-1" } } },
    }));
    assert.equal(expired.objectId, "cs_1");
    assert.equal(expired.orderId, "ord-1");
    assert.equal(expired.chargeMetadataOrderId, undefined);

    const odd = parseStripeEvent(JSON.stringify({ id: "evt_x", type: "charge.refunded", data: { object: { payment_intent: { id: "pi" }, amount_refunded: "10", status: 4, metadata: null } } }));
    assert.equal(odd.paymentIntentId, undefined);
    assert.equal(odd.amountRefundedCents, undefined);
    assert.equal(odd.disputeStatus, undefined);
    assert.equal(odd.objectId, undefined);
    assert.equal(parseStripeEvent(JSON.stringify({ id: "evt_y" })).objectId, undefined);
  });
});

describe("calling Stripe", () => {
  type Sent = { url: string; method: string; body: string; headers: Headers; signal?: AbortSignal | null };
  type Answer = { status?: number; body?: unknown; raw?: string; headers?: Record<string, string> } | Error | "hang";

  /** A fake Stripe that answers in turn; "hang" never answers until the call's own signal aborts it. */
  function stripe(...answers: Answer[]) {
    const calls: Sent[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        body: String(init?.body ?? ""),
        headers: new Headers(init?.headers),
        signal: init?.signal,
      });
      const next = answers.shift();
      if (!next) throw new Error("no answer left");
      if (next === "hang") {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        });
      }
      if (next instanceof Error) throw next;
      return new Response(next.raw ?? JSON.stringify(next.body ?? {}), { status: next.status ?? 200, headers: next.headers });
    };
    return { calls, fetchImpl };
  }

  const fast = { secretKey: "sk_test", retryDelayMs: 0 };
  const SESSION = { id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" };
  const input = {
    orderId: "ord-9",
    currency: "USD",
    successUrl: "https://shop.example/orders",
    cancelUrl: "https://shop.example/checkout",
    lines: [{ name: "Night Tee", quantity: 1, unitAmountCents: 3200 }],
  };

  it("allows each call 20 seconds", () => {
    expect(STRIPE_TIMEOUT_MS).toBe(20_000);
  });

  it("turns an HTML error page into a StripeError, never a parse error", async () => {
    const { fetchImpl } = stripe({ status: 502, raw: "<html>Bad gateway</html>" });
    const thrown = await createCheckoutSession(input, { ...fast, fetchImpl }).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(StripeError);
    expect(thrown).toMatchObject({ status: 502, message: "Stripe returned a non-JSON response" });
  });

  it("keys the session to the order, and repeats a lost answer once with the same key and bytes", async () => {
    const { calls, fetchImpl } = stripe(new TypeError("fetch failed"), { body: SESSION });
    const session = await createCheckoutSession(input, { ...fast, fetchImpl });
    expect(session.id).toBe("cs_1");
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.headers.get("idempotency-key"))).toEqual([
      "checkout-session-ord-9",
      "checkout-session-ord-9",
    ]);
    expect(calls[1]?.body).toBe(calls[0]?.body);
  });

  it("waits out a key Stripe is still working on", async () => {
    const busy = { status: 409, body: { error: { type: "idempotency_error", message: "another request is in progress" } } };
    const { calls, fetchImpl } = stripe("hang", busy, { body: SESSION });
    const session = await createCheckoutSession(input, { ...fast, timeoutMs: 20, fetchImpl });
    expect(session.id).toBe("cs_1");
    expect(calls).toHaveLength(3);
  });

  it("stops when Stripe says not to retry, and never repeats an unkeyed POST", async () => {
    const refused = stripe({ status: 500, headers: { "stripe-should-retry": "false" }, body: { error: { message: "no" } } });
    await expect(retrieveCheckoutSession("cs_1", { ...fast, fetchImpl: refused.fetchImpl })).rejects.toMatchObject({ status: 500 });
    expect(refused.calls).toHaveLength(1);
    const unkeyed = stripe(new TypeError("fetch failed"));
    await expect(expireCheckoutSession("cs_1", { ...fast, fetchImpl: unkeyed.fetchImpl })).rejects.toMatchObject({ status: 502 });
    expect(unkeyed.calls).toHaveLength(1);
  });

  it("repeats a keyed POST Stripe asks to repeat, but not its plain 500", async () => {
    const asked = stripe({ status: 500, headers: { "stripe-should-retry": "true" }, body: {} }, { body: SESSION });
    expect((await createCheckoutSession(input, { ...fast, fetchImpl: asked.fetchImpl })).id).toBe("cs_1");
    expect(asked.calls).toHaveLength(2);
    const saved = stripe({ status: 500, body: { error: { message: "saved" } } });
    await expect(createCheckoutSession(input, { ...fast, fetchImpl: saved.fetchImpl })).rejects.toMatchObject({ status: 500 });
    expect(saved.calls).toHaveLength(1);
  });

  it("repeats a read after a 500 or a 429", async () => {
    for (const status of [500, 429]) {
      const { calls, fetchImpl } = stripe({ status, body: {} }, { body: { id: "cs_1", status: "open" } });
      expect((await retrieveCheckoutSession("cs_1", { ...fast, fetchImpl })).status).toBe("open");
      expect(calls).toHaveLength(2);
    }
  });

  it("gives up on a call that hangs, with a 504, and sends a time limit with every call", async () => {
    const { calls, fetchImpl } = stripe("hang", "hang");
    const started = Date.now();
    await expect(stripeTaxActive({ ...fast, timeoutMs: 30, fetchImpl })).rejects.toMatchObject({
      name: "StripeError",
      status: 504,
    });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(calls).toHaveLength(2);
    expect(calls.every((call) => call.signal instanceof AbortSignal)).toBe(true);
  });

  it("keeps Stripe's error code, so tax trouble with an address can be told apart", async () => {
    const { fetchImpl } = stripe({
      status: 400,
      body: { error: { type: "invalid_request_error", code: "customer_tax_location_invalid", message: "bad address" } },
    });
    await expect(
      createCheckoutSession(
        { ...input, taxShipTo: { name: "Ada", line1: "1 Main St", city: "Chicago", postalCode: "1", country: "US" } },
        { ...fast, fetchImpl },
      ),
    ).rejects.toMatchObject({ status: 400, code: "customer_tax_location_invalid", type: "invalid_request_error" });
  });
});
