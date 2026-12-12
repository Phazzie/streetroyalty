import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/** A link to nowhere lands on a page in the site's look that points back to the rack. */

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
  };
});
vi.mock("@/components/site/shell", async () => {
  const { createElement } = await import("react");
  return {
    SiteShell: ({ children }: { children: unknown }) =>
      createElement("div", { "data-testid": "site-shell" }, children as never),
  };
});

const { NotFoundPage } = await import("./not-found.tsx");

describe("the missing-page view", () => {
  it("says nothing is here, inside the site's shell, with two ways back", () => {
    render(<NotFoundPage />);
    const shell = screen.getByTestId("site-shell");
    // The kicker is read, not decoration: 14px, above the eyebrow's 11.5px.
    expect(screen.getByText("404").className).toContain("text-sm");
    expect(shell.textContent).toContain("Nothing here.");
    expect(screen.getByRole("heading", { level: 1, name: "Nothing here." })).toBeTruthy();
    expect(
      screen.getByText("That link doesn't go anywhere. The rack is a good place to start."),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the rack" }).getAttribute("href")).toBe(
      "/rack",
    );
    expect(screen.getByRole("link", { name: "Home" }).getAttribute("href")).toBe("/");
  });

  it("uses the site's colour roles, never a raw colour", () => {
    const { container } = render(<NotFoundPage />);
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});
