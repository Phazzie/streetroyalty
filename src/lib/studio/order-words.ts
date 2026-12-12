/** The words a buyer reads about an order and its shipping. Pure, so page and server share them. */

/** An order's status in plain words. The buyer note under it says more when something is wrong. */
export function statusWords(order: { status: string; paymentStatus: string; onHold?: boolean }): string {
  if (order.onHold) return "On hold";
  switch (order.status) {
    case "draft":
    case "awaiting_payment":
      return "Waiting for payment";
    case "paid":
      return "Paid. Going to the printer";
    case "submitted":
      return "At the printer";
    case "shipped":
      return "Shipped";
    case "delivered":
      return "Delivered";
    case "canceled":
      return order.paymentStatus === "unpaid" ? "Canceled. Nothing was charged" : "Canceled";
    case "failed":
    case "needs_review":
      return "On hold";
    default:
      return order.status.replaceAll("_", " ");
  }
}

/** How long a rate takes once the piece is printed. Printing time itself is on /shipping. */
export function deliveryLine(rate: { minDays: number | null; maxDays: number | null }): string | null {
  const low = rate.minDays ?? rate.maxDays;
  const high = rate.maxDays ?? rate.minDays;
  if (low == null || high == null) return null;
  return low === high
    ? `Arrives about ${low} days after it's printed`
    : `Arrives ${low}-${high} days after it's printed`;
}

/** "Dec 12, 2026" from Postgres's timestamp text ("2026-12-12 15:04:05.1+00") or an ISO string. */
export function orderDate(createdAt: string): string {
  const iso = createdAt.trim().replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

/** A shipping method id in words: STANDARD is Standard, PRINTFUL_FAST is Fast. */
export function shippingWord(method: string): string {
  const words = method.replace(/^PRINTFUL_/i, "").replaceAll("_", " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Who and where an order ships to, from its stored address, Apt included. Never the phone or the email. */
export function shipToFrom(recipientJson: unknown): { name: string; line: string } | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(String(recipientJson)) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const text = (key: string) => (typeof raw[key] === "string" ? String(raw[key]).trim() : "");
  if (!text("address1")) return null;
  const place = [text("stateCode"), text("zip")].filter(Boolean).join(" ");
  const line = [text("address1"), text("address2"), text("city"), place, text("countryCode")]
    .filter(Boolean)
    .join(", ");
  return { name: text("name"), line };
}
