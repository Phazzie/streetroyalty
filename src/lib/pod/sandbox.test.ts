import { describe, expect, it } from "vitest";
import { garmentMockupSvg } from "../gfx/garments/index.ts";
import {
  getPodProvider,
  readMarkup,
  readPaymentsMode,
  readPodMode,
  readStripeSecret,
  stripeKeyMismatch,
} from "./index.ts";
import { houseBlank, placementExtraCents } from "./house-blanks.ts";
import { applyMarkup, centsToDecimal, clampMarkup, formatMoney, moneyToCents } from "./money.ts";
import {
  buildMockupSvg,
  createSandboxProvider,
  sandboxVariantId,
  sharedSandboxOrders,
} from "./sandbox.ts";
import type { CatalogPiece } from "./catalog-rules.ts";
import type { DesignLayer } from "./types.ts";

const WORD: DesignLayer = {
  id: "t",
  type: "text",
  text: "CROWN",
  font: "Archivo Black",
  color: "#d6ff3c",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
};
const decode = (url: string) => decodeURIComponent(url.slice(url.indexOf(",") + 1));
const DRAFT = {
  externalId: "ord-1",
  shippingMethod: "STANDARD",
  currency: "USD",
  recipient: {
    name: "Ada",
    address1: "1 Main",
    city: "Austin",
    stateCode: "TX",
    countryCode: "US",
    zip: "78701",
  },
  items: [
    {
      externalId: "l",
      variantId: "tee-heavy-black-m",
      quantity: 1,
      retailCents: 3069,
      name: "Tee",
      placement: "front",
      technique: "dtg",
      fileUrl: "https://x.test/f.png",
    },
  ],
};

describe("the sandbox catalog", () => {
  const provider = createSandboxProvider();

  it("lists the house blanks, a page at a time", async () => {
    const all = await provider.listProducts();
    expect(all.products.map((product) => product.id)).toEqual([
      "tee-heavy",
      "hoodie-pullover",
      "crew-sweat",
      "longsleeve-block",
      "jogger-court",
      "tote-corner",
      "cap-dad",
      "beanie-cuffed",
      "cap-snapback",
      "cap-trucker",
      "hat-bucket",
      "tee-box",
      "hoodie-oversized",
      "hoodie-zip",
      "hoodie-dyed",
      "shorts-fleece",
    ]);
    const page = await provider.listProducts({ offset: 1, limit: 2 });
    expect(page).toMatchObject({ total: 16, offset: 1, limit: 2 });
    expect(page.products.map((product) => product.id)).toEqual(["hoodie-pullover", "crew-sweat"]);
  });

  it("prices every variant from its wholesale cost and the markup", async () => {
    for (const { id } of (await provider.listProducts()).products) {
      const product = await provider.getProduct(id);
      expect(product.variants.length).toBeGreaterThan(0);
      for (const variant of product.variants) {
        expect(variant.retailCents).toBe(applyMarkup(variant.wholesaleCents ?? 0, 2.2));
        expect(variant.printAreas.length).toBeGreaterThan(0);
      }
    }
  });

  it("charges more for the largest size", async () => {
    const tee = await provider.getProduct("tee-heavy");
    const price = (size: string) =>
      tee.variants.find((variant) => variant.id === `tee-heavy-black-${size}`)?.retailCents ?? 0;
    expect(price("2xl")).toBeGreaterThan(price("m"));
  });

  it("builds variant ids from color and size codes, not the labels", async () => {
    expect(sandboxVariantId("tee-heavy", "black", "m")).toBe("tee-heavy-black-m");
    expect(sandboxVariantId("tee-heavy", "black", "m")).not.toBe(sandboxVariantId("tee-heavy", "ink", "m"));
    const tee = await provider.getProduct("tee-heavy");
    const mint = tee.variants.find((variant) => variant.colorCode === "chalky-mint" && variant.sizeCode === "m");
    expect(mint?.color).toBe("Chalky Mint");
    expect(mint?.id).toBe("tee-heavy-chalky-mint-m");
    expect(mint?.id).not.toContain("Chalky");
    const renamed = tee.variants.map((variant) =>
      variant.colorCode === "black" ? { ...variant, color: "Ink" } : variant,
    );
    const ink = renamed.find((variant) => variant.sizeCode === "m" && variant.color === "Ink");
    expect(ink?.id).toBe("tee-heavy-black-m");
  });

  it("follows a different markup", async () => {
    const cheap = await createSandboxProvider(new Map(), 1).getProduct("tee-heavy");
    expect(cheap.variants[0]?.retailCents).toBe(Math.ceil((cheap.variants[0]?.wholesaleCents ?? 0) / 100) * 100);
  });

  it("carries no all-over piece", async () => {
    const { products } = await provider.listProducts();
    expect(products.some((item) => item.id.startsWith("aop-"))).toBe(false);
    await expect(provider.getProduct("aop-hoodie")).rejects.toMatchObject({ status: 404 });
  });

  it("answers 404 for a product it does not carry", async () => {
    await expect(provider.getProduct("yacht")).rejects.toMatchObject({ status: 404 });
  });
});

describe("sandbox mockups", () => {
  const provider = createSandboxProvider();

  it("draws every blank in every placement it offers", async () => {
    for (const { id } of (await provider.listProducts()).products) {
      const product = await provider.getProduct(id);
      const variant = product.variants[0];
      for (const placement of product.placements) {
        const mockup = await provider.createMockup({
          productId: id,
          variantId: variant?.id ?? "",
          placement: placement.placement,
          technique: placement.technique,
          colorHex: variant?.colorHex ?? "#000000",
          productType: product.type,
          layers: [WORD],
          printArea: variant?.printAreas[0],
        });
        expect(mockup.status).toBe("completed");
        expect(decode(mockup.mockupUrl ?? "")).toContain(">CROWN</text>");
      }
    }
  });

  it("refuses a placement the blank does not have, and a variant it does not carry", async () => {
    const request = {
      productId: "tote-corner",
      variantId: "tote-corner-black-one-size",
      placement: "sleeve_left",
      technique: "dtg",
      colorHex: "#000000",
      productType: "Tote",
      layers: [WORD],
    };
    await expect(provider.createMockup(request)).rejects.toMatchObject({ status: 400 });
    await expect(
      provider.createMockup({ ...request, placement: "front", variantId: "tote-corner-gold-xl" }),
    ).rejects.toThrow();
  });

  it("draws the snapback, trucker and bucket as their own shapes, and moves the window for the back and sides", () => {
    const drawn = (shape: "hat" | "snapback" | "trucker" | "bucket", placement: string) =>
      decode(buildMockupSvg({ shape, colorHex: "#141414", placement, layers: [] }));
    const pathOf = (svg: string) => /<path d="([^"]+)"/.exec(svg)?.[1];
    const windowOf = (svg: string) =>
      /<clipPath id="print"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/.exec(svg)?.slice(1);
    const dad = pathOf(drawn("hat", "embroidery_front"));
    const snap = pathOf(drawn("snapback", "embroidery_front"));
    const trucker = pathOf(drawn("trucker", "embroidery_front"));
    const bucket = pathOf(drawn("bucket", "embroidery_front"));
    expect(new Set([dad, snap, trucker, bucket]).size).toBe(4);
    expect(pathOf(drawn("snapback", "embroidery_back"))).not.toBe(snap);
    expect(pathOf(drawn("snapback", "embroidery_left"))).not.toBe(snap);
    expect(pathOf(drawn("snapback", "embroidery_right"))).not.toBe(pathOf(drawn("snapback", "embroidery_left")));
    expect(windowOf(drawn("snapback", "embroidery_back"))).not.toEqual(windowOf(drawn("snapback", "embroidery_front")));
    expect(windowOf(drawn("snapback", "embroidery_left"))).not.toEqual(windowOf(drawn("snapback", "embroidery_front")));
    expect(windowOf(drawn("snapback", "embroidery_front_large"))).not.toEqual(windowOf(drawn("snapback", "embroidery_front")));
    expect(windowOf(drawn("trucker", "embroidery_front_large"))).not.toEqual(windowOf(drawn("trucker", "embroidery_front")));
  });

  it("uses dark ink on a light garment and light ink on a dark one", () => {
    const outline = (colorHex: string) =>
      /stroke="(#[0-9a-f]{6})" stroke-width="3"/.exec(
        decode(buildMockupSvg({ shape: "tee", colorHex, placement: "front", layers: [] })),
      )?.[1];
    expect(outline("#efe6d6")).toBe("#141018");
    expect(outline("#141414")).toBe("#f6f1ff");
  });

  it("escapes text, colors and links so a design cannot inject markup", () => {
    const svg = decode(
      buildMockupSvg({
        shape: "tee",
        colorHex: '"/><script>alert(1)</script>',
        placement: "front",
        layers: [
          { ...WORD, text: `<b>&"'`, color: '"onload="alert(1)' },
          {
            id: "i",
            type: "image",
            src: 'https://cdn.test/a.png"><script>',
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
          },
          {
            id: "j",
            type: "image",
            src: "javascript:alert(1)",
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
          },
        ],
      }),
    );
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain('onload="alert');
    expect(svg).not.toContain("javascript:");
    expect(svg).toContain("&lt;b&gt;&amp;&quot;&apos;");
  });

  it("places picture layers, from a data image or an https link", () => {
    const svg = decode(
      buildMockupSvg({
        shape: "hoodie",
        colorHex: "#141414",
        placement: "back",
        layers: [
          {
            id: "a",
            type: "image",
            src: "data:image/png;base64,AAAA",
            x: 0.5,
            y: 0.5,
            scale: 1,
            rotation: 0,
          },
          {
            id: "b",
            type: "image",
            src: "https://cdn.test/a.png",
            x: 0.2,
            y: 0.2,
            scale: 0.5,
            rotation: 12,
          },
        ],
      }),
    );
    expect(svg.match(/<image /g)).toHaveLength(2);
  });

  it("draws an arched word one letter at a time", () => {
    const svg = decode(
      buildMockupSvg({
        shape: "tee",
        colorHex: "#141414",
        placement: "front",
        layers: [{ ...WORD, arc: -40 }],
      }),
    );
    expect(svg.match(/<text /g)).toHaveLength(5);
    expect(svg).toContain(">C</text>");
    expect(svg).toContain(">N</text>");
  });
});

describe("practice mockup layer looks", () => {
  const PICTURE: DesignLayer = {
    id: "i",
    type: "image",
    src: "https://cdn.test/a.png",
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
  };
  const draw = (layers: DesignLayer[]) =>
    decode(buildMockupSvg({ shape: "tee", colorHex: "#141414", placement: "front", layers }));

  it("leaves hidden layers out", () => {
    const svg = draw([{ ...WORD, hidden: true }, PICTURE]);
    expect(svg).not.toContain(">CROWN</text>");
    expect(svg.match(/<image /g)).toHaveLength(1);
  });

  it("draws opacity, clamped to a quarter, and flips", () => {
    expect(draw([{ ...WORD, opacity: 0.5 }])).toMatch(/<g opacity="0\.5"><text [^>]*>CROWN<\/text><\/g>/);
    expect(draw([{ ...PICTURE, opacity: 0 }])).toMatch(/<g opacity="0\.25"><image /);
    expect(draw([{ ...WORD, flipX: true }])).toMatch(/<text [^>]*scale\(-1 1\)/);
    expect(draw([{ ...PICTURE, flipY: true }])).toMatch(/<image [^>]*scale\(1 -1\)/);
  });

  it("mirrors an arched word the way the print file does: letters swap sides and turn the other way", () => {
    const turns = (svg: string) =>
      [...svg.matchAll(/<text x="([-\d.]+)" [^>]*transform="rotate\(([-\d.]+) /g)].map((m) => ({
        x: Number(m[1]),
        angle: Number(m[2]),
      }));
    const plain = turns(draw([{ ...WORD, arc: 40, rotation: 10 }]));
    const flipped = draw([{ ...WORD, arc: 40, rotation: 10, flipX: true }]);
    const mirrored = turns(flipped);
    expect(mirrored).toHaveLength(plain.length);
    const cx = 160 + 0.5 * 120; // the tee front's print window, at the layer's x
    plain.forEach((cell, index) => {
      // The print file turns a mirrored letter by r - θ where the plain one turns by r + θ.
      expect(mirrored[index]!.angle).toBeCloseTo(20 - cell.angle, 0);
      expect(mirrored[index]!.x).toBeCloseTo(2 * cx - cell.x, 0);
    });
    expect(flipped.match(/scale\(-1 1\)/g)).toHaveLength(plain.length);
  });

  it("draws exactly as before when the looks are at their defaults", () => {
    expect(draw([{ ...WORD, opacity: 1, flipX: false, hidden: false, locked: true }, PICTURE])).toBe(
      draw([WORD, PICTURE]),
    );
  });
});

describe("sandbox orders", () => {
  it("confirms a draft the shared practice printer lost to a restart, but only there", async () => {
    await expect(createSandboxProvider().confirmOrder("sb-4242")).rejects.toMatchObject({
      status: 404,
    });
    const shared = createSandboxProvider(sharedSandboxOrders());
    expect(await shared.confirmOrder("sb-4242")).toMatchObject({
      status: "pending",
      confirmed: true,
    });
    await expect(shared.confirmOrder("sb-4242")).rejects.toMatchObject({ status: 409 });
    await expect(shared.confirmOrder("pf-1")).rejects.toMatchObject({ status: 404 });
    sharedSandboxOrders().delete("sb-4242");
  });

  it("keeps a draft unconfirmed until told, then refuses a second confirm", async () => {
    const provider = createSandboxProvider();
    const draft = await provider.createDraftOrder(DRAFT);
    expect(draft).toMatchObject({ status: "draft", confirmed: false, externalId: "ord-1" });
    expect(await provider.confirmOrder(draft.id)).toMatchObject({
      status: "pending",
      confirmed: true,
    });
    await expect(provider.confirmOrder(draft.id)).rejects.toMatchObject({ status: 409 });
    expect((await provider.getOrder(draft.id)).confirmed).toBe(true);
  });

  it.each([
    ["no items", { items: [] }],
    ["a variant it cannot print", { items: [{ ...DRAFT.items[0], variantId: "yacht-1" }] }],
    ["an item with no print file", { items: [{ ...DRAFT.items[0], fileUrl: "" }] }],
  ])("refuses a draft with %s", async (_what, change) => {
    await expect(
      createSandboxProvider().createDraftOrder({ ...DRAFT, ...change } as typeof DRAFT),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("will not confirm a canceled draft, or cancel a confirmed order", async () => {
    const provider = createSandboxProvider();
    const canceled = await provider.createDraftOrder(DRAFT);
    await provider.cancelOrder(canceled.id);
    await expect(provider.confirmOrder(canceled.id)).rejects.toThrow(/Canceled/);
    const confirmed = await provider.createDraftOrder(DRAFT);
    await provider.confirmOrder(confirmed.id);
    await expect(provider.cancelOrder(confirmed.id)).rejects.toMatchObject({ status: 409 });
  });

  it("answers 404 for an order it never saw, and ignores a cancel for one", async () => {
    const provider = createSandboxProvider();
    await expect(provider.getOrder("sb-0")).rejects.toMatchObject({ status: 404 });
    await expect(provider.confirmOrder("sb-0")).rejects.toMatchObject({ status: 404 });
    await expect(provider.cancelOrder("sb-0")).resolves.toBeUndefined();
  });

  it("gives every order its own id", async () => {
    const provider = createSandboxProvider();
    const ids = await Promise.all(
      Array.from({ length: 5 }, () => provider.createDraftOrder(DRAFT).then((order) => order.id)),
    );
    expect(new Set(ids).size).toBe(5);
  });

  it("charges shipping by the piece, with express on top", async () => {
    const provider = createSandboxProvider();
    const rates = await provider.shippingRates({
      recipient: DRAFT.recipient,
      currency: "USD",
      items: [{ variantId: "x", quantity: 3, retailCents: 1 }],
    });
    expect(rates.map((rate) => [rate.id, rate.rateCents])).toEqual([
      ["STANDARD", 1095],
      ["EXPRESS", 1995],
    ]);
  });

  it("stands in for file upload, product sync and webhook setup without calling anyone", async () => {
    const provider = createSandboxProvider();
    expect(
      await provider.uploadFile({ url: "https://x.test/f.png", filename: "f.png" }),
    ).toMatchObject({ url: "https://x.test/f.png", status: "ok" });
    expect(await provider.getMockup("task-1")).toEqual({ id: "task-1", status: "completed" });
    expect(await provider.syncProduct({ externalId: "d1", name: "Tee", variants: [] })).toEqual({
      id: "sync-d1",
    });
    expect(
      await provider.syncProduct({ externalId: "d1", name: "Tee", variants: [], existingId: "77" }),
    ).toEqual({ id: "77" });
    expect((await provider.registerWebhooks("https://x.test/hook")).secretHex).toBeUndefined();
    expect((await provider.registerWebhooks("https://x.test/hook")).events).toEqual(
      expect.arrayContaining(["order_put_hold_approval", "order_remove_hold", "shipment_remove_hold"]),
    );
  });
});

describe("which mode the shop runs in", () => {
  it("stays unset until POD_MODE says sandbox or live", () => {
    expect(() => readPodMode({})).toThrow(/POD_MODE must be sandbox or live/);
    expect(() => readPodMode({ PRINTFUL_API_KEY: "pf" })).toThrow(/POD_MODE must be sandbox or live/);
    expect(readPodMode({ PRINTFUL_API_KEY: "pf", POD_MODE: " Sandbox " })).toBe("sandbox");
    expect(readPodMode({ POD_MODE: "LIVE" })).toBe("live");
    expect(() => readPodMode({ PRINTFUL_API_KEY: "   " })).toThrow(/POD_MODE must be sandbox or live/);
    expect(readPaymentsMode({})).toBe("sandbox");
    expect(readPaymentsMode({ STRIPE_SECRET_KEY: "sk" })).toBe("sandbox");
    expect(readPaymentsMode({ STRIPE_SECRET_KEY: "sk", PAYMENTS_MODE: "sandbox" })).toBe("sandbox");
    expect(readPaymentsMode({ PAYMENTS_MODE: "live" })).toBe("live");
    expect(readPaymentsMode({ STRIPE_SECRET_KEY: "sk", PAYMENTS_MODE: "live" })).toBe("live");
    expect(readPaymentsMode({ PAYMENTS_MODE: "banana" })).toBe("sandbox");
    expect(readPaymentsMode({ PAYMENTS_MODE: " Test " })).toBe("test");
  });

  it("matches the Stripe key to the card mode, so a test card never meets real money", () => {
    expect(stripeKeyMismatch("sandbox", "sk_live_x")).toBeNull();
    expect(stripeKeyMismatch("test", "sk_test_x")).toBeNull();
    expect(stripeKeyMismatch("test", "rk_test_x")).toBeNull();
    expect(stripeKeyMismatch("test", "sk_live_x")).toMatch(/refuses a live key/);
    expect(stripeKeyMismatch("live", "sk_live_x")).toBeNull();
    expect(stripeKeyMismatch("live", "sk_test_x")).toMatch(/cannot take real money/);
    expect(stripeKeyMismatch("live", "nonsense")).toMatch(/needs a Stripe live key/);
    expect(readStripeSecret("test", { STRIPE_SECRET_KEY: " sk_test_x " })).toBe("sk_test_x");
    expect(() => readStripeSecret("test", {})).toThrow(
      /STRIPE_SECRET_KEY is required when PAYMENTS_MODE=test/,
    );
    expect(() => readStripeSecret("live", { STRIPE_SECRET_KEY: "sk_test_x" })).toThrow(/test key/);
  });

  it("keeps the markup between one and five", () => {
    expect(readMarkup({})).toBe(2.2);
    expect(readMarkup({ STUDIO_MARKUP: "3" })).toBe(3);
    expect(readMarkup({ STUDIO_MARKUP: "0.2" })).toBe(1);
    expect(readMarkup({ STUDIO_MARKUP: "40" })).toBe(5);
    expect(readMarkup({ STUDIO_MARKUP: "free" })).toBe(2.2);
  });

  it("refuses to go live without a key, a store and a public address", () => {
    expect(() => getPodProvider({ POD_MODE: "live" })).toThrow(/PRINTFUL_API_KEY/);
    expect(() => getPodProvider({ POD_MODE: "live", PRINTFUL_API_KEY: "pf" })).toThrow(
      /PRINTFUL_STORE_ID/,
    );
    expect(() =>
      getPodProvider({ POD_MODE: "live", PRINTFUL_API_KEY: "pf", PRINTFUL_STORE_ID: "12" }),
    ).toThrow(/APP_PUBLIC_URL/);
    expect(
      getPodProvider({
        POD_MODE: "live",
        PRINTFUL_API_KEY: "pf",
        PRINTFUL_STORE_ID: " 12 ",
        APP_PUBLIC_URL: "https://shop.example",
      }).id,
    ).toBe("printful");
    expect(getPodProvider({ POD_MODE: "sandbox" }).id).toBe("sandbox");
    expect(() => getPodProvider({})).toThrow(/POD_MODE/);
  });
});

describe("money", () => {
  it("reads prices as whole cents, and refuses anything that is not a plain price", () => {
    expect(moneyToCents("13.95")).toBe(1395);
    expect(moneyToCents("13.9")).toBe(1390);
    expect(moneyToCents("13")).toBe(1300);
    expect(moneyToCents(" 4.75 ")).toBe(475);
    expect(moneyToCents(19.999)).toBe(2000);
    for (const bad of [
      "13.955",
      "-1",
      "1e3",
      "",
      "abc",
      "$5",
      null,
      undefined,
      {},
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(moneyToCents(bad)).toBeNull();
    }
  });

  it("writes cents back as a decimal string", () => {
    expect(centsToDecimal(3069)).toBe("30.69");
    expect(centsToDecimal(5)).toBe("0.05");
    expect(centsToDecimal(0)).toBe("0.00");
    expect(centsToDecimal(-250)).toBe("-2.50");
    expect(centsToDecimal(1999.6)).toBe("20.00");
  });

  it("never marks a price below cost or above five times it", () => {
    expect(clampMarkup(Number.NaN)).toBe(2.2);
    expect(applyMarkup(1000, 0)).toBe(1000);
    expect(applyMarkup(1000, 99)).toBe(5000);
    expect(applyMarkup(-50, 2)).toBe(0);
  });

  it("formats for display, and survives a currency it does not know", () => {
    expect(formatMoney(6983)).toBe("$69.83");
    expect(formatMoney(Number.NaN)).toBe("$0");
    expect(formatMoney(500, "not-a-currency")).toBe("$5");
    expect(formatMoney(595, "not-a-currency")).toBe("$5.95");
  });
});

describe("the neck labels in practice mode", () => {
  const provider = createSandboxProvider();

  it("offers the hoodie both labels, with what each can't be printed with, and a print area for each", async () => {
    const hoodie = await provider.getProduct("hoodie-pullover");
    const spot = (key: string) => hoodie.placements.find((item) => item.placement === key);
    expect(spot("label_inside")).toMatchObject({ title: "Inside label", technique: "dtg", extraWholesaleCents: 150, conflicts: ["label_outside"] });
    expect(spot("label_outside")).toMatchObject({ title: "Outside label", extraWholesaleCents: 275, conflicts: ["back", "label_inside"] });
    expect(spot("back")?.conflicts).toEqual(["label_outside"]);
    // The front clashes only with the stitched left chest.
    expect(spot("front")?.conflicts).toEqual(["embroidery_chest_left"]);
    expect(hoodie.variants.length).toBeGreaterThan(0);
    for (const variant of hoodie.variants) {
      expect(variant.printAreas.find((area) => area.placement === "label_inside")).toMatchObject({ widthIn: 2.5, heightIn: 0.94 });
      expect(variant.printAreas.find((area) => area.placement === "label_outside")).toMatchObject({ widthIn: 3, heightIn: 3 });
      // The front stays first, so anything that falls back to the first area still gets the front.
      expect(variant.printAreas[0]?.placement).toBe("front");
    }
    expect(placementExtraCents(houseBlank("hoodie-pullover"), ["front", "label_inside"])).toBe(150);
  });

  it("offers the tee only the outside label, and the joggers and tote none", async () => {
    const tee = await provider.getProduct("tee-heavy");
    expect(tee.placements.map((item) => item.placement)).toEqual(["front", "back", "sleeve_left", "sleeve_right", "label_outside", "embroidery_chest_left"]);
    for (const id of ["jogger-court", "tote-corner"]) {
      const product = await provider.getProduct(id);
      expect(product.placements.some((item) => /label/.test(item.placement) || item.conflicts)).toBe(false);
    }
  });

  it("draws a label spot with its own print area", async () => {
    const hoodie = await provider.getProduct("hoodie-pullover");
    const variant = hoodie.variants[0]!;
    for (const placement of ["label_inside", "label_outside"]) {
      const mockup = await provider.createMockup({
        productId: hoodie.id,
        variantId: variant.id,
        placement,
        technique: "dtg",
        colorHex: variant.colorHex,
        productType: hoodie.type,
        layers: [WORD],
        printArea: variant.printAreas.find((area) => area.placement === placement),
      });
      expect(mockup.status).toBe("completed");
      expect(decode(mockup.mockupUrl ?? "")).toContain(placement === "label_inside" ? "INSIDE LABEL" : "OUTSIDE LABEL");
    }
  });
});

describe("stitched spots in practice mode", () => {
  const provider = createSandboxProvider();

  it("offers the snapback, the retro trucker and the bucket hat, stitched, with a print area on every variant", async () => {
    for (const [id, spots, type, colours] of [
      ["cap-snapback", ["embroidery_front", "embroidery_front_large", "embroidery_back", "embroidery_left", "embroidery_right"], "Snapback", 17],
      ["cap-trucker", ["embroidery_front", "embroidery_front_large"], "Trucker", 20],
      ["hat-bucket", ["embroidery_front"], "Bucket Hat", 3],
    ] as const) {
      const product = await provider.getProduct(id);
      expect(product.placements.map((item) => [item.placement, item.technique])).toEqual(spots.map((key) => [key, "embroidery"]));
      expect(product.techniques).toEqual([{ key: "embroidery", title: "Embroidery", isDefault: true }]);
      expect(product.type).toBe(type);
      expect(product.colors.length).toBe(colours);
      for (const variant of product.variants) {
        for (const key of spots) expect(variant.printAreas.some((area) => area.placement === key), `${variant.id} ${key}`).toBe(true);
      }
    }
  });

  it("offers the dad hat and the beanie, stitched, with a print area on every variant", async () => {
    for (const [id, spots] of [
      ["cap-dad", ["embroidery_front", "embroidery_back"]],
      ["beanie-cuffed", ["embroidery_front"]],
    ] as const) {
      const product = await provider.getProduct(id);
      expect(product.placements.map((item) => [item.placement, item.technique])).toEqual(spots.map((key) => [key, "embroidery"]));
      expect(product.techniques).toEqual([{ key: "embroidery", title: "Embroidery", isDefault: true }]);
      expect(product.type).toBe(id === "cap-dad" ? "Hat" : "Beanie");
      expect(product.variants.length).toBeGreaterThan(10);
      for (const variant of product.variants) {
        for (const key of spots) expect(variant.printAreas.some((area) => area.placement === key), `${variant.id} ${key}`).toBe(true);
      }
    }
  });

  it("offers the hoodie a stitched left chest and wrists, clashing only with the front and the sleeves", async () => {
    const hoodie = await provider.getProduct("hoodie-pullover");
    const spot = (key: string) => hoodie.placements.find((item) => item.placement === key);
    expect(spot("embroidery_chest_left")).toMatchObject({ technique: "embroidery", conflicts: ["front"] });
    for (const key of ["embroidery_wrist_left", "embroidery_wrist_right"]) {
      expect(spot(key)).toMatchObject({ technique: "embroidery", conflicts: ["sleeve_left", "sleeve_right"] });
    }
    // The front and a wrist don't list each other: practice mode prints and stitches one piece.
    expect(spot("front")?.conflicts).not.toContain("embroidery_wrist_left");
    expect(spot("embroidery_wrist_left")?.conflicts).not.toContain("front");
    expect(hoodie.placements.find((item) => item.placement === "embroidery_chest_left")).toMatchObject({
      title: "Left chest (stitched)",
      extraWholesaleCents: 357,
      extraRetailCents: applyMarkup(357, 2.2),
    });
    // The printed technique stays the default; embroidery is listed second.
    expect(hoodie.techniques.map((item) => [item.key, item.isDefault])).toEqual([
      ["dtg", true],
      ["embroidery", false],
    ]);
    expect(placementExtraCents(houseBlank("hoodie-pullover"), ["embroidery_chest_left"])).toBe(357);
  });
  it("charges a top printed and stitched the mix charge, marked up, and a hat none", async () => {
    const hoodie = await provider.getProduct("hoodie-pullover");
    expect(hoodie.mixedExtraWholesaleCents).toBe(675);
    expect(hoodie.mixedExtraRetailCents).toBe(applyMarkup(675, 2.2));
    expect((await provider.getProduct("longsleeve-block")).mixedExtraWholesaleCents).toBe(595);
    for (const id of ["cap-dad", "beanie-cuffed", "cap-snapback", "cap-trucker", "hat-bucket", "tote-corner", "jogger-court"]) {
      const product = await provider.getProduct(id);
      expect(product.mixedExtraWholesaleCents, id).toBeUndefined();
      expect(product.mixedExtraRetailCents, id).toBeUndefined();
    }
    const listed = await provider.listProducts();
    expect(listed.products.find((item) => item.id === "crew-sweat")?.mixedExtraWholesaleCents).toBe(675);
  });
});

describe("the box tee, the three new hoodies and the fleece shorts in practice mode", () => {
  const provider = createSandboxProvider();
  /** The start-screen picture: the piece's own drawing in its first colour, an SR on the front. */
  const drawn = (shape: string, colorHex: string, ink: string) =>
    garmentMockupSvg({
      shape,
      colorHex,
      placement: "front",
      layers: [
        {
          id: "mark",
          type: "text",
          text: "SR",
          font: "Archivo Black",
          color: ink,
          x: 0.5,
          y: 0.5,
          scale: 1.1,
          rotation: 0,
        },
      ],
    });

  it("opens the full-zip hoodie with its five spots, the left chest stitched, drawn with its zip", async () => {
    const zip = await provider.getProduct("hoodie-zip");
    expect(zip).toMatchObject({ name: "Full-Zip Hoodie", type: "Zip Hoodie" });
    expect(
      zip.placements.map((item) => [
        item.placement,
        item.technique,
        item.extraWholesaleCents ?? 0,
        item.extraRetailCents ?? 0,
        item.conflicts ?? [],
      ]),
    ).toEqual([
      ["front", "dtg", 0, 0, ["embroidery_chest_left"]],
      ["back", "dtg", 595, applyMarkup(595, 2.2), ["label_outside"]],
      ["sleeve_left", "dtg", 595, applyMarkup(595, 2.2), []],
      ["sleeve_right", "dtg", 595, applyMarkup(595, 2.2), []],
      ["label_outside", "dtg", 249, applyMarkup(249, 2.2), ["back"]],
      ["embroidery_chest_left", "embroidery", 295, applyMarkup(295, 2.2), ["front"]],
    ]);
    expect(zip.mixedExtraWholesaleCents).toBe(595);
    expect(zip.variants).toHaveLength(60);
    expect(zip.variants.find((item) => item.id === "hoodie-zip-heather-grey-m")).toMatchObject({
      inStock: false,
      wholesaleCents: 2749,
      retailCents: 6100,
    });
    expect(zip.variants[0]?.printAreas.find((area) => area.placement === "front")).toMatchObject({
      widthIn: 13,
      heightIn: 13,
    });
    expect(zip.imageUrl).toBe(drawn("ziphoodie", "#1a1a1a", "#d6ff3c"));
    expect(zip.imageUrl).not.toBe(drawn("hoodie", "#1a1a1a", "#d6ff3c"));
  });

  it("opens the shorts with four legs and two stitched hem corners, none clashing", async () => {
    const shorts = await provider.getProduct("shorts-fleece");
    expect(
      shorts.placements.map((item) => [
        item.placement,
        item.technique,
        item.extraWholesaleCents ?? 0,
      ]),
    ).toEqual([
      ["leg_front_left", "dtg", 595],
      ["leg_front_right", "dtg", 595],
      ["leg_back_left", "dtg", 595],
      ["leg_back_right", "dtg", 595],
      ["embroidery_corner_left", "embroidery", 295],
      ["embroidery_corner_right", "embroidery", 295],
    ]);
    expect(shorts.placements.some((item) => item.conflicts)).toBe(false);
    expect(shorts.sizes).toEqual(["S", "M", "L", "XL", "2XL"]);
    expect(shorts.imageUrl).toBe(drawn("shorts", "#151515", "#d6ff3c"));
    // Mixing is allowed, and adds nothing: no leg rides free on the shorts' price.
    expect(shorts.mixedExtraWholesaleCents).toBe(595);
  });

  it("draws the oversized hoodie without cords, and prices all five at the default markup", async () => {
    expect((await provider.getProduct("hoodie-oversized")).imageUrl).toBe(
      drawn("hoodienocords", "#0e0b0b", "#d6ff3c"),
    );
    const retail = async (id: string, sizes: string[]) => {
      const product = await provider.getProduct(id);
      return sizes.map((size) => product.variants.find((item) => item.size === size)!.retailCents);
    };
    expect(await retail("tee-box", ["S", "2XL", "3XL", "4XL"])).toEqual([4000, 4400, 4800, 5300]);
    expect(await retail("hoodie-oversized", ["XL", "2XL", "3XL"])).toEqual([8200, 8700, 9100]);
    expect(await retail("hoodie-zip", ["M", "2XL", "3XL"])).toEqual([6100, 6500, 7000]);
    expect(await retail("hoodie-dyed", ["L", "2XL", "3XL"])).toEqual([9000, 9500, 9900]);
    expect(await retail("shorts-fleece", ["S", "2XL"])).toEqual([5900, 6300]);
    // The box tee's inside label at Printful's 3 x 1.13 strip, its native label for 99 cents.
    const tee = await provider.getProduct("tee-box");
    expect(tee.placements.find((item) => item.placement === "label_inside")).toMatchObject({
      extraWholesaleCents: 99,
      extraRetailCents: 300,
    });
    expect(
      tee.variants[0]?.printAreas.find((area) => area.placement === "label_inside"),
    ).toMatchObject({ widthIn: 3, heightIn: 1.13 });
  });
});

describe("a house piece's Printful id in practice mode", () => {
  // The heavyweight tee as the catalog sync would have stored it under Printful's 586.
  const synced586: CatalogPiece = {
    summary: {
      id: "586",
      name: "Unisex Garment-Dyed Heavyweight T-Shirt | Comfort Colors 1717",
      type: "T-SHIRT",
      group: "tees",
      description: "",
      colors: [{ name: "Black", hex: "#1a1a1a" }],
      sizes: ["S"],
      spots: [{ placement: "front", title: "Front", extraCents: 0 }],
      fromCents: 1395,
    },
    variants: [
      { id: "15114", size: "S", color: "Black", hex: "#1a1a1a", cents: 1395, areas: [{ placement: "front", widthIn: 12, heightIn: 16 }] },
    ],
  };
  const source = (rows: Record<string, CatalogPiece>) => ({
    piece: async (id: string) => rows[id] ?? null,
    productForVariant: async () => null,
  });

  it("opens the synced piece when the sync stored one", async () => {
    const product = await createSandboxProvider(new Map(), 2.2, source({ "586": synced586 })).getProduct("586");
    expect(product.id).toBe("586");
    expect(product.variants.map((item) => item.id)).toEqual(["15114"]);
  });

  it("opens the house piece when no synced row exists, with or without a pieces source", async () => {
    const house = await createSandboxProvider().getProduct("tee-heavy");
    for (const provider of [createSandboxProvider(new Map(), 2.2, source({})), createSandboxProvider()]) {
      const product = await provider.getProduct("586");
      expect(product.id).toBe("tee-heavy");
      expect(product.variants.map((item) => item.id)).toEqual(house.variants.map((item) => item.id));
    }
    await expect(createSandboxProvider().getProduct("999999")).rejects.toThrow("Unknown sandbox product 999999");
  });
});
