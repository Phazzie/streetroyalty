import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A bag line for a piece its maker took down stays in the bag, marked, with Remove. The
 * total leaves it out and checkout waits until it is gone.
 */

const mocks = vi.hoisted(() => ({
  cartList: vi.fn(),
  cartNudge: vi.fn(),
  cartSet: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
  };
});
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/studio/api", () => mocks);

const { Route } = await import("@/routes/cart.tsx");
const CartPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const line = (id: string, title: string, forSale: boolean) => ({
  id,
  designId: `d-${id}`,
  title,
  slug: `${id}-slug`,
  mockupUrl: null,
  variantId: "v",
  variantLabel: "Black / M",
  quantity: 1,
  unitCents: 4400,
  forSale,
});

function row(title: string): HTMLElement {
  return screen.getByText(title).closest("li") as HTMLElement;
}

beforeEach(() => {
  mocks.cartList.mockReset();
  mocks.cartNudge.mockReset();
  mocks.cartSet.mockReset().mockResolvedValue(undefined);
});

describe("the bag", () => {
  it("marks a piece that left the rack, counts only what is for sale, and holds checkout", async () => {
    mocks.cartList.mockResolvedValue([line("a", "Night Bus", true), line("b", "Gone Tee", false)]);
    render(<CartPage />);
    await screen.findByText("Gone Tee");

    const gone = row("Gone Tee");
    expect(within(gone).getByText("Off the rack. Its maker took it down.")).toBeTruthy();
    expect(within(gone).queryByRole("button", { name: /Fewer|More/ })).toBeNull();
    expect(within(gone).queryByText("$44")).toBeNull();
    expect(within(row("Night Bus")).getByRole("button", { name: "More Night Bus" })).toBeTruthy();

    expect(screen.getByText("$44 before shipping")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Checkout" })).toBeNull();
    expect(screen.getByText("Remove pieces that are off the rack to check out.")).toBeTruthy();
  });

  it("removes the line, and then checkout is back", async () => {
    mocks.cartList
      .mockResolvedValueOnce([line("a", "Night Bus", true), line("b", "Gone Tee", false)])
      .mockResolvedValue([line("a", "Night Bus", true)]);
    render(<CartPage />);
    await screen.findByText("Gone Tee");
    fireEvent.click(within(row("Gone Tee")).getByRole("button", { name: "Remove Gone Tee" }));
    await waitFor(() => expect(screen.queryByText("Gone Tee")).toBeNull());
    expect(mocks.cartSet).toHaveBeenCalledWith({ data: { cartId: "b", quantity: 0 } });
    expect(screen.getByRole("link", { name: "Checkout" })).toBeTruthy();
  });
});
