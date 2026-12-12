import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/**
 * The privacy page names every company that gets something from a visitor, and says
 * plainly that Claude is shown pictures.
 */

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    Link: ({ children, to }: { children?: unknown; to: string }) =>
      createElement("a", { href: to }, children as never),
  };
});
vi.mock("@/components/site/shell", () => ({
  SiteShell: ({ children }: { children: unknown }) => children,
}));

const { Route } = await import("@/routes/privacy.tsx");
const PrivacyPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

function whoElse() {
  const heading = screen.getByRole("heading", { name: "Who else sees it" });
  return heading.closest("section") as HTMLElement;
}

describe("the privacy page", () => {
  it("names every company that gets something, one item each", () => {
    render(<PrivacyPage />);
    const items = within(whoElse()).getAllByRole("listitem");
    const said = (name: RegExp) => items.filter((item) => name.test(item.textContent ?? ""));
    for (const name of [
      /Anthropic/,
      /xAI/,
      /Recraft/,
      /Printful/,
      /Stripe/,
      /Google Workspace or Resend/,
      /Vercel/,
      /Neon/,
      /auth\.grok\.me/,
      /grok\.com/,
    ]) {
      expect(said(name).length, String(name)).toBeGreaterThan(0);
    }
    expect(within(whoElse()).getByText(/don't sell your information/)).toBeTruthy();
  });

  it("says Claude sees pictures, in Anthropic's own item", () => {
    render(<PrivacyPage />);
    const anthropic = within(whoElse())
      .getAllByRole("listitem")
      .find((item) => /Anthropic/.test(item.textContent ?? ""));
    expect(anthropic?.textContent).toMatch(/pictures/);
    expect(anthropic?.textContent).toMatch(/Look it over/);
    expect(anthropic?.textContent).toMatch(/Clean it up/);
  });

  it("mentions the badge, public cosigns and scans, and the new date", () => {
    render(<PrivacyPage />);
    const cookies = screen.getByRole("heading", { name: "Cookies" }).closest("section");
    expect(cookies?.textContent).toMatch(/"Created with Grok" badge from grok\.com/);
    const publicPart = screen.getByRole("heading", { name: "What's public" }).closest("section");
    expect(publicPart?.textContent).toMatch(/cosigns/);
    expect(publicPart?.textContent).toMatch(/scanned/);
    expect(screen.getByText(/Last changed 2026-12-12/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/legal advice/i);
  });
});
