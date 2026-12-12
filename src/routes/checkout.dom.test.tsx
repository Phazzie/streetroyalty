import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Checkout shows the bag, the delivery days and one running total, drops a quote the moment
 * the address it was for changes, and names the pay button for what it does.
 */

const mocks = vi.hoisted(() => ({
  cartList: vi.fn(),
  shippingQuote: vi.fn(),
  beginCheckout: vi.fn(),
  paySandbox: vi.fn(),
  getStudioConfig: vi.fn(),
  search: {} as { canceled?: string },
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
    useNavigate: () => vi.fn(),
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

const { Route } = await import("@/routes/checkout.tsx");
const CheckoutPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const LINE = {
  id: "c1",
  designId: "d1",
  title: "Night Bus",
  slug: "night-bus",
  mockupUrl: "/m.png",
  variantId: "v-l",
  variantLabel: "Black / L",
  quantity: 2,
  unitCents: 4400,
  forSale: true,
};

const QUOTE = {
  rates: [
    { id: "STANDARD", name: "Standard", rateCents: 845, currency: "USD", minDays: 5, maxDays: 8 },
    { id: "EXPRESS", name: "Express", rateCents: 1745, currency: "USD", minDays: null, maxDays: null },
  ],
  subtotalCents: 8800,
  currency: "USD",
};

const ADDRESS = {
  "Full name": "Ada Royal",
  Email: "ada@example.com",
  Street: "1 Crown St",
  City: "Brooklyn",
  State: "NY",
  "Postal code": "11201",
  Country: "US",
};

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function quoted() {
  render(<CheckoutPage />);
  await screen.findByText("Night Bus");
  for (const [label, value] of Object.entries(ADDRESS)) fill(label, value);
  fireEvent.click(screen.getByRole("button", { name: "Shipping rates" }));
  await screen.findByText("Standard · $8.45");
}

function totals(): string {
  return (screen.getByLabelText("What you pay").textContent ?? "").replace(/\s+/g, " ");
}

beforeEach(() => {
  mocks.search = {};
  mocks.cartList.mockReset().mockResolvedValue([LINE]);
  mocks.shippingQuote.mockReset().mockResolvedValue(QUOTE);
  mocks.beginCheckout.mockReset();
  mocks.paySandbox.mockReset();
  mocks.getStudioConfig.mockReset().mockResolvedValue({ paymentsMode: "sandbox", podMode: "sandbox" });
});

describe("checkout", () => {
  it("shows the bag with each line's size, quantity and price", async () => {
    render(<CheckoutPage />);
    const line = (await screen.findByText("Night Bus")).closest("li") as HTMLElement;
    expect(within(line).getByText("2 × Black / L")).toBeTruthy();
    expect(within(line).getByText("$88")).toBeTruthy();
  });

  it("shows delivery days on each rate and one total that follows the chosen rate", async () => {
    await quoted();
    expect(screen.getByText("Arrives 5-8 days after it's printed")).toBeTruthy();
    expect(totals()).toMatch(/Pieces\s*\$88\s*Shipping\s*\$8\.45\s*Total.*\$96\.45/);
    fireEvent.click(screen.getByRole("radio", { name: /Express/ }));
    expect(totals()).toMatch(/Shipping\s*\$17\.45\s*Total.*\$105\.45/);
    expect(screen.getByText("Sales tax, where it applies, is added on the payment page.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "How long it takes" }).getAttribute("href")).toBe("/shipping");
  });

  it("drops the rates when the address changes, and keeps them when the email does", async () => {
    await quoted();
    fill("Email", "ada@elsewhere.com");
    expect(screen.getByText("Standard · $8.45")).toBeTruthy();
    expect(screen.queryByText("Address changed. Get shipping rates again.")).toBeNull();

    fill("Postal code", "11202");
    expect(screen.queryByText("Standard · $8.45")).toBeNull();
    expect(screen.queryByLabelText("What you pay")).toBeNull();
    expect(screen.getByText("Address changed. Get shipping rates again.")).toBeTruthy();
  });

  it("keeps the rates when a blur on Country or State changes nothing", async () => {
    await quoted();
    fireEvent.blur(screen.getByLabelText("State"));
    fireEvent.blur(screen.getByLabelText("Country"));
    fireEvent.click(screen.getByRole("radio", { name: /Express/ }));
    expect(screen.getByText("Express · $17.45")).toBeTruthy();
    expect(screen.queryByText("Address changed. Get shipping rates again.")).toBeNull();
  });

  it("keeps the rates when a blur only upper-cases a state typed in lower case", async () => {
    render(<CheckoutPage />);
    await screen.findByText("Night Bus");
    for (const [label, value] of Object.entries(ADDRESS)) fill(label, value);
    fill("State", "ny");
    fireEvent.click(screen.getByRole("button", { name: "Shipping rates" }));
    await screen.findByText("Standard · $8.45");
    fireEvent.blur(screen.getByLabelText("State"));
    expect((screen.getByLabelText("State") as HTMLInputElement).value).toBe("NY");
    expect(screen.getByText("Standard · $8.45")).toBeTruthy();
    expect(screen.queryByText("Address changed. Get shipping rates again.")).toBeNull();
  });

  it("drops a quote that comes back for an address changed while it loaded", async () => {
    let answer: (value: typeof QUOTE) => void = () => undefined;
    mocks.shippingQuote.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<CheckoutPage />);
    await screen.findByText("Night Bus");
    for (const [label, value] of Object.entries(ADDRESS)) fill(label, value);
    fireEvent.click(screen.getByRole("button", { name: "Shipping rates" }));
    fill("Postal code", "11202");
    answer(QUOTE);
    expect(await screen.findByText("Address changed. Get shipping rates again.")).toBeTruthy();
    expect(screen.queryByText("Standard · $8.45")).toBeNull();
    expect(screen.queryByLabelText("What you pay")).toBeNull();
  });

  it("names the pay button for a test order in sandbox, and for the payment page otherwise", async () => {
    await quoted();
    expect(screen.getByRole("button", { name: "Place test order" })).toBeTruthy();
  });

  it("says Go to payment when payments are real", async () => {
    mocks.getStudioConfig.mockResolvedValue({ paymentsMode: "test", podMode: "sandbox" });
    await quoted();
    await waitFor(() => expect(screen.getByRole("button", { name: "Go to payment" })).toBeTruthy());
  });

  it("says what is waiting in the test payment box", async () => {
    mocks.beginCheckout.mockResolvedValue({ mode: "sandbox", orderId: "1a2b3c4d-0000", totalCents: 9645 });
    await quoted();
    fireEvent.click(screen.getByRole("button", { name: "Place test order" }));
    expect(
      await screen.findByText(
        "Order 1A2B3C4D for $96.45 is waiting. Confirm to send it to the printer. No card is charged.",
      ),
    ).toBeTruthy();
  });

  it("catches a bad ZIP before asking for a quote", async () => {
    render(<CheckoutPage />);
    await screen.findByText("Night Bus");
    for (const [label, value] of Object.entries(ADDRESS)) fill(label, value);
    fill("Postal code", "1120");
    fireEvent.click(screen.getByRole("button", { name: "Shipping rates" }));
    // Said under the button just pressed, not at the top of a long page on a phone.
    expect((await screen.findByText("A US ZIP is 5 digits, like 11201.")).closest("form")).toBeTruthy();
    expect(mocks.shippingQuote).not.toHaveBeenCalled();
  });

  it("gives each field the phone keyboard and autofill it needs", async () => {
    render(<CheckoutPage />);
    await screen.findByText("Night Bus");
    expect(screen.getByLabelText("Email").getAttribute("type")).toBe("email");
    expect(screen.getByLabelText("Phone").getAttribute("type")).toBe("tel");
    expect(screen.getByLabelText("Street").getAttribute("autocomplete")).toBe("address-line1");
    expect(screen.getByLabelText("Postal code").getAttribute("inputmode")).toBe("numeric");
    // Two letters, so autofill offers codes, not "United States" or "New York".
    expect(screen.getByLabelText("Country").getAttribute("maxlength")).toBe("2");
    expect(screen.getByLabelText("State").getAttribute("maxlength")).toBe("2");
    fill("Country", "gb");
    fireEvent.blur(screen.getByLabelText("Country"));
    expect((screen.getByLabelText("Country") as HTMLInputElement).value).toBe("GB");
    expect(screen.getByLabelText("Postal code").getAttribute("inputmode")).toBeNull();
  });

  it("says the bag is empty and shows no form", async () => {
    mocks.cartList.mockResolvedValue([]);
    render(<CheckoutPage />);
    expect(await screen.findByText("Your bag is empty.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Shipping rates" })).toBeNull();
  });

  it("asks someone signed out to sign in", async () => {
    mocks.cartList.mockRejectedValue(new Error("Unauthorized"));
    render(<CheckoutPage />);
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Shipping rates" })).toBeNull();
  });

  it("says nothing was charged after a canceled payment", async () => {
    mocks.search = { canceled: "1" };
    render(<CheckoutPage />);
    expect(await screen.findByText("Payment canceled. Nothing was charged, and your bag is still here.")).toBeTruthy();
  });
});
