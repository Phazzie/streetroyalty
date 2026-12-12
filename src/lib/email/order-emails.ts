import { PLATFORM } from "../brand/platform.ts";
import { formatMoney } from "../pod/money.ts";
import { COLOR, FONT } from "../tokens.ts";
import { CANCELED_WORDS, DISPUTED_CANCEL_WORDS, HELD_WORDS } from "../studio/shop-orders.ts";

/** What an order email needs to say. */
export type OrderMail = {
  orderId: string;
  name: string;
  items: { title: string; size: string; quantity: number }[];
  totalCents: number;
  currency: string;
  sandbox: boolean;
  trackingUrl?: string | null;
  trackingNumber?: string | null;
  /** Public https origin of the shop, for links. */
  origin: string;
};

export type Rendered = { subject: string; text: string; html: string };

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || "there";
}

function shortId(id: string): string {
  return id.replace(/-/g, "").slice(0, 8).toUpperCase();
}

/** Plain, dark, one column. Renders in every mail app, including the ones that strip styles. */
export function emailPage(lines: {
  heading: string;
  body: string[];
  button?: { label: string; href: string };
}) {
  const body = lines.body
    .map((line) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${line}</p>`)
    .join("");
  const button = lines.button
    ? `<p style="margin:22px 0"><a href="${escapeHtml(lines.button.href)}" style="display:inline-block;background:${COLOR.accentDeco};color:${COLOR.paper};font-weight:700;text-decoration:none;padding:12px 20px;text-transform:uppercase;letter-spacing:.08em;font-size:13px">${escapeHtml(lines.button.label)}</a></p>`
    : "";
  return `<!doctype html><html><body style="margin:0;background:${COLOR.night};color:${COLOR.paper};font-family:${FONT.email}">
<div style="max-width:560px;margin:0 auto;padding:32px 22px">
<p style="margin:0 0 26px;font-weight:900;font-style:italic;letter-spacing:.04em;text-transform:uppercase;color:${COLOR.accentDeco}">${escapeHtml(PLATFORM.name)}</p>
<h1 style="margin:0 0 18px;font-size:30px;line-height:1.05;font-style:italic;text-transform:uppercase">${escapeHtml(lines.heading)}</h1>
${body}${button}
<p style="margin:28px 0 0;font-size:13px;color:${COLOR.quiet}">Reply to this email if something's wrong. A person reads it.</p>
</div></body></html>`;
}

function itemLines(mail: OrderMail): string[] {
  return mail.items.map((item) => `${item.quantity} × ${item.title} (${item.size})`);
}

function tag(mail: OrderMail): string {
  return mail.sandbox ? "[Test] " : "";
}

export function placedEmail(mail: OrderMail): Rendered {
  const items = itemLines(mail);
  const total = formatMoney(mail.totalCents, mail.currency);
  const ordersUrl = mail.origin ? `${mail.origin}/orders` : "";
  const intro = mail.sandbox
    ? "This was a test order. Nothing was charged and nothing will be printed."
    : "We've got your order and it's going to print. Printing takes about 2 to 7 business days, then it ships.";
  return {
    subject: `${tag(mail)}Order ${shortId(mail.orderId)} is in`,
    text: [
      `Hey ${firstName(mail.name)},`,
      "",
      intro,
      "",
      ...items,
      `Total: ${total}`,
      "",
      ordersUrl
        ? `We'll email again when it ships. Your orders: ${ordersUrl}`
        : "We'll email again when it ships.",
      "",
      PLATFORM.name,
    ].join("\n"),
    html: emailPage({
      heading: "Your order is in.",
      body: [
        `Hey ${escapeHtml(firstName(mail.name))},`,
        escapeHtml(intro),
        items.map(escapeHtml).join("<br>"),
        `<strong>Total: ${escapeHtml(total)}</strong>`,
        "We'll email again when it ships.",
      ],
      button: ordersUrl ? { label: "See your order", href: ordersUrl } : undefined,
    }),
  };
}

export function shippedEmail(mail: OrderMail): Rendered {
  const items = itemLines(mail);
  const track = mail.trackingUrl || (mail.origin ? `${mail.origin}/orders` : "");
  const number = mail.trackingNumber ? `Tracking number: ${mail.trackingNumber}` : "";
  return {
    subject: `${tag(mail)}Order ${shortId(mail.orderId)} shipped`,
    text: [
      `Hey ${firstName(mail.name)},`,
      "",
      "Your piece is printed and on its way.",
      "",
      ...items,
      ...(number ? ["", number] : []),
      ...(track ? [`Track it: ${track}`] : []),
      "",
      PLATFORM.name,
    ].join("\n"),
    html: emailPage({
      heading: "It shipped.",
      body: [
        `Hey ${escapeHtml(firstName(mail.name))},`,
        "Your piece is printed and on its way.",
        items.map(escapeHtml).join("<br>"),
        ...(number ? [escapeHtml(number)] : []),
      ],
      button: track ? { label: "Track it", href: track } : undefined,
    }),
  };
}

/** What the shop needs to hear when a paid order is stuck. */
export type ShopAlert = OrderMail & {
  /**
   * "printer": Printful took the order, then reported it failed. It is fixed in Printful, not resent.
   * "held": Printful is holding it. "canceled": Printful canceled it after the buyer paid.
   */
  status: "failed" | "printer" | "needs_review" | "held" | "canceled";
  reason: string;
  buyerEmail: string;
  /** Printful's approval sheet for a hold, already checked to be https on printful.com. */
  link?: string | null;
  /** The buyer disputed the charge (open or lost): a cancel asks for the dispute, not a refund. */
  disputed?: boolean;
};

const ALERT_WORDS: Record<ShopAlert["status"], { subject: string; heading: string; what: string; said: string }> = {
  failed: {
    subject: "did not print",
    heading: "An order did not print.",
    what: "The buyer paid, but the printer did not take the order. Nothing was printed. You can send it to print again from the shop orders page.",
    said: "What went wrong",
  },
  printer: {
    subject: "did not print",
    heading: "An order did not print.",
    what: "The buyer paid and Printful took the order, then reported it failed. Open it in the Printful dashboard to see why and fix or cancel it there, then mark it handled.",
    said: "What went wrong",
  },
  needs_review: {
    subject: "is on hold",
    heading: "An order is on hold.",
    what: "The buyer paid, but the amount did not match the order, so it was held and not printed. Refund it in Stripe, then mark it handled.",
    said: "What went wrong",
  },
  held: {
    subject: "is held at Printful",
    heading: "Printful is holding an order.",
    what: HELD_WORDS,
    said: "Printful said",
  },
  canceled: {
    subject: "was canceled at Printful",
    heading: "Printful canceled a paid order.",
    what: CANCELED_WORDS,
    said: "Printful said",
  },
};

/**
 * Tells the people who run the shop that a paid order did not go to print.
 * Plain words first, the printer's own note last, so it reads on a phone lock screen.
 */
export function shopAlertEmail(alert: ShopAlert): Rendered {
  const items = itemLines(alert);
  const total = formatMoney(alert.totalCents, alert.currency);
  const boardUrl = alert.origin ? `${alert.origin}/shop-orders` : "";
  const base = ALERT_WORDS[alert.status];
  const words = alert.status === "canceled" && alert.disputed ? { ...base, what: DISPUTED_CANCEL_WORDS } : base;
  const buyer = [alert.name.trim(), alert.buyerEmail].filter(Boolean).join(", ") || "No name given";
  const said = `${words.said}: ${alert.reason || "No note."}`;
  const sheet = alert.link ? [`Open the approval sheet: ${alert.link}`] : [];
  const lines = [words.what, "", `Buyer: ${buyer}`, ...items, `Total: ${total}`, "", said, ...sheet];
  return {
    subject: `${tag(alert)}Order ${shortId(alert.orderId)} ${words.subject}`,
    text: [...lines, ...(boardUrl ? ["", `Shop orders: ${boardUrl}`] : [])].join("\n"),
    html: emailPage({
      heading: words.heading,
      body: [
        escapeHtml(words.what),
        `<strong>Buyer:</strong> ${escapeHtml(buyer)}`,
        items.map(escapeHtml).join("<br>"),
        `<strong>Total: ${escapeHtml(total)}</strong>`,
        `<span style="color:${COLOR.quiet}">${escapeHtml(said)}</span>`,
        ...(alert.link
          ? [`<a href="${escapeHtml(alert.link)}" style="color:${COLOR.paper};font-weight:700">Open the approval sheet</a>`]
          : []),
      ],
      button: boardUrl ? { label: "Open shop orders", href: boardUrl } : undefined,
    }),
  };
}
