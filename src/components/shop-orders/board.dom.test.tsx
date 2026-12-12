import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShopOrder, ShopOrderBoard } from "@/lib/studio/models";

/** The shop's rail with a held and a canceled ticket. The server calls and the session are stood in for. */

const api = vi.hoisted(() => ({ shopOrders: vi.fn(), retryPrint: vi.fn(), markOrderHandled: vi.fn() }));

vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: { id: "boss" }, isPending: false }),
}));
vi.mock("@/lib/studio/api", () => api);

const { ShopOrdersBoard } = await import("./board");

const ticket = (id: string, patch: Partial<ShopOrder>): ShopOrder => ({
  id,
  status: "submitted",
  totalCents: 3780,
  currency: "USD",
  sandbox: true,
  buyerName: "Dee",
  buyerEmail: "dee@example.com",
  failureReason: null,
  providerStatus: "onhold",
  printfulOrderId: "pf-123",
  holdReason: null,
  holdLink: null,
  disputed: false,
  trackingUrl: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  items: [{ title: "Stitched Cap", quantity: 1, variantLabel: "Black" }],
  stuck: null,
  ...patch,
});

const SHEET = "https://www.printful.com/dashboard/approval-sheets/77";

const BOARD: ShopOrderBoard = {
  stuck: [
    ticket("aaaaaaaa-0000-4000-8000-000000000001", {
      stuck: "held",
      holdReason: "The stitch file needs your OK.",
      holdLink: SHEET,
    }),
    ticket("bbbbbbbb-0000-4000-8000-000000000002", {
      status: "canceled",
      providerStatus: "canceled",
      printfulOrderId: "pf-456",
      failureReason: "Printful canceled it: Out of stock",
      stuck: "canceled",
    }),
  ],
  recent: [],
  mailOn: false,
};

beforeEach(() => {
  api.shopOrders.mockReset();
});

describe("the shop orders rail", () => {
  it("shows a held ticket with Printful's words, its number and the sheet, and no resend", async () => {
    api.shopOrders.mockResolvedValue(BOARD);
    render(<ShopOrdersBoard />);
    const held = await screen.findByRole("article", { name: /Order AAAAAAAA, held at printful/ });
    expect(within(held).getByText("Held at Printful")).toBeTruthy();
    expect(within(held).getByText(/put it on hold/)).toBeTruthy();
    expect(within(held).getByText("Printful said")).toBeTruthy();
    expect(within(held).getByText("The stitch file needs your OK.")).toBeTruthy();
    expect(within(held).getByText("pf-123")).toBeTruthy();
    expect(within(held).getByRole("link", { name: "Open approval sheet" }).getAttribute("href")).toBe(SHEET);
    expect(within(held).getByRole("button", { name: "Mark handled" })).toBeTruthy();
    expect(within(held).queryByRole("button", { name: "Send to print again" })).toBeNull();
  });

  it("shows a canceled ticket that asks for a refund, and no resend", async () => {
    api.shopOrders.mockResolvedValue(BOARD);
    render(<ShopOrdersBoard />);
    const canceled = await screen.findByRole("article", { name: /Order BBBBBBBB, canceled at printful/ });
    expect(within(canceled).getByText(/Refund it in Stripe/)).toBeTruthy();
    expect(within(canceled).getByText("pf-456")).toBeTruthy();
    expect(within(canceled).getByText("Printful said")).toBeTruthy();
    expect(within(canceled).getByText("Printful canceled it: Out of stock")).toBeTruthy();
    expect(within(canceled).getByRole("button", { name: "I refunded it" })).toBeTruthy();
    expect(within(canceled).queryByRole("button", { name: "Send to print again" })).toBeNull();
    expect(within(canceled).queryByRole("link", { name: "Open approval sheet" })).toBeNull();
  });

  it("never asks for a refund on a canceled order the buyer disputed", async () => {
    api.shopOrders.mockResolvedValue({
      ...BOARD,
      stuck: [ticket("dddddddd-0000-4000-8000-000000000004", { status: "canceled", stuck: "canceled", disputed: true })],
    });
    render(<ShopOrdersBoard />);
    const canceled = await screen.findByRole("article", { name: /canceled at printful/ });
    expect(within(canceled).getByText(/answer the dispute in Stripe/)).toBeTruthy();
    expect(within(canceled).queryByText(/Refund it in Stripe/)).toBeNull();
    expect(within(canceled).queryByRole("button", { name: "I refunded it" })).toBeNull();
    expect(within(canceled).getByRole("button", { name: "Mark handled" })).toBeTruthy();
  });

  it("says when email alerts are off, and not when they are on", async () => {
    api.shopOrders.mockResolvedValue(BOARD);
    const { unmount } = render(<ShopOrdersBoard />);
    expect(
      await screen.findByText(
        "Email alerts are off: no mail sender is set, so this page is the only place stuck orders show up.",
      ),
    ).toBeTruthy();
    unmount();
    api.shopOrders.mockResolvedValue({ ...BOARD, mailOn: true });
    render(<ShopOrdersBoard />);
    await screen.findByRole("heading", { name: "Shop orders" });
    expect(screen.queryByText(/Email alerts are off/)).toBeNull();
  });

  it("never follows a sheet link that is not plain web", async () => {
    api.shopOrders.mockResolvedValue({
      ...BOARD,
      stuck: [ticket("cccccccc-0000-4000-8000-000000000003", { stuck: "held", holdLink: "javascript:alert(1)" })],
    });
    render(<ShopOrdersBoard />);
    await screen.findByRole("article", { name: /held at printful/ });
    expect(screen.queryByRole("link", { name: "Open approval sheet" })).toBeNull();
  });
});
