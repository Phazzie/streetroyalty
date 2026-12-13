import { render, screen } from "@testing-library/react";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

const read = vi.hoisted(() => ({ answer: null as unknown, fails: false, asked: [] as unknown[] }));
vi.mock("@/lib/brand/guide-api", () => ({
  brandGuide: async (ask: unknown) => {
    read.asked.push(ask);
    if (read.fails) throw new Error("database down");
    return read.answer;
  },
}));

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

describe("the guide's loader", () => {
  const load = (handle = "ada") =>
    (
      Route.options.loader as (context: {
        params: { handle: string };
        location: { search: Record<string, unknown> };
      }) => Promise<unknown>
    )({ params: { handle }, location: { search: {} } });

  async function thrownBy(handle = "ada"): Promise<unknown> {
    try {
      await load(handle);
    } catch (error) {
      return error;
    }
    throw new Error("expected the loader to throw");
  }

  beforeEach(() => {
    read.answer = null;
    read.fails = false;
    read.asked = [];
  });

  it("asks for the handle in the address", async () => {
    read.answer = { name: "Ada" };
    expect(await load("ada")).toEqual({ guide: { name: "Ada" }, failed: false });
    expect(read.asked).toEqual([{ data: { handle: "ada" } }]);
  });

  it("is a 404 for a brand with nothing on the rack yet", async () => {
    read.answer = { closed: true, handle: "bo" };
    expect(isNotFound(await thrownBy("bo"))).toBe(true);
  });

  it("is a 404 for a handle nobody has", async () => {
    read.answer = null;
    expect(isNotFound(await thrownBy("nobody-here-zz"))).toBe(true);
  });

  it("moves a held old handle for good, kept five minutes", async () => {
    read.answer = { moved: "ada_k" };
    const thrown = await thrownBy("ada");
    expect(isRedirect(thrown)).toBe(true);
    const moved = thrown as Response & {
      options: { to?: string; params?: unknown; statusCode?: number; headers?: unknown };
    };
    expect(moved.status).toBe(301);
    expect(moved.options).toMatchObject({
      to: "/guide/$handle",
      params: { handle: "ada_k" },
      statusCode: 301,
      headers: { "cache-control": "public, max-age=300" },
    });
  });

  it("still opens the page, saying so, when the read itself fails", async () => {
    read.fails = true;
    expect(await load("ada")).toEqual({ guide: null, failed: true });
  });
});
