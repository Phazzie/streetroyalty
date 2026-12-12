import { afterAll, describe, expect, it } from "vitest";
import { completeText } from "./ai/grok.server.ts";
import { createCheckoutSession } from "./payments/stripe.ts";
import { createPrintfulProvider } from "./pod/printful.ts";
import { CLAUDE_KEYS } from "../test/fixtures/anthropic.ts";
import { XAI_KEYS } from "../test/fixtures/xai.ts";

/**
 * Real calls to the real services, to catch them changing under us. This is the
 * only place the mocked payloads in src/test/fixtures are checked against
 * reality. It runs only with LIVE=1 (`npm run test:live`), never on a pull
 * request, and each service is skipped when its key is not set.
 *
 * What it costs: one 16-token xAI completion and one short Claude answer, about a cent together. Everything
 * else is a free read or a Stripe test-mode object. The counter below fails the
 * run if a change ever makes it spend more.
 */

const MOST_PAID_CALLS = 4;
let paidCalls = 0;

const env = (name: string) => process.env[name]?.trim() || "";
const realFetch = globalThis.fetch;

/** Count anything sent to a host that bills per request. */
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if ((url.host === "api.x.ai" || url.host === "api.anthropic.com") && (init?.method ?? "GET") === "POST") paidCalls += 1;
  return realFetch(input, init);
}) as typeof fetch;

afterAll(() => {
  globalThis.fetch = realFetch;
  expect(paidCalls, "paid calls made by the live run").toBeLessThanOrEqual(MOST_PAID_CALLS);
});

function hasKeys(value: unknown, keys: string[]): void {
  expect(value).toBeTypeOf("object");
  for (const key of keys) expect(value, `missing "${key}"`).toHaveProperty(key);
}

describe.skipIf(!env("XAI_API_KEY"))("xAI", () => {
  it("still answers a chat completion in the shape the app reads", async () => {
    const response = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env("XAI_API_KEY")}`,
      },
      body: JSON.stringify({
        model: "grok-4.5",
        max_tokens: 16,
        temperature: 0,
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
      }),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const body = (await response.json()) as { choices: unknown[] };
    hasKeys(body, XAI_KEYS.chat);
    hasKeys(body.choices[0], XAI_KEYS.chatChoice);
  });

  it.skipIf(env("LIVE_TEXT_TWICE") !== "1")(
    "returns text through the app's own client",
    async () => {
      expect(await completeText("Reply with the single word: ok", 16)).toBeTruthy();
    },
  );
});

// A live key would create a real, payable session. Only a test key is ever used here.
describe.skipIf(!env("ANTHROPIC_API_KEY"))("Claude", () => {
  it("still answers a message in the shape the app reads, on the model the app asks for", async () => {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": env("ANTHROPIC_API_KEY"),
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-opus-5-5",
        max_tokens: 400,
        output_config: { effort: "low" },
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
      }),
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const body = (await response.json()) as { usage: unknown };
    hasKeys(body, CLAUDE_KEYS.message);
    hasKeys(body.usage, CLAUDE_KEYS.usage);
  });
});

describe.skipIf(!env("STRIPE_SECRET_KEY").startsWith("sk_test_"))("Stripe, test mode", () => {
  it("still creates a Checkout session from the app's request", async () => {
    const session = await createCheckoutSession(
      {
        orderId: `live-check-${Date.now()}`,
        currency: "USD",
        lines: [{ name: "Contract check", quantity: 1, unitAmountCents: 100 }],
        successUrl: "https://example.com/orders?session_id={CHECKOUT_SESSION_ID}",
        cancelUrl: "https://example.com/checkout?canceled=1",
      },
      { secretKey: env("STRIPE_SECRET_KEY") },
    );
    expect(session.id).toMatch(/^cs_test_/);
    expect(session.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
  });
});

describe.skipIf(!env("PRINTFUL_API_KEY"))("Printful", () => {
  it("still lists the catalog and prices a product the way the app reads them", async () => {
    const provider = createPrintfulProvider({
      apiKey: env("PRINTFUL_API_KEY"),
      storeId: env("PRINTFUL_STORE_ID") || undefined,
    });
    const page = await provider.listProducts({ limit: 1, offset: 0 });
    expect(page.products).toHaveLength(1);
    const product = await provider.getProduct(page.products[0]?.id ?? "");
    expect(product.variants.length).toBeGreaterThan(0);
    expect(product.variants.some((variant) => variant.printAreas.length > 0)).toBe(true);
  });

  // Two real draft orders on the hoodie (380, Black M), each deleted at once. A draft costs
  // nothing until it is confirmed, and this never confirms. Opt-in, run by hand once before
  // the neck labels go live: LIVE_PRINTFUL_DRAFT=1 and a public print file in LIVE_PRINT_FILE_URL.
  it.skipIf(env("LIVE_PRINTFUL_DRAFT") !== "1" || !env("LIVE_PRINT_FILE_URL"))(
    "takes a draft order with a neck label beside another spot, the way the app sends it",
    async () => {
      const provider = createPrintfulProvider({
        apiKey: env("PRINTFUL_API_KEY"),
        storeId: env("PRINTFUL_STORE_ID") || undefined,
      });
      const url = env("LIVE_PRINT_FILE_URL");
      const area = (placement: string, widthIn: number, heightIn: number) => ({ placement, widthIn, heightIn, dpi: 150 });
      const pairs = [
        [area("back", 12, 16), area("label_inside", 2.5, 0.94)],
        [area("front", 12, 12), area("label_outside", 3, 3)],
      ];
      const made: string[] = [];
      try {
        for (const [index, spots] of pairs.entries()) {
          const order = await provider.createDraftOrder({
            externalId: `label-check-${Date.now()}-${index}`,
            shippingMethod: "STANDARD",
            currency: "USD",
            recipient: { name: "Label Check", address1: "19749 Dearborn St", city: "Chatsworth", stateCode: "CA", countryCode: "US", zip: "91311" },
            items: [
              {
                externalId: `label-check-item-${index}`,
                variantId: "10780",
                quantity: 1,
                retailCents: 6000,
                name: "Label check hoodie",
                placement: spots[0]!.placement,
                technique: "dtg",
                fileUrl: url,
                files: spots.map((spot) => ({ placement: spot.placement, url, area: spot })),
              },
            ],
          });
          if (order.id) made.push(order.id);
          expect(order.confirmed).toBe(false);
          expect(order.status).toBe("draft");
        }
      } finally {
        for (const id of made) await provider.cancelOrder(id);
      }
    },
  );

  // Three real draft orders, each deleted at once and never confirmed: the dad hat (206, Black)
  // stitched on the front, the hoodie (380, Black S) stitched on the left chest and left wrist,
  // and the hat again with the SAME file, to see whether Printful charges the stitch file fee
  // twice. Each draft's costs.digitization is logged. Opt-in, run by hand once before stitched
  // pieces go live, with the shop owner's OK: LIVE_PRINTFUL_DRAFT=1 and LIVE_PRINT_FILE_URL.
  it.skipIf(env("LIVE_PRINTFUL_DRAFT") !== "1" || !env("LIVE_PRINT_FILE_URL"))(
    "takes stitched draft orders the way the app sends them, and shows the stitch file fee",
    async () => {
      const apiKey = env("PRINTFUL_API_KEY");
      const storeId = env("PRINTFUL_STORE_ID");
      const provider = createPrintfulProvider({ apiKey, storeId: storeId || undefined });
      const url = env("LIVE_PRINT_FILE_URL");
      const area = (placement: string, widthIn: number, heightIn: number) => ({ placement, widthIn, heightIn, dpi: 150 });
      const drafts = [
        { variantId: "7854", spots: [area("embroidery_front", 4, 1.75)] },
        { variantId: "10779", spots: [area("embroidery_chest_left", 4, 4), area("embroidery_wrist_left", 2, 3)] },
        { variantId: "7854", spots: [area("embroidery_front", 4, 1.75)] },
      ];
      /** Printful works a draft's costs out after it is made, so ask a few times. */
      async function digitization(id: string): Promise<unknown> {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const response = await fetch(`https://api.printful.com/v2/orders/${encodeURIComponent(id)}`, {
            headers: { Authorization: `Bearer ${apiKey}`, ...(storeId ? { "X-PF-Store-Id": storeId } : {}) },
          });
          const costs = ((await response.json()) as { data?: { costs?: { calculation_status?: string; digitization?: unknown } } }).data?.costs;
          if (costs && costs.calculation_status !== "calculating") return costs.digitization;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        return "not worked out yet";
      }
      const made: string[] = [];
      try {
        for (const [index, draft] of drafts.entries()) {
          const order = await provider.createDraftOrder({
            externalId: `stitch-check-${Date.now()}-${index}`,
            shippingMethod: "STANDARD",
            currency: "USD",
            recipient: { name: "Stitch Check", address1: "19749 Dearborn St", city: "Chatsworth", stateCode: "CA", countryCode: "US", zip: "91311" },
            items: [
              {
                externalId: `stitch-check-item-${index}`,
                variantId: draft.variantId,
                quantity: 1,
                retailCents: 6000,
                name: "Stitch check",
                placement: draft.spots[0]!.placement,
                technique: "embroidery",
                fileUrl: url,
                files: draft.spots.map((spot) => ({ placement: spot.placement, url, area: spot })),
              },
            ],
          });
          if (order.id) made.push(order.id);
          expect(order.confirmed).toBe(false);
          expect(order.status).toBe("draft");
          console.info(`[live] stitched draft ${index + 1} (${draft.variantId}): digitization ${JSON.stringify(await digitization(order.id))}`);
        }
      } finally {
        for (const id of made) await provider.cancelOrder(id);
      }
    },
  );

  // Two real draft orders, each deleted at once and never confirmed: the hoodie (380, Black S)
  // printed on the front and stitched on the left wrist, and the tee (586, Black S) printed on
  // the back and stitched on the left chest, each file with its own technique. Each draft's
  // costs and item prices are logged, to check the mix charge against Printful's real figure.
  // Opt-in, run by hand once before MIXED_LIVE flips, with the shop owner's OK:
  // LIVE_PRINTFUL_DRAFT=1 and LIVE_PRINT_FILE_URL.
  it.skipIf(env("LIVE_PRINTFUL_DRAFT") !== "1" || !env("LIVE_PRINT_FILE_URL"))(
    "takes printed and stitched draft orders, each file with its own technique, and shows what they cost",
    async () => {
      const apiKey = env("PRINTFUL_API_KEY");
      const storeId = env("PRINTFUL_STORE_ID");
      const provider = createPrintfulProvider({ apiKey, storeId: storeId || undefined });
      const url = env("LIVE_PRINT_FILE_URL");
      const file = (placement: string, technique: string, widthIn: number, heightIn: number) => ({
        placement,
        url,
        technique,
        area: { placement, widthIn, heightIn, dpi: 150 },
      });
      const drafts = [
        { variantId: "10779", files: [file("front", "dtg", 12, 12), file("embroidery_wrist_left", "embroidery", 2, 3)] },
        { variantId: "15114", files: [file("back", "dtg", 12, 16), file("embroidery_chest_left", "embroidery", 4, 4)] },
      ];
      /** Printful works a draft's costs out after it is made, so ask a few times. */
      async function costs(id: string): Promise<unknown> {
        for (let attempt = 0; attempt < 6; attempt += 1) {
          const response = await fetch(`https://api.printful.com/v2/orders/${encodeURIComponent(id)}`, {
            headers: { Authorization: `Bearer ${apiKey}`, ...(storeId ? { "X-PF-Store-Id": storeId } : {}) },
          });
          const data = ((await response.json()) as { data?: { costs?: { calculation_status?: string }; order_items?: { price?: unknown }[] } }).data;
          if (data?.costs && data.costs.calculation_status !== "calculating") {
            return { costs: data.costs, itemPrices: (data.order_items ?? []).map((item) => item.price) };
          }
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        return "not worked out yet";
      }
      const made: string[] = [];
      try {
        for (const [index, draft] of drafts.entries()) {
          const order = await provider.createDraftOrder({
            externalId: `mix-check-${Date.now()}-${index}`,
            shippingMethod: "STANDARD",
            currency: "USD",
            recipient: { name: "Mix Check", address1: "19749 Dearborn St", city: "Chatsworth", stateCode: "CA", countryCode: "US", zip: "91311" },
            items: [
              {
                externalId: `mix-check-item-${index}`,
                variantId: draft.variantId,
                quantity: 1,
                retailCents: 6000,
                name: "Mix check",
                placement: draft.files[0]!.placement,
                technique: "dtg",
                fileUrl: url,
                files: draft.files,
              },
            ],
          });
          if (order.id) made.push(order.id);
          expect(order.confirmed).toBe(false);
          expect(order.status).toBe("draft");
          console.info(`[live] mixed draft ${index + 1} (${draft.variantId}): ${JSON.stringify(await costs(order.id))}`);
        }
      } finally {
        for (const id of made) await provider.cancelOrder(id);
      }
    },
  );
});
