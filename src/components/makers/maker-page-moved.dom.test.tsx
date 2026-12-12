import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A maker's page asked for by a handle its maker left: it opens their page under the handle
 * they use now, in place of the old address, so Back does not bounce through it.
 */

const mocks = vi.hoisted(() => ({
  params: { handle: "ada" },
  makerPage: vi.fn(),
  makerHead: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useParams: () => mocks.params,
    }),
    Link: ({ children, to }: { children?: unknown; to: string }) =>
      createElement("a", { href: to }, children as never),
    useNavigate: () => mocks.navigate,
    notFound: () => ({ isNotFound: true }),
    redirect: (options: unknown) => ({ redirect: options }),
  };
});
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: unknown }) => children,
  Note: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/makers/shop-window", () => ({
  ShopWindow: () => null,
  ShutWindow: ({ handle }: { handle: string }) => `No maker goes by @${handle}`,
}));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ makerPage: mocks.makerPage }));
vi.mock("@/lib/site/heads", async (original) => ({
  ...(await original<typeof import("@/lib/site/heads")>()),
  makerHead: mocks.makerHead,
}));

const { Route } = await import("@/routes/m.$handle.tsx");
type Options = {
  component: () => React.ReactNode;
  notFoundComponent: () => React.ReactNode;
  loader: (context: {
    params: { handle: string };
    location?: { search: Record<string, unknown> };
  }) => Promise<unknown>;
};
const {
  component: MakerPage,
  notFoundComponent: MakerNotFound,
  loader,
} = (Route as unknown as { options: Options }).options;

beforeEach(() => {
  mocks.params = { handle: "ada" };
  mocks.makerPage.mockReset();
  mocks.navigate.mockReset();
  mocks.makerHead.mockReset();
});

describe("a maker's page under an old handle", () => {
  it("replaces the address with the maker's handle today", async () => {
    mocks.makerPage.mockResolvedValue({ moved: "ada_k" });
    render(<MakerPage />);
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/m/$handle",
        params: { handle: "ada_k" },
        replace: true,
      }),
    );
    expect(mocks.makerPage).toHaveBeenCalledWith({ data: { handle: "ada" } });
    expect(mocks.navigate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/No maker goes by/)).toBeNull();
  });

  it("still says nobody goes by a handle that was never held", async () => {
    mocks.makerPage.mockRejectedValue(new Error("No maker goes by that handle."));
    render(<MakerPage />);
    expect(await screen.findByText("No maker goes by @ada")).toBeTruthy();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe("the server's answer for a maker link", () => {
  it("moves a held old handle for good to the maker's handle today", async () => {
    mocks.makerHead.mockResolvedValue({ moved: "ada_k" });
    await expect(
      loader({ params: { handle: "ada" }, location: { search: { x: "1" } } }),
    ).rejects.toEqual({
      redirect: {
        to: "/m/$handle",
        params: { handle: "ada_k" },
        search: { x: "1" },
        statusCode: 301,
        headers: { "cache-control": "public, max-age=300" },
      },
    });
  });

  it("is a 404 for a handle nobody has, in today's words", async () => {
    mocks.makerHead.mockResolvedValue(null);
    await expect(loader({ params: { handle: "nobody-here-zz" }, location: { search: {} } })).rejects.toEqual({
      isNotFound: true,
    });
    mocks.params = { handle: "nobody-here-zz" };
    render(<MakerNotFound />);
    expect(screen.getByText("No maker goes by @nobody-here-zz")).toBeTruthy();
  });

  it("carries the maker for the head, and still opens the page when the read fails", async () => {
    const head = { name: "Ada", handle: "ada", bio: "" };
    mocks.makerHead.mockResolvedValue(head);
    await expect(loader({ params: { handle: "ada" }, location: { search: {} } })).resolves.toEqual({ head });
    mocks.makerHead.mockRejectedValue(new Error("database down"));
    await expect(loader({ params: { handle: "ada" }, location: { search: {} } })).resolves.toEqual({ head: null });
  });
});
