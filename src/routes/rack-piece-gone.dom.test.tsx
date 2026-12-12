import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A rack link, or a printed tag, for a piece that left the rack lands on a calm panel,
 * not the server's sentence in a note. Any other failure offers Try again.
 */

const mocks = vi.hoisted(() => ({ rackPiece: vi.fn(), makerPage: vi.fn() }));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useParams: () => ({ slug: "night-bus" }),
      useLoaderData: () => null,
      useSearch: () => ({}),
    }),
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
    useNavigate: () => vi.fn(),
  };
});
vi.mock("@/components/studio/shell", async () => {
  const { createElement } = await import("react");
  return {
    StudioShell: ({ children }: { children: unknown }) => children,
    Note: ({ children }: { children: unknown }) => createElement("p", { role: "status" }, children as never),
  };
});
for (const [path, name] of [
  ["@/components/rack/clash-badge", "ClashBadge"],
  ["@/components/rack/crown-button", "CrownButton"],
  ["@/components/rack/family-tree", "FamilyTree"],
  ["@/components/rack/follow-button", "FollowButton"],
  ["@/components/rack/maker-line", "MakerLine"],
  ["@/components/rack/money-split", "MoneySplit"],
  ["@/components/rack/piece-options", "PieceOptions"],
  ["@/components/rack/piece-tag", "PieceTag"],
  ["@/components/rack/rack-card", "RackCard"],
  ["@/components/rack/remix-button", "RemixButton"],
  ["@/components/rack/report-link", "ReportLink"],
  ["@/components/rack/scan-strip", "ScanStrip"],
  ["@/components/rack/try-on", "TryOn"],
  ["@/components/ai/sign-in-call", "SignInCall"],
] as const) {
  vi.doMock(path, () => ({ [name]: () => null }));
}
vi.mock("@/lib/made/money-api", () => ({ getCardFee: vi.fn() }));
vi.mock("@/components/ai/use-paid-ai", () => ({
  useAiPrompt: () => ({ blocked: false, showSignIn: false, refused: () => false }),
}));
vi.mock("@/lib/ai/api", () => ({ printNote: vi.fn() }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/social/api", () => mocks);
vi.mock("@/lib/studio/api", () => ({ cartAdd: vi.fn() }));

const { Route } = await import("@/routes/rack.$slug.tsx");
const ProductPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

beforeEach(() => {
  mocks.rackPiece.mockReset();
  mocks.makerPage.mockReset();
});

afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("a rack link for a piece that is gone", () => {
  it("shows Off the rack, not the server's sentence", async () => {
    mocks.rackPiece.mockRejectedValue(new Error("That piece is not on the rack."));
    window.history.replaceState(null, "", "/rack/night-bus");
    render(<ProductPage />);
    expect(await screen.findByRole("heading", { name: "Off the rack" })).toBeTruthy();
    expect(screen.getByText(/This piece isn't on the rack any more/)).toBeTruthy();
    expect(screen.queryByText("That piece is not on the rack.")).toBeNull();
    expect(screen.queryByText(/If you're wearing one/)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to the rack" })).toBeTruthy();
  });

  it("tells someone who scanned a tag that their piece is still theirs", async () => {
    mocks.rackPiece.mockRejectedValue(new Error("That piece is not on the rack."));
    window.history.replaceState(null, "", "/rack/night-bus?via=tag");
    render(<ProductPage />);
    expect(
      await screen.findByText(
        "If you're wearing one, it's still yours. The tag just has nowhere to point now.",
      ),
    ).toBeTruthy();
  });

  it("offers Try again when the load failed for any other reason", async () => {
    mocks.rackPiece.mockRejectedValueOnce(new Error("Failed to fetch"));
    render(<ProductPage />);
    expect(await screen.findByText("Failed to fetch")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Off the rack" })).toBeNull();
    mocks.rackPiece.mockRejectedValueOnce(new Error("That piece is not on the rack."));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(mocks.rackPiece).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("heading", { name: "Off the rack" })).toBeTruthy();
  });
});
