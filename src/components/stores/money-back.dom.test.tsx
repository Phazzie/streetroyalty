import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/stores/api", () => ({}));
vi.mock("@/lib/social/api", () => ({}));

const { MoneyBack } = await import("./store-editor.tsx");

afterEach(cleanup);

describe("money taken back or held on a designer's earnings", () => {
  it("says nothing when there is none", () => {
    const { container } = render(<MoneyBack earnings={{ takenBackCents: 0, disputedCents: 0 }} />);
    expect(container.textContent).toBe("");
  });

  it("shows only the line that is above zero", () => {
    render(<MoneyBack earnings={{ takenBackCents: 1250, disputedCents: 0 }} />);
    expect(screen.getByText("Taken back for refunds: $12.50")).toBeTruthy();
    expect(screen.queryByText(/disputes a charge/)).toBeNull();
    cleanup();
    render(<MoneyBack earnings={{ takenBackCents: 0, disputedCents: 950 }} />);
    expect(screen.getByText("Held while a buyer disputes a charge: $9.50")).toBeTruthy();
    expect(screen.queryByText(/Taken back/)).toBeNull();
  });

  it("shows both when both are above zero", () => {
    render(<MoneyBack earnings={{ takenBackCents: 100, disputedCents: 200 }} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
