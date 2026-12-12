import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrderSummary } from "@/lib/studio/models";

/**
 * Each order reads as an order number, a date, a plain status, what was bought at what price,
 * where it ships and, for a practice order, that nothing was charged or printed.
 */

const mocks = vi.hoisted(() => ({
  myOrders: vi.fn(),
  studioAccess: vi.fn(),
  shopOrders: vi.fn(),
  confirmStripeReturn: vi.fn(),
  linkWebhooks: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({ options, useSearch: () => ({}) }),
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
  };
});
vi.mock("@/components/studio/shell", async () => {
  const { createElement } = await import("react");
  return {
    StudioShell: ({ children }: { children: unknown }) => children,
    Note: ({ children }: { children: unknown }) => createElement("p", { role: "status" }, children as never),
  };
});
vi.mock("@/lib/studio/api", () => mocks);

const { Route } = await import("@/routes/orders.tsx");
const OrdersPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const order = (change: Partial<OrderSummary> = {}): OrderSummary => ({
  id: "1a2b3c4d-5e6f-0000-0000-000000000000",
  status: "submitted",
  paymentStatus: "paid",
  currency: "USD",
  subtotalCents: 8800,
  shippingCents: 845,
  taxCents: 0,
  totalCents: 9645,
  refundedCents: 0,
  shippingMethod: "STANDARD",
  onHold: false,
  refundedInFull: false,
  disputed: false,
  trackingNumber: null,
  trackingUrl: null,
  sandbox: false,
  createdAt: "2026-12-12 15:04:05.123+00",
  items: [{ title: "Night Bus", quantity: 2, variantLabel: "Black / L", unitCents: 4400 }],
  shipTo: { name: "Ada Royal", line: "1 Crown St, Brooklyn, NY 11201, US" },
  ...change,
});

async function card(): Promise<HTMLElement> {
  render(<OrdersPage />);
  return (await screen.findByText(/^Order [0-9A-F]{8}$/)).closest("li") as HTMLElement;
}

beforeEach(() => {
  mocks.studioAccess.mockReset().mockResolvedValue({ admin: false });
  mocks.myOrders.mockReset();
});

describe("an order card", () => {
  it("reads as an order: number, date, status, lines with prices, shipping, total, ship-to", async () => {
    mocks.myOrders.mockResolvedValue([order({ taxCents: 712 })]);
    const li = await card();
    const text = (li.textContent ?? "").replace(/\s+/g, " ");
    expect(within(li).getByText("Order 1A2B3C4D")).toBeTruthy();
    expect(within(li).getByText("Dec 12, 2026")).toBeTruthy();
    expect(within(li).getByRole("heading", { name: "At the printer" })).toBeTruthy();
    expect(text).toContain("2 × Night Bus (Black / L)");
    expect(text).toContain("$88");
    expect(text).toMatch(/Shipping Standard\s*\$8\.45/);
    expect(text).toMatch(/Total\s*\$103\.57/);
    expect(text).toContain("incl. $7.12 tax");
    expect(text).toContain("Ships to Ada Royal, 1 Crown St, Brooklyn, NY 11201, US");
    expect(text).not.toMatch(/\bprint\b/i);
    expect(text).not.toMatch(/sandbox|practice/i);
  });

  it("tags a practice order", async () => {
    mocks.myOrders.mockResolvedValue([order({ sandbox: true })]);
    const li = await card();
    expect(within(li).getByText("Practice order: not charged, not printed")).toBeTruthy();
    expect(li.textContent).not.toMatch(/Sandbox · payment/);
  });

  it("keeps the refund line under the total", async () => {
    mocks.myOrders.mockResolvedValue([order({ status: "shipped", refundedCents: 4400 })]);
    const li = await card();
    expect(within(li).getByText("Refunded $44")).toBeTruthy();
  });

  it("explains a held order and points to the shop", async () => {
    mocks.myOrders.mockResolvedValue([order({ onHold: true })]);
    const li = await card();
    expect(within(li).getByRole("heading", { name: "On hold" })).toBeTruthy();
    expect(within(li).getByText(/Printful paused this one/)).toBeTruthy();
    expect(within(li).getByRole("link", { name: "Write to the shop" }).getAttribute("href")).toBe("/contact");
  });

  it("promises no refund on a printer cancel the buyer disputed, and points to the shop", async () => {
    mocks.myOrders.mockResolvedValue([order({ status: "canceled", disputed: true })]);
    const li = await card();
    expect(li.textContent).toContain("The payment is being sorted out with your bank");
    expect(li.textContent).not.toMatch(/will refund/);
    expect(within(li).getByRole("link", { name: "Write to the shop" }).getAttribute("href")).toBe("/contact");
  });

  it("says an unpaid cancel charged nothing, and leaves a missing address out", async () => {
    mocks.myOrders.mockResolvedValue([order({ status: "canceled", paymentStatus: "unpaid", shipTo: null })]);
    const li = await card();
    expect(within(li).getByRole("heading", { name: "Canceled. Nothing was charged" })).toBeTruthy();
    expect(li.textContent).not.toContain("Ships to");
    expect(within(li).queryByRole("link", { name: "Write to the shop" })).toBeNull();
  });
});
