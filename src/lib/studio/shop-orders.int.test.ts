import { beforeEach, describe, expect, it } from "vitest";
import { getSql } from "../db.ts";
import { truncateAll } from "../../test/db.ts";
import { seedOrderRow } from "../../test/seed-order.ts";
import { seedUser } from "../../test/seed.ts";
import { dbStore } from "./orders.server.ts";
import { listShopOrders, markShopOrderHandled, retryFulfillment } from "./shop-orders.server.ts";

const ITEMS = [{ title: "Do Better Look Fly Tee", variantLabel: "Black / M", quantity: 1 }];

async function setRow(
  id: string,
  patch: { reason?: string; updatedMinutesAgo?: number; email?: string },
) {
  const sql = await getSql();
  if (patch.reason) await sql`update orders set failure_reason = ${patch.reason} where id = ${id}`;
  if (patch.updatedMinutesAgo) {
    const at = new Date(Date.now() - patch.updatedMinutesAgo * 60_000).toISOString();
    await sql`update orders set updated_at = ${at}::timestamptz where id = ${id}`;
  }
  if (patch.email) {
    await sql`update orders set recipient_json = ${JSON.stringify({ name: "Dee", email: patch.email })} where id = ${id}`;
  }
}

beforeEach(async () => {
  await truncateAll();
  await seedUser("boss", "boss@example.com");
  await seedUser("dee", "dee@example.com");
  process.env.STUDIO_ADMIN_EMAILS = "boss@example.com";
});

describe("the shop orders board", () => {
  it("drops a stalled order once it is marked handled, as a full refund does", async () => {
    await seedOrderRow(
      { id: "gone", status: "paid", paymentStatus: "paid", totalCents: 3500, providerOrderId: null },
      { userId: "dee", items: ITEMS },
    );
    await setRow("gone", { updatedMinutesAgo: 10 });
    expect((await listShopOrders("boss")).stuck.map((row) => row.id)).toEqual(["gone"]);
    await dbStore(await getSql()).recordRefund("gone", { amountRefundedCents: 3500, chargeAmountCents: 3500, refundedInFull: true });
    const board = await listShopOrders("boss");
    expect(board.stuck).toEqual([]);
    expect(board.recent.find((row) => row.id === "gone")?.stuck).toBeNull();
  });

  it("puts every stuck paid order up top, with the buyer and the printer's note", async () => {
    const order = (
      id: string,
      status: "failed" | "needs_review" | "paid" | "submitted",
      paid = true,
    ) =>
      seedOrderRow(
        {
          id,
          status,
          paymentStatus: paid ? "paid" : "unpaid",
          totalCents: 3500,
          providerOrderId: null,
        },
        { userId: "dee", items: ITEMS },
      );
    await order("jam", "failed");
    await setRow("jam", { reason: "Printful 400: file too small", email: "dee@example.com" });
    await order("held", "needs_review");
    await order("stalled", "paid");
    await setRow("stalled", { updatedMinutesAgo: 10 });
    await order("printing", "paid"); // claimed a moment ago: still in flight, not stuck
    await order("fine", "submitted");
    await order("unpaid", "failed", false);

    // Placed on different days, so the order of the rail is fixed: oldest first.
    const sql = await getSql();
    for (const [id, day] of [
      ["held", 1],
      ["jam", 2],
      ["stalled", 3],
      ["printing", 4],
      ["fine", 5],
    ] as const) {
      await sql`update orders set created_at = ${`2026-12-0${day}T12:00:00Z`}::timestamptz where id = ${id}`;
    }

    const board = await listShopOrders("boss");

    expect(board.stuck.map((row) => [row.id, row.stuck])).toEqual([
      ["held", "needs_review"],
      ["jam", "failed"],
      ["stalled", "stalled"],
    ]);
    const jam = board.stuck.find((row) => row.id === "jam");
    expect(jam).toMatchObject({
      buyerName: "Dee",
      buyerEmail: "dee@example.com",
      failureReason: "Printful 400: file too small",
      items: [{ title: "Do Better Look Fly Tee", quantity: 1, variantLabel: "Black / M" }],
    });
    // Recent is paid orders only. The unpaid draft never shows.
    // Newest first.
    expect(board.recent.map((row) => row.id)).toEqual([
      "fine",
      "printing",
      "stalled",
      "jam",
      "held",
    ]);
  });

  it("is closed to anyone who does not run the shop", async () => {
    await expect(listShopOrders("dee")).rejects.toThrow(/run the shop/);
  });

  it("takes a handled order off the stuck pile and leaves its status alone", async () => {
    await seedOrderRow(
      {
        id: "held",
        status: "needs_review",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: null,
      },
      { userId: "dee", items: ITEMS },
    );
    await expect(markShopOrderHandled("dee", "held")).rejects.toThrow(/run the shop/);
    expect(await markShopOrderHandled("boss", "held")).toEqual({ orderId: "held", handled: true });
    await expect(markShopOrderHandled("boss", "held")).rejects.toThrow(/not waiting/);

    const board = await listShopOrders("boss");
    expect(board.stuck).toEqual([]);
    expect(board.recent[0]).toMatchObject({ id: "held", status: "needs_review", stuck: null });
  });

  it("will not mark a healthy order handled", async () => {
    await seedOrderRow(
      {
        id: "fine",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p",
      },
      { userId: "dee", items: ITEMS },
    );
    await expect(markShopOrderHandled("boss", "fine")).rejects.toThrow(/not waiting/);
  });

  it("refuses to retry an order whose print claim is still fresh", async () => {
    await seedOrderRow(
      {
        id: "printing",
        status: "paid",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p",
      },
      { userId: "dee", items: ITEMS },
    );
    await expect(retryFulfillment("boss", "printing")).rejects.toThrow(
      /not waiting on a print retry/,
    );
  });

  it("hangs an order Printful failed after taking it, says so, and does not resend it", async () => {
    await seedOrderRow(
      {
        id: "sent",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p",
      },
      { userId: "dee", items: ITEMS },
    );
    const sql = await getSql();
    await sql`update orders set provider_status = 'pending' where id = 'sent'`;

    await dbStore(sql).applyProviderUpdate("sent", { status: "failed", providerStatus: "failed" });
    // A second notice about the same failure changes nothing.
    await dbStore(sql).applyProviderUpdate("sent", { status: "failed", providerStatus: "failed" });

    const rows = await sql<{ failure_reason: string; shop_alerted_at: unknown }>`
      select failure_reason, shop_alerted_at from orders where id = 'sent'
    `;
    expect(rows[0]?.failure_reason).toBe("Printful reported it failed after it was sent (failed).");
    // Without mail nothing is delivered, so the order stays due for an alert.
    expect(rows[0]?.shop_alerted_at).toBeNull();
    const board = await listShopOrders("boss");
    expect(board.stuck).toMatchObject([{ id: "sent", stuck: "printer" }]);
    await expect(retryFulfillment("boss", "sent")).rejects.toThrow(
      /Printful already has this order/,
    );
    expect(await markShopOrderHandled("boss", "sent")).toEqual({ orderId: "sent", handled: true });
  });

  it("never prints an order the shop marked handled, whoever asks", async () => {
    await seedOrderRow(
      {
        id: "refunded",
        status: "failed",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p",
      },
      { userId: "dee", items: ITEMS },
    );
    await markShopOrderHandled("boss", "refunded");
    await expect(retryFulfillment("boss", "refunded")).rejects.toThrow(/marked handled/);
    // A late payment notice goes through the same claim, and is turned away there too.
    const sql = await getSql();
    expect(await dbStore(sql).claimForPrint("refunded")).toBe(false);
  });

  it("keeps Printful's own reason when it fails an order it took", async () => {
    await seedOrderRow(
      {
        id: "sent",
        status: "submitted",
        paymentStatus: "paid",
        totalCents: 3500,
        providerOrderId: "p",
      },
      { userId: "dee", items: ITEMS },
    );
    const sql = await getSql();
    await dbStore(sql).applyProviderUpdate("sent", {
      status: "failed",
      providerStatus: "failed",
      failureReason: "Address could not be verified",
    });
    const board = await listShopOrders("boss");
    expect(board.stuck[0]?.failureReason).toBe(
      "Printful reported it failed after it was sent: Address could not be verified",
    );
  });
});
