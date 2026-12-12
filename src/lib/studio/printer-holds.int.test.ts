import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSql } from "../db.ts";
import { processPrintfulWebhook } from "../pod/order-flow.ts";
import type { Email } from "../email/send.server.ts";
import { truncateAll } from "../../test/db.ts";
import { seedOrderRow } from "../../test/seed-order.ts";
import { seedUser } from "../../test/seed.ts";
import { PRINTFUL_WEBHOOK_SECRET, printfulEvent } from "../../test/webhooks.ts";
import { dbStore, listOrders } from "./orders.server.ts";
import { listShopOrders, markShopOrderHandled, retryFulfillment } from "./shop-orders.server.ts";

/**
 * Printful holding or canceling a paid order, through the real webhook and database. Mail is
 * caught, never sent: with `mail.on` false it answers as a site with no mail sender does.
 */

const outbox: Email[] = [];
const mail = vi.hoisted(() => ({ on: true }));

vi.mock("../email/send.server.ts", async (original) => ({
  ...(await original<typeof import("../email/send.server.ts")>()),
  sendEmail: async (email: Email) => {
    if (!mail.on) return { sent: false as const, reason: "not_configured" };
    outbox.push(email);
    return { sent: true as const, id: `m${outbox.length}` };
  },
}));

const ITEMS = [{ title: "Do Better Look Fly Tee", variantLabel: "Black / M", quantity: 1 }];
const SHEET = "https://www.printful.com/dashboard/approval-sheets/77";
const REASON = "The stitch file needs your OK before it is made.";

async function order(id: string, status: "submitted" | "paid" | "failed" | "awaiting_payment", paid = true) {
  await seedOrderRow(
    { id, status, paymentStatus: paid ? "paid" : "unpaid", totalCents: 3500, providerOrderId: `pf-${id}` },
    { userId: "dee", items: ITEMS },
  );
  const sql = await getSql();
  await sql`update orders set recipient_json = ${JSON.stringify({ name: "Dee", email: "dee@example.com" })},
    provider_status = ${status === "awaiting_payment" ? "draft" : "pending"}, tax_cents = 280 where id = ${id}`;
}

async function post(
  id: string,
  type: string,
  at: string,
  more: { status?: string; reason?: string; approvalFiles?: string[] } = {},
) {
  const signed = printfulEvent({ type, orderId: id, providerOrderId: `pf-${id}`, at, ...more });
  const answer = await processPrintfulWebhook({
    rawBody: signed.raw,
    signature: signed.signature,
    secret: PRINTFUL_WEBHOOK_SECRET,
    store: dbStore(await getSql()),
  });
  expect(answer.status).toBe(200);
  return answer;
}

async function row(id: string) {
  const sql = await getSql();
  const [found] = await sql<Record<string, unknown>>`
    select status, failure_reason, hold_reason, hold_alerted_at, hold_cleared_at, shop_handled_at, cancel_alerted_at
    from orders where id = ${id}
  `;
  return found ?? {};
}

const rail = async () => (await listShopOrders("boss")).stuck.map((ticket) => [ticket.id, ticket.stuck]);

beforeEach(async () => {
  outbox.length = 0;
  mail.on = true;
  await truncateAll();
  await seedUser("boss", "boss@example.com");
  await seedUser("dee", "dee@example.com");
  vi.stubEnv("STUDIO_ADMIN_EMAILS", "boss@example.com");
  vi.stubEnv("SHOP_ALERT_EMAIL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a paid order Printful holds", () => {
  it("hangs on the rail with Printful's words, the sheet and Printful's number, and the shop hears once", async () => {
    await order("h1", "submitted");
    const hold = { status: "onhold", reason: REASON, approvalFiles: [SHEET] };
    await post("h1", "order_put_hold_approval", "2026-12-01T10:00:00Z", hold);

    const [ticket] = (await listShopOrders("boss")).stuck;
    expect(ticket).toMatchObject({ id: "h1", stuck: "held", holdReason: REASON, holdLink: SHEET, printfulOrderId: "pf-h1", status: "submitted" });
    expect(outbox.map((email) => [email.to, email.subject])).toEqual([["boss@example.com", "[Test] Order H1 is held at Printful"]]);
    expect(outbox[0]?.text).toContain(`Printful said: ${REASON}`);
    expect(outbox[0]?.text).toContain(`Open the approval sheet: ${SHEET}`);
    // Printful's reason never becomes the order's failure note.
    expect((await row("h1")).failure_reason).toBeNull();

    // The same notice again, and a newer word about the same hold, send nothing.
    expect((await post("h1", "order_put_hold_approval", "2026-12-01T10:00:00Z", hold)).body).toEqual({ duplicate: true });
    await post("h1", "order_put_hold", "2026-12-01T11:00:00Z", { status: "onhold", reason: REASON });
    expect(outbox).toHaveLength(1);
  });

  it("comes off when Printful lifts it, goes back on and emails again for a new hold, and ignores late notices", async () => {
    await order("h2", "submitted");
    await post("h2", "order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold", reason: "Address" });
    await post("h2", "order_remove_hold", "2026-12-02T10:00:00Z", { status: "pending" });
    expect(await rail()).toEqual([]);
    // An older hold arriving late changes nothing.
    await post("h2", "order_put_hold_approval", "2026-12-01T12:00:00Z", { status: "onhold" });
    expect(await rail()).toEqual([]);

    await post("h2", "order_put_hold", "2026-12-03T10:00:00Z", { status: "onhold", reason: "Billing" });
    expect(await rail()).toEqual([["h2", "held"]]);
    expect(outbox).toHaveLength(2);
    // An older lift arriving late changes nothing either.
    await post("h2", "order_remove_hold", "2026-12-02T12:00:00Z", { status: "pending" });
    expect(await rail()).toEqual([["h2", "held"]]);
    expect((await listShopOrders("boss")).stuck[0]?.holdReason).toBe("Billing");
  });

  it("keeps a lift that arrives before its hold", async () => {
    await order("h3", "submitted");
    await post("h3", "order_remove_hold", "2026-12-02T10:00:00Z", { status: "pending" });
    await post("h3", "order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(await rail()).toEqual([]);
    expect(outbox).toEqual([]);
  });

  it("reads an update that says onhold as a hold, and lets go only on a lift or a finished order", async () => {
    await order("h4", "submitted");
    await post("h4", "order_updated", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(await rail()).toEqual([["h4", "held"]]);
    await post("h4", "order_updated", "2026-12-02T10:00:00Z", { status: "inprocess" });
    expect(await rail()).toEqual([["h4", "held"]]);
    await post("h4", "shipment_sent", "2026-12-03T10:00:00Z", { status: "inprocess" });
    expect(await rail()).toEqual([]);
  });

  it("holds a parcel the same way", async () => {
    await order("h5", "submitted");
    await post("h5", "shipment_put_hold_approval", "2026-12-01T10:00:00Z", { status: "inprocess", reason: "Thread colour", approvalFiles: [SHEET] });
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ stuck: "held", holdReason: "Thread colour", holdLink: SHEET });
    await post("h5", "shipment_remove_hold", "2026-12-02T10:00:00Z", { status: "inprocess" });
    expect(await rail()).toEqual([]);
  });

  it("does nothing for an order nobody paid", async () => {
    await order("u1", "awaiting_payment", false);
    await post("u1", "order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(await rail()).toEqual([]);
    expect(outbox).toEqual([]);
    expect((await listOrders("dee"))[0]?.onHold).toBe(false);
  });

  it("still shows on the rail with mail off, keeps the email due, and says alerts are off", async () => {
    mail.on = false;
    await order("h6", "submitted");
    await post("h6", "order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold", reason: "Billing" });
    const board = await listShopOrders("boss");
    expect(board.stuck.map((ticket) => ticket.stuck)).toEqual(["held"]);
    expect(board.mailOn).toBe(false);
    expect((await row("h6")).hold_alerted_at).toBeNull();

    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Shop <shop@example.com>");
    expect((await listShopOrders("boss")).mailOn).toBe(true);
  });

  it("comes off when the shop marks it handled, comes back on a newer hold, and is never sent to print again", async () => {
    await order("h7", "submitted");
    await post("h7", "order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold" });
    await expect(retryFulfillment("boss", "h7")).rejects.toThrow(/not waiting on a print retry/);
    await expect(markShopOrderHandled("dee", "h7")).rejects.toThrow(/run the shop/);
    expect(await markShopOrderHandled("boss", "h7")).toEqual({ orderId: "h7", handled: true });
    expect((await row("h7")).hold_cleared_at).not.toBeNull();
    expect((await row("h7")).shop_handled_at).toBeNull();
    expect(await rail()).toEqual([]);
    await expect(markShopOrderHandled("boss", "h7")).rejects.toThrow(/not waiting/);

    await post("h7", "order_put_hold", new Date(Date.now() + 60_000).toISOString(), { status: "onhold" });
    expect(await rail()).toEqual([["h7", "held"]]);
    expect(outbox).toHaveLength(2);
  });
});

describe("Printful's onhold update and its hold notice together", () => {
  it("emails once with the words and sheet when the bare update comes first in the same second", async () => {
    await order("t1", "submitted");
    await post("t1", "order_updated", "2026-12-01T10:00:00Z", { status: "onhold" });
    expect(outbox).toEqual([]);
    await post("t1", "order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: REASON, approvalFiles: [SHEET] });
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ stuck: "held", holdReason: REASON, holdLink: SHEET });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.text).toContain(`Printful said: ${REASON}`);
    expect(outbox[0]?.text).toContain(SHEET);
  });

  it("keeps the words and sheet when the bare update comes a second later", async () => {
    await order("t2", "submitted");
    await post("t2", "order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: REASON, approvalFiles: [SHEET] });
    await post("t2", "order_updated", "2026-12-01T10:00:01Z", { status: "onhold" });
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ stuck: "held", holdReason: REASON, holdLink: SHEET });
    expect(outbox).toHaveLength(1);
  });

  it("sends the hold email on a later notice once mail works, as the shop alert does", async () => {
    mail.on = false;
    await order("t3", "submitted");
    await post("t3", "order_put_hold", "2026-12-01T10:00:00Z", { status: "onhold", reason: "Billing" });
    expect((await row("t3")).hold_alerted_at).toBeNull();
    mail.on = true;
    await post("t3", "order_updated", "2026-12-01T11:00:00Z", { status: "onhold" });
    expect(outbox.map((email) => email.subject)).toEqual(["[Test] Order T3 is held at Printful"]);
    await post("t3", "order_updated", "2026-12-01T12:00:00Z", { status: "onhold" });
    expect(outbox).toHaveLength(1);
  });
});

describe("Printful's notices arriving out of step", () => {
  it("never emails a stale hold on the notice that lifts it", async () => {
    mail.on = false;
    await order("s1", "submitted");
    await post("s1", "order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: REASON, approvalFiles: [SHEET] });
    mail.on = true;
    await post("s1", "order_remove_hold", "2026-12-01T11:00:00Z", { status: "pending" });
    expect(outbox).toEqual([]);
    expect(await rail()).toEqual([]);
  });

  it("fills in the words and sheet from a hold notice that arrives after a newer bare onhold update", async () => {
    await order("s2", "submitted");
    await post("s2", "order_updated", "2026-12-01T10:00:01Z", { status: "onhold" });
    await post("s2", "order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: REASON, approvalFiles: [SHEET] });
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ stuck: "held", holdReason: REASON, holdLink: SHEET });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]?.text).toContain(SHEET);
  });
});

describe("a hold on an order whose money went back", () => {
  it.each([
    ["refunded in part", async (id: string) => dbStore(await getSql()).recordRefund(id, { amountRefundedCents: 500, chargeAmountCents: 3780 })],
    ["disputed", async (id: string) => dbStore(await getSql()).recordDispute(id, { status: "open", disputeId: `dp_${id}` })],
  ])("shows as money back, not a hold to approve, and sends no hold email (%s)", async (_name, moneyBack) => {
    const id = _name === "disputed" ? "m2" : "m1";
    await order(id, "submitted");
    await moneyBack(id);
    await post(id, "order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: REASON, approvalFiles: [SHEET] });
    expect(await rail()).toEqual([[id, "refunded"]]);
    expect(outbox).toEqual([]);
    expect(await markShopOrderHandled("boss", id)).toEqual({ orderId: id, handled: true });
    expect(await rail()).toEqual([]);
  });
});

describe("a paid order Printful cancels", () => {
  it("comes back on the rail and emails when the shop had already handled its failure", async () => {
    await order("c5", "submitted");
    await post("c5", "order_failed", "2026-12-01T10:00:00Z", { status: "failed", reason: "Bad file" });
    expect(await markShopOrderHandled("boss", "c5")).toEqual({ orderId: "c5", handled: true });
    expect(await rail()).toEqual([]);
    await post("c5", "order_canceled", "2026-12-01T11:00:00Z", { status: "canceled" });
    expect(await rail()).toEqual([["c5", "canceled"]]);
    expect(outbox.map((email) => email.subject)).toEqual([
      "[Test] Order C5 did not print",
      "[Test] Order C5 was canceled at Printful",
    ]);
  });

  it("marks a canceled ticket disputed when the buyer disputed the charge", async () => {
    await order("c6", "submitted");
    await dbStore(await getSql()).recordDispute("c6", { status: "open", disputeId: "dp_c6" });
    await post("c6", "order_canceled", "2026-12-01T10:00:00Z", { status: "canceled" });
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ stuck: "canceled", disputed: true });
    // The email says the same as the ticket: answer the dispute, don't refund on top of it.
    expect(outbox.map((email) => email.subject)).toEqual(["[Test] Order C6 was canceled at Printful"]);
    expect(outbox[0]?.text).toContain("answer the dispute in Stripe");
    expect(outbox[0]?.text).not.toContain("Refund it in Stripe");
  });

  it("hangs on the rail and the shop hears once, until someone says they refunded it", async () => {
    await order("c1", "submitted");
    await post("c1", "order_canceled", "2026-12-01T10:00:00Z", { status: "canceled", reason: "Out of stock" });
    const [ticket] = (await listShopOrders("boss")).stuck;
    expect(ticket).toMatchObject({ id: "c1", stuck: "canceled", status: "canceled", failureReason: "Printful canceled it: Out of stock" });
    expect(outbox.map((email) => email.subject)).toEqual(["[Test] Order C1 was canceled at Printful"]);
    expect(outbox[0]?.text).toContain("Printful said: Printful canceled it: Out of stock");
    await post("c1", "order_updated", "2026-12-01T11:00:00Z", { status: "canceled" });
    expect(outbox).toHaveLength(1);

    await expect(retryFulfillment("boss", "c1")).rejects.toThrow(/not waiting on a print retry/);
    expect(await markShopOrderHandled("boss", "c1")).toEqual({ orderId: "c1", handled: true });
    expect((await row("c1")).shop_handled_at).not.toBeNull();
    expect(await rail()).toEqual([]);
  });

  it("stays on the rail when a delayed draft update from before the cancel lands after it", async () => {
    await order("c7", "submitted");
    await post("c7", "order_canceled", "2026-12-01T11:00:00Z", { status: "canceled" });
    await post("c7", "order_created", "2026-12-01T09:00:00Z", { status: "draft" });
    expect(await rail()).toEqual([["c7", "canceled"]]);
    await post("c7", "order_updated", "2026-12-01T10:00:00Z", { status: "pending" });
    expect((await listShopOrders("boss")).stuck[0]?.providerStatus).toBe("canceled");
  });

  it("keeps a printer failure off the retry button when a delayed draft update lands after it", async () => {
    await order("c8", "submitted");
    await post("c8", "order_failed", "2026-12-01T10:00:00Z", { status: "failed", reason: "Bad file" });
    await post("c8", "order_created", "2026-12-01T09:00:00Z", { status: "draft" });
    expect(await rail()).toEqual([["c8", "printer"]]);
    // Printful has it: sending it again would print it twice.
    await expect(retryFulfillment("boss", "c8")).rejects.toThrow(/Printful already has this order/);
  });

  it("still tells the shop when an earlier failure was already emailed", async () => {
    await order("c2", "submitted");
    await post("c2", "order_failed", "2026-12-01T10:00:00Z", { status: "failed", reason: "Bad file" });
    expect(outbox.map((email) => email.subject)).toEqual(["[Test] Order C2 did not print"]);
    await post("c2", "order_canceled", "2026-12-01T11:00:00Z", { status: "canceled" });
    expect(outbox.map((email) => email.subject)).toEqual([
      "[Test] Order C2 did not print",
      "[Test] Order C2 was canceled at Printful",
    ]);
    // No reason this time, so the failure note stays.
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ stuck: "canceled", failureReason: expect.stringContaining("Bad file") });
  });

  it("stays quiet and off the rail when Stripe already refunded everything the buyer paid", async () => {
    await order("c3", "submitted");
    await dbStore(await getSql()).recordRefund("c3", { amountRefundedCents: 3780, chargeAmountCents: 3780, refundedInFull: true });
    // Refunded while Printful still has it: on the rail as that.
    expect(await rail()).toEqual([["c3", "refunded"]]);
    await post("c3", "order_canceled", "2026-12-01T10:00:00Z", { status: "canceled" });
    expect(await rail()).toEqual([]);
    expect(outbox).toEqual([]);
    expect((await row("c3")).cancel_alerted_at).toBeNull();
  });

  it("keeps the email due with mail off", async () => {
    mail.on = false;
    await order("c4", "submitted");
    await post("c4", "order_canceled", "2026-12-01T10:00:00Z", { status: "canceled" });
    expect(await rail()).toEqual([["c4", "canceled"]]);
    expect((await row("c4")).cancel_alerted_at).toBeNull();
  });
});

describe("a paid order refunded while Printful still has it", () => {
  it("hangs on the rail until the shop says it was canceled at Printful", async () => {
    await order("r1", "submitted");
    await dbStore(await getSql()).recordRefund("r1", { amountRefundedCents: 1000, chargeAmountCents: 3780 });
    expect(await rail()).toEqual([]);
    await dbStore(await getSql()).recordRefund("r1", { amountRefundedCents: 3780, chargeAmountCents: 3780, refundedInFull: true });
    expect((await listShopOrders("boss")).stuck[0]).toMatchObject({ id: "r1", stuck: "refunded", printfulOrderId: "pf-r1" });
    await expect(retryFulfillment("boss", "r1")).rejects.toThrow(/not waiting on a print retry/);
    expect(await markShopOrderHandled("boss", "r1")).toEqual({ orderId: "r1", handled: true });
    expect(await rail()).toEqual([]);
  });
});

describe("what the buyer sees", () => {
  it("says the order is on hold and nothing of Printful's", async () => {
    await order("b1", "submitted");
    await post("b1", "order_put_hold_approval", "2026-12-01T10:00:00Z", { status: "onhold", reason: REASON, approvalFiles: [SHEET] });
    const [mine] = await listOrders("dee");
    expect(mine).toMatchObject({ id: "b1", onHold: true, refundedInFull: false });
    const json = JSON.stringify(mine);
    for (const secret of [REASON, SHEET, "printful.com", "pf-b1", "onhold", "providerStatus", "providerOrderId"]) {
      expect(json).not.toContain(secret);
    }
    await post("b1", "order_remove_hold", "2026-12-02T10:00:00Z", { status: "pending" });
    expect((await listOrders("dee"))[0]?.onHold).toBe(false);
  });

  it("says when a paid order was canceled and whether it was refunded in full", async () => {
    await order("b2", "submitted");
    await post("b2", "order_canceled", "2026-12-01T10:00:00Z", { status: "canceled" });
    expect((await listOrders("dee"))[0]).toMatchObject({ status: "canceled", onHold: false, refundedInFull: false });
    await dbStore(await getSql()).recordRefund("b2", { amountRefundedCents: 3780, chargeAmountCents: 3780, refundedInFull: true });
    expect((await listOrders("dee"))[0]?.refundedInFull).toBe(true);
  });
});
