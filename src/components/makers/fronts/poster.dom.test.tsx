import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { RackPiece } from "@/lib/social/types";
import { PosterCard, PosterHeading, PosterHero, PosterTape } from "./poster.tsx";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
    className,
  }: {
    params: { slug: string };
    children: ReactNode;
    className?: string;
  }) => (
    <a href={`/rack/${params.slug}`} className={className}>
      {children}
    </a>
  ),
}));

const piece = {
  id: "p1",
  slug: "chey-society-hoodie",
  title: "Chey Society Hoodie",
  productName: "Heavy hoodie",
  colorName: "Black",
  mockupUrl: "/mock.png",
  retailCents: 6500,
  currency: "usd",
} as RackPiece;

describe("the poster parts", () => {
  it("makes the store name the page's one h1, in two faces", () => {
    render(<PosterHero kicker="Made to order" name={["Big Mike", "Customs"]} />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Big Mike Customs");
    expect(h1.querySelector(".pf-shout")?.textContent).toBe("Big Mike");
    expect(h1.querySelector(".pf-hush")?.textContent).toBe("Customs");
  });

  it("leaves out the hushed half of a one-word name", () => {
    render(<PosterHero kicker="Made to order" name={["Ada", ""]} />);
    expect(screen.getByRole("heading", { level: 1 }).querySelector(".pf-hush")).toBeNull();
  });

  it("keeps the tape away from screen readers", () => {
    const { container } = render(<PosterTape words={["Ada", "Made to order"]} />);
    const tape = container.firstElementChild;
    expect(tape?.getAttribute("aria-hidden")).toBe("true");
    expect(tape?.textContent).toContain("Made to order");
  });

  it("sets the tape's words in the on-accent colour, never the ink", () => {
    const { container } = render(<PosterTape words={["Ada"]} />);
    const word = container.querySelector(".pf-marquee > span");
    expect(word?.className).toContain("text-[var(--pf-on-accent)]");
    expect(word?.className).not.toContain("--pf-ink");
    expect(container.querySelector(".pf-tape-dot")).not.toBeNull();
  });

  it("puts a piece on a card with its real price, linked to its page", () => {
    render(<PosterCard piece={piece} title="Hoodie" />);
    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/rack/chey-society-hoodie");
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Hoodie");
    expect(link.textContent).toContain("Heavy hoodie · Black");
    expect(link.textContent).toContain("$65");
    expect(screen.getByRole("img").getAttribute("alt")).toBe("Chey Society Hoodie, Black");
  });

  it("titles a section in two faces with its note", () => {
    render(<PosterHeading first="Her" last="pieces" note="Printed when you order." />);
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Her pieces");
    expect(screen.getByText("Printed when you order.")).toBeTruthy();
  });
});
