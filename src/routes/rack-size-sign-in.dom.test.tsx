import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A shopper who picks a size and taps Add to cart signed out comes back from sign-in with
 * that size picked, and the piece lands in the bag once. A link with ?add=1 alone, or a
 * refresh after, only picks the size.
 */

const mocks = vi.hoisted(() => ({
  rackPiece: vi.fn(),
  makerPage: vi.fn(),
  cartAdd: vi.fn(),
  navigate: vi.fn(),
  search: {} as { size?: string; add?: "1"; via?: string },
  slug: "night-bus",
  user: null as { id: string } | null,
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useParams: () => ({ slug: mocks.slug }),
      useLoaderData: () => ({ cardFee: null, head: null }),
      useSearch: () => mocks.search,
    }),
    notFound: () => ({ isNotFound: true }),
    useLocation: () => ({ search: mocks.search }),
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
    useNavigate: () => mocks.navigate,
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
  useCurrentUserState: () => ({ user: mocks.user, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ rackPiece: mocks.rackPiece, makerPage: mocks.makerPage }));
vi.mock("@/lib/studio/api", () => ({ cartAdd: mocks.cartAdd }));

const { Route } = await import("@/routes/rack.$slug.tsx");
const ProductPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;
const validateSearch = (Route as unknown as { options: { validateSearch: (s: Record<string, unknown>) => unknown } })
  .options.validateSearch;

const PIECE = {
  id: "design-1",
  slug: "night-bus",
  title: "Night Bus",
  productType: "Tee",
  productName: "Heavy tee",
  templateId: "tee-heavy",
  placement: "front",
  colorName: "Black",
  mockupUrl: null,
  blurb: "",
  tags: [],
  palette: [],
  crowns: 0,
  crownedByMe: false,
  retailCents: 4400,
  variantId: "v-m",
  sizes: [
    { variantId: "v-m", label: "M", retailCents: 4400, makingCents: 1500 },
    { variantId: "v-l", label: "L", retailCents: 4400, makingCents: 1500 },
  ],
  maker: { handle: "", name: "Ada" },
  store: { kind: "house", houseBps: 0 },
};

function pressed(label: string): boolean {
  return screen.getByRole("button", { name: label, exact: true } as never).getAttribute("aria-pressed") === "true";
}

beforeEach(() => {
  mocks.rackPiece.mockReset().mockResolvedValue(PIECE);
  mocks.makerPage.mockReset();
  mocks.cartAdd.mockReset().mockResolvedValue({ ok: true });
  mocks.navigate.mockReset();
  mocks.search = {};
  mocks.user = null;
  mocks.slug = "night-bus";
});

describe("the size through sign-in", () => {
  it("keeps only short strings in the search", () => {
    expect(validateSearch({ size: "v-l", add: "1", via: "tag" })).toEqual({ size: "v-l", add: "1", via: "tag" });
    // The router hands ?add=1 and a numeric variant id over as numbers.
    expect(validateSearch({ size: 4012, add: 1 })).toEqual({ size: "4012", add: "1" });
    expect(validateSearch({ size: { a: 1 }, add: "yes", via: "x".repeat(41) })).toEqual({});
  });

  it("starts on the size named in the link", async () => {
    mocks.search = { size: "v-l" };
    render(<ProductPage />);
    await screen.findByRole("heading", { name: "Night Bus" });
    expect(pressed("L")).toBe(true);
    expect(pressed("M")).toBe(false);
  });

  it("drops the link's size when another piece opens without a remount", async () => {
    mocks.search = { size: "v-l" };
    const view = render(<ProductPage />);
    await screen.findByRole("heading", { name: "Night Bus" });
    expect(pressed("L")).toBe(true);
    mocks.slug = "day-bus";
    mocks.search = {};
    mocks.rackPiece.mockResolvedValue({ ...PIECE, slug: "day-bus", title: "Day Bus" });
    view.rerender(<ProductPage />);
    await screen.findByRole("heading", { name: "Day Bus" });
    expect(pressed("M")).toBe(true);
    expect(pressed("L")).toBe(false);
  });

  it("ignores a size the piece doesn't have", async () => {
    mocks.search = { size: "v-xxl" };
    render(<ProductPage />);
    await screen.findByRole("heading", { name: "Night Bus" });
    expect(pressed("M")).toBe(true);
  });

  it("sends a signed-out tap to sign in with the size, then adds it once on the way back", async () => {
    mocks.cartAdd.mockRejectedValueOnce(new Error("Unauthorized"));
    const first = render(<ProductPage />);
    await screen.findByRole("heading", { name: "Night Bus" });
    fireEvent.click(screen.getByRole("button", { name: "L" }));
    fireEvent.click(screen.getByRole("button", { name: "Add to cart" }));
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/login",
        search: { next: "/rack/night-bus?size=v-l&add=1" },
      }),
    );
    first.unmount();

    // Back from sign-in.
    mocks.cartAdd.mockReset().mockResolvedValue({ ok: true });
    mocks.navigate.mockReset();
    mocks.user = { id: "ada" };
    mocks.search = { size: "v-l", add: "1" };
    const back = render(<ProductPage />);
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith({ to: "/cart" }));
    expect(mocks.cartAdd).toHaveBeenCalledTimes(1);
    expect(mocks.cartAdd).toHaveBeenCalledWith({ data: { designId: "design-1", variantId: "v-l" } });
    const dropAdd = mocks.navigate.mock.calls.find(([call]) => call.replace === true)?.[0] as {
      search: (s: Record<string, unknown>) => Record<string, unknown>;
    };
    expect(dropAdd.search({ size: "v-l", add: "1" })).toEqual({ size: "v-l", add: undefined });
    back.unmount();

    // A refresh with the same link adds nothing more.
    render(<ProductPage />);
    await screen.findByRole("heading", { name: "Night Bus" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.cartAdd).toHaveBeenCalledTimes(1);
    expect(pressed("L")).toBe(true);
  });

  it("only picks the size when a link carries add=1 but nobody tapped", async () => {
    mocks.user = { id: "ada" };
    mocks.search = { size: "v-l", add: "1" };
    render(<ProductPage />);
    await screen.findByRole("heading", { name: "Night Bus" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mocks.cartAdd).not.toHaveBeenCalled();
    expect(pressed("L")).toBe(true);
  });
});

describe("a piece whose other sizes didn't load", () => {
  it("says so under the sizes, and Try again fetches the piece again", async () => {
    mocks.rackPiece
      .mockReset()
      .mockResolvedValueOnce({ ...PIECE, sizes: [PIECE.sizes[0]], sizesMissing: true })
      .mockResolvedValueOnce(PIECE);
    render(<ProductPage />);
    expect(await screen.findByText("Other sizes didn't load. Try again in a minute.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "L", exact: true } as never)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(mocks.rackPiece).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: "L", exact: true } as never)).toBeTruthy();
    expect(screen.queryByText(/Other sizes didn't load/)).toBeNull();
  });

  it("says nothing when every size loaded", async () => {
    render(<ProductPage />);
    expect(await screen.findByRole("button", { name: "L", exact: true } as never)).toBeTruthy();
    expect(screen.queryByText(/Other sizes didn't load/)).toBeNull();
  });
});
