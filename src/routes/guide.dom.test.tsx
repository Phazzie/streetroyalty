import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

/** The brand guide's tab title, its search line, and the page for a guide not open yet. */

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  const { createElement } = await import("react");
  return {
    ...actual,
    Link: ({
      children,
      to,
      params,
      className,
    }: {
      children?: unknown;
      to: string;
      params?: Record<string, string>;
      className?: string;
    }) =>
      createElement(
        "a",
        { href: to.replace("$handle", params?.handle ?? ""), className },
        children as never,
      ),
  };
});
vi.mock("@/components/site/shell", async () => {
  const { createElement } = await import("react");
  return {
    SiteShell: ({ children }: { children: unknown }) =>
      createElement("div", { "data-testid": "site-shell" }, children as never),
  };
});

type Meta = { title?: string; name?: string; content?: string; property?: string };
const { Route } = await import("./guide.$handle.tsx");
const headOf = (loaderData: unknown) =>
  (Route.options.head as (context: { loaderData: unknown }) => { meta: Meta[] })({ loaderData })
    .meta;

describe("the brand guide's head", () => {
  it("names the brand in the tab and the search line, and sets no share tags", () => {
    const meta = headOf({ guide: { name: "Chey Society" }, failed: false });
    expect(meta.find((m) => m.title)?.title).toBe("Chey Society brand guide · Chey Society");
    expect(meta.find((m) => m.name === "description")?.content).toMatch(
      /^The mark, colours, type and pieces of .+\.$/,
    );
    const share = meta.filter((m) => /^(og:|twitter:)/.test(String(m.property ?? m.name ?? "")));
    expect(share).toEqual([]);
  });

  it("cuts a long name at 80 characters", () => {
    const meta = headOf({ guide: { name: "x".repeat(120) }, failed: false });
    expect(meta.find((m) => m.title)?.title).toBe(`${"x".repeat(80)} brand guide · Chey Society`);
  });

  it("still names the page when the read failed", () => {
    expect(headOf({ guide: null, failed: true })).toEqual([
      { title: "Brand guide · Chey Society" },
    ]);
  });
});

describe("a guide not open yet", () => {
  it("says so, names the handle and gives two ways on", () => {
    vi.spyOn(Route, "useParams").mockReturnValue({ handle: "@bo" } as never);
    const NotOpen = Route.options.notFoundComponent as () => React.ReactElement;
    render(<NotOpen />);
    expect(screen.getByTestId("site-shell")).toBeTruthy();
    expect(screen.getByText("Brand guide")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Not open yet." })).toBeTruthy();
    expect(screen.getByText("A brand guide opens once @bo has a piece on the rack.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Their page" }).getAttribute("href")).toBe("/m/bo");
    expect(screen.getByRole("link", { name: "Back to the rack" }).getAttribute("href")).toBe(
      "/rack",
    );
  });
});
