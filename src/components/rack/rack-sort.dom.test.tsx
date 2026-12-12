import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The rack page's sort chips: the words say cosign, and old links that ask for
 * `?sort=crowned` still land on the same sort.
 */

const mocks = vi.hoisted(() => ({
  search: {} as { sort?: string },
  rackList: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => mocks.search,
    }),
    Link: ({ children, to }: { children?: unknown; to: string }) =>
      createElement("a", { href: to }, children as never),
    useNavigate: () => mocks.navigate,
  };
});
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/ai/use-paid-ai", () => ({
  useAiPrompt: () => ({ blocked: false, showSignIn: false, refused: () => false }),
}));
vi.mock("@/lib/ai/api", () => ({ vibeTerms: vi.fn() }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ rackList: mocks.rackList, toggleCrown: vi.fn() }));

const { Route } = await import("@/routes/rack.index.tsx");
const RackPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;
const validate = (Route as unknown as { options: { validateSearch: (s: object) => object } })
  .options.validateSearch;

beforeEach(() => {
  mocks.search = {};
  mocks.rackList.mockReset().mockResolvedValue({ pieces: [], more: false, next: null });
});

describe("the rack's sort", () => {
  it("reads Most cosigned, and an old ?sort=crowned link still picks it", async () => {
    expect(validate({ sort: "crowned" })).toEqual({ sort: "crowned" });
    mocks.search = { sort: "crowned" };
    render(<RackPage />);

    const chip = screen.getByRole("button", { name: "Most cosigned" });
    expect(chip.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("Most cosigns first.")).toBeTruthy();
    expect(screen.getByText(/Cosign the ones you rate\./)).toBeTruthy();
    await waitFor(() => expect(mocks.rackList).toHaveBeenCalledWith({ data: { sort: "crowned" } }));
    expect(document.body.textContent?.toLowerCase()).not.toContain("crown");
  });
});
