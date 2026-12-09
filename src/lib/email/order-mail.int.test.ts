import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedOrderRow } from "../../test/seed-order.ts";
import { dbStore } from "../studio/orders.server.ts";
import { sendOrderMail, sendShopAlert, shopAlertRecipients } from "./order-mail.server.ts";
import type { Email } from "./send.server.ts";

const ITEMS = [{ title: "Do Better Look Fly Tee", variantLabel: "Black / M", quantity: 2 }];

async function withRecipient(id: string, recipient: unknown) {
  const sql = await getSql();
  await sql`update orders set recipient_json = ${JSON.stringify(recipient)} where id = ${id}`;
}

beforeEach(async () => {
  await truncateAll();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("order emails", () => {
  it("sends 'it's in' once, to the address given at checkout", async () => {
    await seedOrderRow(
      {
        id: "o1",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 4095,
        providerOrderId: "p1",
      },
      { items: ITEMS },
    );
    await withRecipient("o1", { name: "Dee Royal", email: "dee@example.com" });
    const sent: Email[] = [];
    const send = vi.fn(async (email: Email) => {
      sent.push(email);
      return { sent: true as const, id: "m1" };
    });
    const sql = await getSql();
    expect(await sendOrderMail(sql, "o1", "placed", send)).toEqual({ sent: true, id: "m1" });
    expect(await sendOrderMail(sql, "o1", "placed", send)).toEqual({
      sent: false,
      reason: "not_due",
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(sent[0]?.to).toBe("dee@example.com");
    expect(sent[0]?.subject).toMatch(/^\[Test\] Order O1 is in$/);
    expect(sent[0]?.text).toContain("Hey Dee,");
    expect(sent[0]?.text).toContain("2 × Do Better Look Fly Tee (Black / M)");
    expect(sent[0]?.text).toContain("$40.95");
    // Not shipped yet, so no shipping email.
    expect(await sendOrderMail(sql, "o1", "shipped", send)).toEqual({
      sent: false,
      reason: "not_due",
    });
  });

  it("tries again on the next webhook when the mail server turned the email away", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await seedOrderRow(
      { id: "o9", status: "submitted", paymentStatus: "paid", totalCents: 2000, providerOrderId: "p9" },
      { items: ITEMS },
    );
    await withRecipient("o9", { name: "Dee", email: "dee@example.com" });
    const refused = vi.fn(async () => ({ sent: false as const, reason: "Invalid login" }));
    const sql = await getSql();
    expect(await sendOrderMail(sql, "o9", "placed", refused)).toEqual({ sent: false, reason: "Invalid login" });
    const [row] = await sql<{ emailed_placed_at: unknown }>`select emailed_placed_at from orders where id = 'o9'`;
    expect(row?.emailed_placed_at).toBeNull();
    const fine = vi.fn(async () => ({ sent: true as const, id: "m9" }));
    expect(await sendOrderMail(sql, "o9", "placed", fine)).toEqual({ sent: true, id: "m9" });
    expect(await sendOrderMail(sql, "o9", "placed", fine)).toEqual({ sent: false, reason: "not_due" });
    expect(fine).toHaveBeenCalledTimes(1);
  });

  it("sends 'it shipped' with tracking when Printful says it went out", async () => {
    vi.stubEnv("APP_PUBLIC_URL", "https://shop.example");
    await seedOrderRow(
      {
        id: "o2",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p2",
      },
      { items: ITEMS },
    );
    await withRecipient("o2", { name: "", email: "bo@example.com" });
    const sql = await getSql();
    const sent: Email[] = [];
    const send = vi.fn(async (email: Email) => {
      sent.push(email);
      return { sent: true as const, id: "m2" };
    });
    await dbStore(sql).applyProviderUpdate("o2", {
      status: "shipped",
      trackingNumber: "1Z999",
      trackingUrl: "https://track.example/1Z999",
    });
    expect(await sendOrderMail(sql, "o2", "shipped", send)).toEqual({
      sent: false,
      reason: "not_due",
    });
    // The store already claimed and tried it: without a mail key it is skipped, not resent.
    const fresh = "o3";
    await seedOrderRow(
      {
        id: fresh,
        status: "shipped",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p3",
      },
      { items: ITEMS },
    );
    await withRecipient(fresh, { name: "Bo", email: "bo@example.com" });
    await sql`update orders set tracking_number = '1Z999', tracking_url = 'https://track.example/1Z999' where id = ${fresh}`;
    expect((await sendOrderMail(sql, fresh, "shipped", send)).sent).toBe(true);
    expect(sent[0]?.subject).toMatch(/shipped$/);
    expect(sent[0]?.text).toContain("Tracking number: 1Z999");
    expect(sent[0]?.html).toContain("https://track.example/1Z999");
  });

  it("skips an order with no usable address, and never throws", async () => {
    await seedOrderRow(
      {
        id: "o4",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p4",
      },
      { items: ITEMS },
    );
    const sql = await getSql();
    const send = vi.fn();
    expect(await sendOrderMail(sql, "o4", "placed", send)).toEqual({
      sent: false,
      reason: "no_address",
    });
    expect(send).not.toHaveBeenCalled();

    await seedOrderRow(
      {
        id: "o5",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p5",
      },
      { items: ITEMS },
    );
    await withRecipient("o5", { email: "x@example.com" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = vi.fn(async () => ({ sent: false as const, reason: "domain not verified" }));
    expect(await sendOrderMail(sql, "o5", "placed", failing)).toEqual({
      sent: false,
      reason: "domain not verified",
    });
    expect(warn).toHaveBeenCalled();
    const broken = { query: () => Promise.reject(new Error("db down")) } as unknown as typeof sql;
    const brokenSql = Object.assign(() => Promise.reject(new Error("db down")), broken);
    expect(await sendOrderMail(brokenSql as unknown as typeof sql, "o6", "placed", send)).toEqual({
      sent: false,
      reason: "error",
    });
  });
});

describe("telling the shop about a stuck order", () => {
  function catcher() {
    const sent: Email[] = [];
    const send = vi.fn(async (email: Email) => {
      sent.push(email);
      return { sent: true as const, id: `m${sent.length}` };
    });
    return { sent, send };
  }

  it("emails each shop admin once when a paid order fails to print, with the printer's note", async () => {
    vi.stubEnv("APP_PUBLIC_URL", "https://shop.example");
    await seedOrderRow(
      {
        id: "f1",
        status: "failed",
        paymentStatus: "paid",
        totalCents: 4095,
        providerOrderId: "p1",
      },
      { items: ITEMS },
    );
    await withRecipient("f1", { name: "Dee Royal", email: "dee@example.com" });
    const sql = await getSql();
    await sql`update orders set failure_reason = 'Printful 400: file too small' where id = 'f1'`;
    const { sent, send } = catcher();
    const env = {
      STUDIO_ADMIN_EMAILS: "boss@example.com, partner@example.com",
    } as NodeJS.ProcessEnv;

    expect((await sendShopAlert(sql, "f1", send, env)).sent).toBe(true);
    expect(await sendShopAlert(sql, "f1", send, env)).toEqual({ sent: false, reason: "not_due" });

    expect(sent.map((email) => email.to)).toEqual(["boss@example.com", "partner@example.com"]);
    expect(sent[0]?.subject).toBe("[Test] Order F1 did not print");
    expect(sent[0]?.text).toContain("Buyer: Dee Royal, dee@example.com");
    expect(sent[0]?.text).toContain("What went wrong: Printful 400: file too small");
    expect(sent[0]?.text).toContain("https://shop.example/shop-orders");
  });

  it("goes to SHOP_ALERT_EMAIL when set, and still goes out when the buyer left no address", async () => {
    await seedOrderRow(
      {
        id: "h1",
        status: "needs_review",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: null,
      },
      { items: ITEMS },
    );
    const sql = await getSql();
    const { sent, send } = catcher();
    const env = {
      SHOP_ALERT_EMAIL: "orders@example.com",
      STUDIO_ADMIN_EMAILS: "boss@example.com",
    } as NodeJS.ProcessEnv;

    expect((await sendShopAlert(sql, "h1", send, env)).sent).toBe(true);
    expect(sent.map((email) => email.to)).toEqual(["orders@example.com"]);
    expect(sent[0]?.subject).toBe("[Test] Order H1 is on hold");
    expect(sent[0]?.text).toContain("Refund it in Stripe");
  });

  it("says nothing about an order that is fine, or was never paid", async () => {
    await seedOrderRow(
      {
        id: "ok1",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p",
      },
      { items: ITEMS },
    );
    await seedOrderRow(
      {
        id: "un1",
        status: "failed",
        paymentStatus: "unpaid",
        totalCents: 3500,
        providerOrderId: null,
      },
      { items: ITEMS },
    );
    const sql = await getSql();
    const { send } = catcher();
    expect(await sendShopAlert(sql, "ok1", send)).toEqual({ sent: false, reason: "not_due" });
    expect(await sendShopAlert(sql, "un1", send)).toEqual({ sent: false, reason: "not_due" });
    expect(send).not.toHaveBeenCalled();
  });

  it("is sent by the order store the moment a print fails", async () => {
    await seedOrderRow(
      { id: "s1", status: "paid", paymentStatus: "paid", totalCents: 3500, providerOrderId: "p" },
      { items: ITEMS },
    );
    const sql = await getSql();
    // No mail key here, so nothing leaves, and the order stays due for an alert once mail works.
    await dbStore(sql).markFulfillmentFailed("s1", "Printful timed out");
    const rows = await sql<{
      shop_alerted_at: unknown;
    }>`select shop_alerted_at from orders where id = 's1'`;
    expect(rows[0]?.shop_alerted_at).toBeNull();
    const { sent, send } = catcher();
    expect(
      (
        await sendShopAlert(sql, "s1", send, {
          STUDIO_ADMIN_EMAILS: "boss@example.com",
        } as NodeJS.ProcessEnv)
      ).sent,
    ).toBe(true);
    expect(sent).toHaveLength(1);
  });
});

describe("who hears about stuck orders", () => {
  it("prefers SHOP_ALERT_EMAIL, then the admins, then the shop inbox", () => {
    expect(
      shopAlertRecipients({
        SHOP_ALERT_EMAIL: "a@x.com, nope",
        STUDIO_ADMIN_EMAILS: "b@x.com",
      } as NodeJS.ProcessEnv),
    ).toEqual(["a@x.com"]);
    expect(
      shopAlertRecipients({ STUDIO_ADMIN_EMAILS: "b@x.com,c@x.com" } as NodeJS.ProcessEnv),
    ).toEqual(["b@x.com", "c@x.com"]);
    expect(shopAlertRecipients({ SHOP_EMAIL: "shop@x.com" } as NodeJS.ProcessEnv)).toEqual([
      "shop@x.com",
    ]);
  });
});
