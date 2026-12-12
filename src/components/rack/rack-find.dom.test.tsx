import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Find on the rack never ends on an empty grid: AI words that match nothing fall back to
 * the words typed, and words that match nothing show the whole rack with a line and Clear.
 */

const mocks = vi.hoisted(() => ({
  rackList: vi.fn(),
  vibeTerms: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({
      options,
      useSearch: () => ({}),
    }),
    Link: ({ children, to }: { children?: unknown; to: string }) =>
      createElement("a", { href: to }, children as never),
    useNavigate: () => vi.fn(),
  };
});
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/components/rack/rack-card", async () => {
  const { createElement } = await import("react");
  return {
    RackCard: ({ piece }: { piece: { title: string } }) => createElement("article", null, piece.title),
  };
});
vi.mock("@/components/rack/maker-line", () => ({ MakerLine: () => null }));
vi.mock("@/components/ai/use-paid-ai", () => ({
  useAiPrompt: () => ({ blocked: false, showSignIn: false, refused: () => false }),
}));
vi.mock("@/lib/ai/api", () => ({ vibeTerms: mocks.vibeTerms }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ rackList: mocks.rackList }));

const { Route } = await import("@/routes/rack.index.tsx");
const RackPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const piece = (title: string, productName: string) => ({
  id: title,
  slug: title.toLowerCase().replaceAll(" ", "-"),
  title,
  productName,
  colorName: "Black",
  tags: [],
  maker: { name: "Ada", handle: "" },
  crowns: 0,
  crownedByMe: false,
  palette: [],
});

const RACK = [piece("Night bus", "Heavyweight Tee"), piece("Lime cap", "Dad Hat"), piece("Rain coat", "Hoodie")];

const cards = () => screen.queryAllByRole("article").map((card) => card.textContent);

async function find(query: string) {
  const input = screen.getByLabelText("Search the rack");
  fireEvent.change(input, { target: { value: query } });
  fireEvent.click(screen.getByRole("button", { name: "Find" }));
}

beforeEach(async () => {
  mocks.rackList.mockReset().mockResolvedValue({ pieces: RACK, more: false, next: null });
  mocks.vibeTerms.mockReset();
  render(<RackPage />);
  await waitFor(() => expect(cards()).toHaveLength(3));
});

describe("Find on the rack", () => {
  it("shows what the AI matched", async () => {
    mocks.vibeTerms.mockResolvedValue({ terms: ["hoodie"], source: "ai" });
    await find("something for the rain");
    expect(await screen.findByText("Matched by AI.")).toBeTruthy();
    expect(cards()).toEqual(["Rain coat"]);
  });

  it("falls back to the typed words when the AI's words match nothing", async () => {
    mocks.vibeTerms.mockResolvedValue({ terms: ["sequin", "gown"], source: "ai" });
    await find("lime anything");
    expect(await screen.findByText("Matched with the words you typed.")).toBeTruthy();
    expect(cards()).toEqual(["Lime cap"]);
  });

  it("shows the whole rack with a line when nothing matches, and Clear resets it", async () => {
    mocks.vibeTerms.mockResolvedValue({ terms: ["sequin"], source: "ai" });
    await find("zzzz");
    expect(await screen.findByText("Nothing matched “zzzz”, so here is the whole rack.")).toBeTruthy();
    expect(cards()).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect((screen.getByLabelText("Search the rack") as HTMLInputElement).value).toBe("");
    expect(document.activeElement).toBe(screen.getByLabelText("Search the rack"));
    expect(screen.queryByText(/whole rack/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(cards()).toHaveLength(3);
  });

  it("says so while typing too, so a search never silently shows everything", () => {
    fireEvent.change(screen.getByLabelText("Search the rack"), { target: { value: "zzz" } });
    expect(screen.getByText("Nothing matched “zzz”, so here is the whole rack.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear" })).toBeTruthy();
    expect(cards()).toHaveLength(3);
    // Words that match filter as before, with no line until Find is pressed.
    fireEvent.change(screen.getByLabelText("Search the rack"), { target: { value: "hat" } });
    expect(cards()).toEqual(["Lime cap"]);
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("says nothing while what is typed is too short to search", () => {
    for (const typed of ["h", "ho", "XL"]) {
      fireEvent.change(screen.getByLabelText("Search the rack"), { target: { value: typed } });
      expect(screen.queryByText(/Matched|whole rack/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
      expect(cards()).toHaveLength(3);
    }
  });

  it("shows no line and no Clear when nothing is searched", () => {
    expect(screen.queryByText(/Matched|whole rack/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
