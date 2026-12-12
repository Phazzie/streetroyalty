import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A maker's page asked for by a handle its maker left: it opens their page under the handle
 * they use now, in place of the old address, so Back does not bounce through it.
 */

const mocks = vi.hoisted(() => ({
  params: { handle: "ada" },
  makerPage: vi.fn(),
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

const { Route } = await import("@/routes/m.$handle.tsx");
const MakerPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

beforeEach(() => {
  mocks.params = { handle: "ada" };
  mocks.makerPage.mockReset();
  mocks.navigate.mockReset();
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
