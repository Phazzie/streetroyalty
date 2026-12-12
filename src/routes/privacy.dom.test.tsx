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

function item(name: RegExp) {
  return within(whoElse())
    .getAllByRole("listitem")
    .find((li) => name.test(li.textContent ?? ""))?.textContent;
}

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
      /^Grok, if you open/,
      /grok\.com/,
    ]) {
      expect(said(name).length, String(name)).toBeGreaterThan(0);
    }
    expect(within(whoElse()).getByText(/don't sell your information/)).toBeTruthy();
  });

  it("says Claude sees pictures, in Anthropic's own item", () => {
    render(<PrivacyPage />);
    const anthropic = item(/^Anthropic/);
    expect(anthropic).toMatch(
      /Claude sees pictures when you ask it to look your piece over or clean a picture up/,
    );
    expect(anthropic).toMatch(/"Look it over" sends pictures of the finished piece/);
    expect(anthropic).toMatch(/"Clean it up" sends a small preview of the picture you uploaded/);
  });

  it("lists everything Printful gets for shipping, phone and email included", () => {
    render(<PrivacyPage />);
    const printful = item(/^Printful/);
    for (const field of [
      "name",
      "street address",
      "city",
      "state",
      "ZIP",
      "country",
      "phone",
      "email",
    ]) {
      expect(printful, field).toMatch(new RegExp(`\\b${field}\\b`));
    }
  });

  it("says exactly which text jobs fall back to xAI, and which never do", () => {
    render(<PrivacyPage />);
    const xai = item(/^xAI/);
    expect(xai).toMatch(
      /If Claude can't answer the design chat, the start screen, line ideas, print tips or Find on the rack, xAI gets the same words instead\./,
    );
    expect(xai).toMatch(
      /"Describe your store", "Look it over" and "Clean it up" only ever go to Claude/,
    );
  });

  it("says what Grok passes when it signs a visitor in, and what it's for", () => {
    render(<PrivacyPage />);
    const grok = item(/^Grok, if you open/);
    expect(grok).toMatch(/name and email/);
    expect(grok).toMatch(/make or find your account/);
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
