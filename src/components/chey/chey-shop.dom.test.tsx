import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import type { RackPiece } from "@/lib/social/types";
import { CheyShop } from "./chey-page.tsx";

/** Its own file, so no hero rendered by another test has put her kit's style in the head. */

const hoodie = {
  id: "p1",
  slug: "chey-society-mark-hoodie",
  title: "Chey Society Mark Hoodie",
  productName: "Premium Pullover Hoodie",
  colorName: "Black",
  mockupUrl: "/mock.png",
  retailCents: 7600,
  currency: "usd",
} as RackPiece;

vi.mock("@/lib/social/api", () => ({
  makerPage: () => Promise.resolve({ pieces: [hoodie] }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="/rack" className={className}>
      {children}
    </a>
  ),
}));

const kitRule = () => document.head.querySelector('style[data-href="chey-kit"]')?.textContent ?? "";

describe("Chey's shop on its own", () => {
  it("shows each piece's price in her accent text colour, and works without the hero", async () => {
    // A style an earlier test left in the head would hide a section that forgot its own.
    document.head
      .querySelectorAll('style[data-href="chey-kit"]')
      .forEach((style) => style.remove());
    render(<CheyShop />);
    expect(await screen.findByRole("heading", { level: 3, name: "Mark Hoodie" })).toBeTruthy();
    const price = screen.getByText("$76");
    expect(price.className).toContain("text-[var(--pf-accent-text)]");
    expect(kitRule()).toContain(`--pf-accent-text:${CHEY_KIT.palette.accent}`);
  });
});
