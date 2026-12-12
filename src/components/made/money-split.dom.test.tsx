import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const config = vi.fn();

vi.mock("@/lib/studio/api", () => ({ getStudioConfig: () => config() }));

const { MoneySplit } = await import("../rack/money-split.tsx");
const { SeamBar } = await import("./seam-bar.tsx");

afterEach(() => {
  cleanup();
  config.mockReset();
});

describe("where the money goes", () => {
  it("splits the price by the studio markup and says it is an estimate", async () => {
    config.mockResolvedValue({ markup: 2.2, currency: "USD", podMode: "sandbox" });
    render(<MoneySplit retailCents={4800} productType="Hoodie" />);

    await waitFor(() => expect(screen.getByText("Where the money goes")).toBeTruthy());
    expect(screen.getByText("Estimate")).toBeTruthy();
    const bar = screen.getByRole("img");
    expect(bar.getAttribute("aria-label")).toBe(
      "Making it $21.82, The card fee $1.69, The label $24.49",
    );
    expect(screen.getByText(/goes to the label/)).toBeTruthy();
    expect(screen.getByText(/The blank hoodie and the print/)).toBeTruthy();
    // The "Do the math" page is gone, so nothing links to it.
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("uses the printer's price for a designer's piece, and says the share is owed, not paid", async () => {
    config.mockResolvedValue({ markup: 2.2, currency: "USD", podMode: "sandbox" });
    render(
      <MoneySplit
        retailCents={4500}
        productType="Tee"
        makingCents={1560}
        storeKind="designer"
        houseBps={1000}
      />,
    );
    await waitFor(() => expect(screen.getByText("Where the money goes")).toBeTruthy());
    expect(screen.queryByText("Estimate")).toBeNull();
    // 4500 - 1560 making - (131 + 30) card fee - 450 site cut = 2329 for the designer.
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Making it $15.60, The card fee $1.61, The site $4.50, The designer $23.29",
    );
    expect(screen.getByText(/owed, not paid/)).toBeTruthy();
  });

  it("counts and names the card fee it is handed by the page", async () => {
    config.mockResolvedValue({ markup: 2.2, currency: "USD", podMode: "sandbox" });
    render(
      <MoneySplit
        retailCents={4000}
        productType="Tee"
        makingCents={1800}
        cardFee={{ cardFeeBps: 350, cardFeeFixedCents: 40 }}
      />,
    );
    await waitFor(() => expect(screen.getByText("Where the money goes")).toBeTruthy());
    // 3.5% of $40 is 140 cents, plus 40: $1.80.
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Making it $18, The card fee $1.80, The label $20.20",
    );
    expect(screen.getByText(/3\.5 percent plus 40 cents/)).toBeTruthy();
  });

  it("shows nothing when the markup can not be read", async () => {
    config.mockRejectedValue(new Error("offline"));
    const view = render(<MoneySplit retailCents={4800} productType="Hoodie" />);
    await waitFor(() => expect(config).toHaveBeenCalled());
    expect(view.container.textContent).toBe("");
  });

  it("shows nothing for a piece with no price", async () => {
    config.mockResolvedValue({ markup: 2.2, currency: "USD", podMode: "sandbox" });
    const view = render(<MoneySplit retailCents={0} productType="Hoodie" />);
    await waitFor(() => expect(config).toHaveBeenCalled());
    expect(view.container.textContent).toBe("");
  });
});

describe("the seam bar", () => {
  it("leaves empty parts out of the bar but keeps them in the list", () => {
    const view = render(
      <SeamBar
        parts={[
          { key: "a", label: "Making it", cents: 1000, tone: "ink" },
          { key: "b", label: "The house", cents: 0, tone: "cross" },
          { key: "c", label: "You keep", cents: 3000, tone: "soft" },
        ]}
      />,
    );
    expect(view.container.querySelectorAll(".seam-seg")).toHaveLength(2);
    expect(view.container.querySelectorAll("li")).toHaveLength(3);
    expect(screen.getByText("$0")).toBeTruthy();
  });
});
