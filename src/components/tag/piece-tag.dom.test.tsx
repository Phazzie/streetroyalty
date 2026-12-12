import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PLATFORM } from "@/lib/brand/platform";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { tagUrl } from "@/lib/qr";
import { PieceTag } from "@/components/rack/piece-tag";

// The router's Link needs a whole router around it. Here it only has to say where it points.
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    search,
    children,
    className,
  }: {
    to: string;
    params: { slug: string };
    search: Record<string, string>;
    children: ReactNode;
    className?: string;
  }) => (
    <a
      href={`${to.replace("$slug", params.slug)}${search.m ? `?m=${search.m}` : ""}`}
      className={className}
    >
      {children}
    </a>
  ),
}));

describe("PieceTag", () => {
  it("draws the code for this piece and links to its tag, with the maker", async () => {
    render(<PieceTag slug="crown-heavy-tee" title="Crown Heavy Tee" makerHandle="@Ada" />);

    expect(screen.getByRole("heading", { name: "Scan the fit" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Get the tag" }).getAttribute("href")).toBe(
      "/tag/crown-heavy-tee?m=ada",
    );

    const code = await waitFor(() =>
      screen.getByRole("img", { name: "Code that opens Crown Heavy Tee on the rack" }),
    );
    // The maker's mark sits in the middle of the code, from the route that serves it.
    expect(code.querySelectorAll('[data-mark="brand"]')).toHaveLength(1);
    expect(code.querySelector("image")?.getAttribute("href")).toBe("/api/marks/ada");
    expect(screen.getByText(/its own hang tag/)).toBeTruthy();
    expect(tagUrl(window.location.origin, "crown-heavy-tee")).toMatch(
      /\/rack\/crown-heavy-tee\?via=tag$/,
    );
  });

  it("shows a house mark on its own ground, and the site's mark with no maker", async () => {
    const { unmount } = render(<PieceTag slug="eye-tee" title="Eye Tee" makerHandle={CHEY_KIT.handle} />);
    const code = await waitFor(() => screen.getByRole("img", { name: "Code that opens Eye Tee on the rack" }));
    expect(code.querySelector("image")?.getAttribute("href")).toBe("/chey/chy-eye.svg");
    expect(code.querySelector('[data-mark="brand"]')?.getAttribute("fill")).toBe("#4a0d1a");
    unmount();

    render(<PieceTag slug="paid-hat" title="Paid" />);
    const plain = await waitFor(() => screen.getByRole("img", { name: "Code that opens Paid on the rack" }));
    expect(plain.querySelector("image")?.getAttribute("href")).toBe(PLATFORM.mark);
    expect(plain.innerHTML).not.toContain("crown");
  });

  it("leaves the maker off the link when there is none, or it is not a handle", () => {
    const { unmount } = render(<PieceTag slug="paid-hat" title="Paid" />);
    expect(screen.getByRole("link", { name: "Get the tag" }).getAttribute("href")).toBe(
      "/tag/paid-hat",
    );
    unmount();

    render(<PieceTag slug="paid-hat" title="Paid" makerHandle="not a handle" />);
    expect(screen.getByRole("link", { name: "Get the tag" }).getAttribute("href")).toBe(
      "/tag/paid-hat",
    );
  });
});
