import type { Sql } from "../db.ts";
import { shopEmail } from "../help/contact.ts";
import { origin } from "../studio/shared.server.ts";
import { placedEmail, shippedEmail, shopAlertEmail, type OrderMail } from "./order-emails.ts";
import { sendEmail, type SendResult } from "./send.server.ts";
import { sentToPrinter } from "../studio/shop-orders.ts";

export type OrderMailKind = "placed" | "shipped";

type Row = {
  id: string;
  recipient_json: string;
  items_json: string;
  total_cents: number;
  currency: string;
  sandbox: boolean | string;
  tracking_url: string | null;
  tracking_number: string | null;
};

/** An order row as mail. Null when it cannot be read, or has no usable address and one is needed. */
function readMail(row: Row, needAddress = true): (OrderMail & { to: string }) | null {
  let recipient: { name?: unknown; email?: unknown } = {};
  let items: unknown = [];
  try {
    recipient = JSON.parse(row.recipient_json) as typeof recipient;
    items = JSON.parse(row.items_json);
  } catch {
    return null;
  }
  const to = String(recipient.email ?? "").trim();
  const usable = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to);
  if (!usable && needAddress) return null;
  let site = "";
  try {
    site = origin();
  } catch {
    site = "";
  }
  return {
    to: usable ? to : "",
    orderId: row.id,
    name: String(recipient.name ?? ""),
    items: (Array.isArray(items) ? items : []).map((item: Record<string, unknown>) => ({
      title: String(item?.title ?? "Piece"),
      size: String(item?.variantLabel ?? ""),
      quantity: Number(item?.quantity ?? 1),
    })),
    totalCents: Number(row.total_cents),
    currency: String(row.currency || "USD"),
    sandbox: row.sandbox === true || row.sandbox === "t" || row.sandbox === "true",
    trackingUrl: row.tracking_url,
    trackingNumber: row.tracking_number,
    origin: site,
  };
}

/**
 * Sends an order's "it's in" or "it shipped" email, once. The order is marked
 * first, in one statement, so two webhooks arriving together send one email; a send
 * that fails takes the mark back so a later webhook tries again.
 * Nothing here throws: a missing email never stops an order.
 */
export async function sendOrderMail(
  sql: Sql,
  orderId: string,
  kind: OrderMailKind,
  send: typeof sendEmail = sendEmail,
): Promise<SendResult | { sent: false; reason: string }> {
  try {
    const rows =
      kind === "placed"
        ? await sql<Row>`
            update orders set emailed_placed_at = now()
            where id = ${orderId} and emailed_placed_at is null
              and status in ('submitted', 'shipped', 'delivered')
            returning id, recipient_json, items_json, (total_cents + tax_cents) as total_cents, currency, sandbox, tracking_url, tracking_number
          `
        : await sql<Row>`
            update orders set emailed_shipped_at = now()
            where id = ${orderId} and emailed_shipped_at is null
              and status in ('shipped', 'delivered')
            returning id, recipient_json, items_json, (total_cents + tax_cents) as total_cents, currency, sandbox, tracking_url, tracking_number
          `;
    const row = rows[0];
    if (!row) return { sent: false, reason: "not_due" };
    const mail = readMail(row);
    if (!mail) return { sent: false, reason: "no_address" };
    const rendered = kind === "placed" ? placedEmail(mail) : shippedEmail(mail);
    const result = await send({ to: mail.to, ...rendered, replyTo: shopEmail() });
    if (!result.sent && result.reason !== "not_configured") {
      console.warn(`[email] ${kind} email for ${orderId} did not send: ${result.reason}`);
      // Take the mark back, so the next word from Printful about this order tries again.
      if (kind === "placed") {
        await sql`update orders set emailed_placed_at = null where id = ${orderId}`;
      } else {
        await sql`update orders set emailed_shipped_at = null where id = ${orderId}`;
      }
    }
    return result;
  } catch (error) {
    console.warn(`[email] ${kind} email for ${orderId} failed:`, error);
    return { sent: false, reason: "error" };
  }
}

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function addresses(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => ADDRESS.test(item));
}

/**
 * Who hears about a stuck order: SHOP_ALERT_EMAIL when set, else the people in
 * STUDIO_ADMIN_EMAILS (they sign in with those, so the inboxes are real), else the shop inbox.
 */
export function shopAlertRecipients(env: NodeJS.ProcessEnv = process.env): string[] {
  const chosen = addresses(env.SHOP_ALERT_EMAIL);
  if (chosen.length > 0) return chosen;
  const admins = addresses(env.STUDIO_ADMIN_EMAILS);
  return admins.length > 0 ? admins : [shopEmail(env)];
}

type AlertRow = Row & {
  status: string;
  failure_reason: string | null;
  provider_status: string | null;
};

/**
 * Emails the shop once when a paid order fails to print or is held for a refund.
 * Marked first, in one statement, so two webhooks arriving together send one alert;
 * the mark is taken back if nobody received it, so a later event tries again.
 * Never throws: an alert that cannot go out still leaves the order on the shop orders page.
 */
export async function sendShopAlert(
  sql: Sql,
  orderId: string,
  send: typeof sendEmail = sendEmail,
  env: NodeJS.ProcessEnv = process.env,
): Promise<SendResult | { sent: false; reason: string }> {
  try {
    const rows = await sql<AlertRow>`
      update orders set shop_alerted_at = now()
      where id = ${orderId} and shop_alerted_at is null and payment_status = 'paid'
        and status in ('failed', 'needs_review')
      returning id, status, failure_reason, provider_status, recipient_json, items_json, (total_cents + tax_cents) as total_cents, currency, sandbox,
        tracking_url, tracking_number
    `;
    const row = rows[0];
    if (!row) return { sent: false, reason: "not_due" };
    // The buyer may have left no usable address. The shop still needs to hear.
    const mail = readMail(row, false);
    if (!mail) return { sent: false, reason: "unreadable" };
    const rendered = shopAlertEmail({
      ...mail,
      buyerEmail: mail.to,
      status:
        row.status === "needs_review"
          ? "needs_review"
          : sentToPrinter(row.provider_status)
            ? "printer"
            : "failed",
      reason: row.failure_reason ?? "",
    });
    let last: SendResult = { sent: false, reason: "no_recipient" };
    let delivered = false;
    for (const to of shopAlertRecipients(env)) {
      last = await send({ to, ...rendered });
      delivered ||= last.sent;
      if (!last.sent && last.reason !== "not_configured") {
        console.warn(`[email] shop alert for ${orderId} did not send: ${last.reason}`);
      }
    }
    // Nobody got it, so the next change to this order tries again. The board shows it meanwhile.
    if (!delivered) await sql`update orders set shop_alerted_at = null where id = ${orderId}`;
    return last;
  } catch (error) {
    console.warn(`[email] shop alert for ${orderId} failed:`, error);
    return { sent: false, reason: "error" };
  }
}
