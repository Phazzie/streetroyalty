import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ClaudeMeter } from "./claude-meter";

const day = { spentUsd: 3.4, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" };

describe("the Claude meter", () => {
  it("shows nothing until there is a day to show", () => {
    const { container } = render(<ClaudeMeter day={null} />);
    expect(container.textContent).toBe("");
  });

  it("shows the figure, the meter values, and a fill that matches the fraction", async () => {
    const { container } = render(<ClaudeMeter day={day} />);
    expect(await screen.findByText("Claude today: $3.40 of $15")).toBeTruthy();
    const meter = screen.getByRole("meter", { name: "Claude today: $3.40 of $15" });
    expect(meter.getAttribute("aria-valuemin")).toBe("0");
    expect(meter.getAttribute("aria-valuemax")).toBe("15");
    expect(meter.getAttribute("aria-valuenow")).toBe("3.4");
    expect(meter.getAttribute("aria-valuetext")).toBe("$3.40 of $15 used today");
    const fill = container.querySelector("[data-fill]") as HTMLElement;
    expect(fill.style.width).toBe(`${Math.round((3.4 / 15) * 1000) / 10}%`);
  });

  it("drops the visible label in the compact form", async () => {
    render(<ClaudeMeter day={day} compact />);
    expect(await screen.findByText("$3.40 of $15")).toBeTruthy();
    expect(screen.queryByText("Claude today")).toBeNull();
  });

  it("says when a used-up day comes back, and that Grok answers until then", async () => {
    render(<ClaudeMeter day={{ ...day, spentUsd: 15 }} />);
    expect((await screen.findByText(/Used up\. Back at/)).textContent).toContain("Grok answers until then.");
  });

  it("leaves Grok out when Grok cannot answer", async () => {
    render(<ClaudeMeter day={{ ...day, spentUsd: 15, grokReady: false }} />);
    expect((await screen.findByText(/Used up\. Back at/)).textContent).not.toContain("Grok");
  });

  it("leaves Grok out when Grok does not take over", async () => {
    render(<ClaudeMeter day={{ ...day, spentUsd: 15 }} grokTakesOver={false} />);
    expect((await screen.findByText(/Used up\. Back at/)).textContent).not.toContain("Grok");
  });
});
