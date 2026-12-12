import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The rack past one page: "Load more" shows only while there are more, brings the next page
 * on the end with no piece twice, and Find says it only looks through what is loaded.
 */

const mocks = vi.hoisted(() => ({
  search: {} as { sort?: string },
  rackList: vi.fn(),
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
vi.mock("@/lib/ai/api", () => ({ vibeTerms: vi.fn() }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ rackList: mocks.rackList }));

const { Route } = await import("@/routes/rack.index.tsx");
const RackPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const piece = (title: string) => ({
  id: title,
  slug: title.toLowerCase().replaceAll(" ", "-"),
  title,
  productName: "Heavyweight Tee",
  colorName: "Black",
  tags: [],
  maker: { name: "Ada", handle: "" },
  crowns: 0,
  crownedByMe: false,
  palette: [],
});

const NOTE = "Find looks through the pieces loaded so far. Load more to search further.";
const cards = () => screen.queryAllByRole("article").map((card) => card.textContent);
const loadMore = () => screen.queryByRole("button", { name: /Load more|Loading/ });

beforeEach(() => {
  mocks.search = {};
  mocks.rackList.mockReset();
});

describe("Load more on the rack", () => {
  it("does not show when the first page is everything", async () => {
    mocks.rackList.mockResolvedValue({ pieces: [piece("One")], more: false, next: null });
    render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    expect(loadMore()).toBeNull();
  });

  it("brings the next page on the end, leaving out a piece already showing", async () => {
    mocks.rackList
      .mockResolvedValueOnce({ pieces: [piece("One"), piece("Two")], more: true, next: "0.2.Two" })
      .mockResolvedValueOnce({ pieces: [piece("Two"), piece("Three")], more: false, next: null });
    render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One", "Two"]));
    expect(screen.getByText("2 on the rail so far")).toBeTruthy();

    fireEvent.click(loadMore()!);
    await waitFor(() => expect(cards()).toEqual(["One", "Two", "Three"]));
    expect(mocks.rackList).toHaveBeenLastCalledWith({ data: { sort: "fresh", after: "0.2.Two" } });
    expect(loadMore()).toBeNull();
  });

  it("reads Loading and can't be pressed twice while the page comes", async () => {
    let land: (value: unknown) => void = () => undefined;
    mocks.rackList
      .mockResolvedValueOnce({ pieces: [piece("One")], more: true, next: "0.1.One" })
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    fireEvent.click(loadMore()!);
    const busy = await screen.findByRole("button", { name: /Loading/ });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(mocks.rackList).toHaveBeenCalledTimes(2);
    await act(async () => land({ pieces: [piece("Two")], more: true, next: "0.2.Two" }));
    expect(cards()).toEqual(["One", "Two"]);
    expect(screen.getByRole("button", { name: /Load more/ })).toBeTruthy();
  });

  it("starts again from the first page when the sort changes", async () => {
    mocks.rackList
      .mockResolvedValueOnce({ pieces: [piece("One")], more: true, next: "0.1.One" })
      .mockResolvedValueOnce({ pieces: [piece("Two")], more: true, next: "0.2.Two" })
      .mockResolvedValueOnce({ pieces: [piece("Top")], more: false, next: null });
    const { rerender } = render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    fireEvent.click(loadMore()!);
    await waitFor(() => expect(cards()).toEqual(["One", "Two"]));
    mocks.search = { sort: "crowned" };
    rerender(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["Top"]));
    expect(mocks.rackList).toHaveBeenLastCalledWith({ data: { sort: "crowned" } });
    expect(loadMore()).toBeNull();
  });

  it("drops a Load more page that lands after the sort changed", async () => {
    let land: (value: unknown) => void = () => undefined;
    mocks.rackList
      .mockResolvedValueOnce({ pieces: [piece("One")], more: true, next: "0.1.One" })
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)))
      .mockResolvedValueOnce({ pieces: [piece("Top")], more: true, next: "1.1.Top" });
    const { rerender } = render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    fireEvent.click(loadMore()!);
    await screen.findByRole("button", { name: /Loading/ });
    mocks.search = { sort: "crowned" };
    rerender(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["Top"]));
    // The fresh rack's second page arrives late: it must not land on the crowned rack.
    await act(async () => land({ pieces: [piece("Stale")], more: false, next: null }));
    expect(cards()).toEqual(["Top"]);
    const button = screen.getByRole("button", { name: /Load more/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it("says so and keeps the button when a page fails", async () => {
    mocks.rackList
      .mockResolvedValueOnce({ pieces: [piece("One")], more: true, next: "0.1.One" })
      .mockRejectedValueOnce(new Error("offline"));
    render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    fireEvent.click(loadMore()!);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "More pieces did not load. Try again.",
    );
    expect(loadMore()).toBeTruthy();
    expect(cards()).toEqual(["One"]);
  });

  it("notes that Find only looks through loaded pieces, while a search is on and more exist", async () => {
    mocks.rackList.mockResolvedValue({ pieces: [piece("One")], more: true, next: "0.1.One" });
    render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    expect(screen.queryByText(NOTE)).toBeNull();
    fireEvent.change(screen.getByLabelText("Search the rack"), { target: { value: "hoodie" } });
    expect(screen.getByText(NOTE)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search the rack"), { target: { value: " " } });
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("has no note when everything is loaded, search or not", async () => {
    mocks.rackList.mockResolvedValue({ pieces: [piece("One")], more: false, next: null });
    render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    fireEvent.change(screen.getByLabelText("Search the rack"), { target: { value: "hoodie" } });
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("takes Load more away while a new sort's first page loads", async () => {
    let land: (value: unknown) => void = () => undefined;
    mocks.rackList
      .mockResolvedValueOnce({ pieces: [piece("One")], more: true, next: "0.1.One" })
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    const { rerender } = render(<RackPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    mocks.search = { sort: "crowned" };
    rerender(<RackPage />);
    // The fresh rack's cursor must never be sent for the crowned rack.
    expect(loadMore()).toBeNull();
    expect(cards()).toEqual([]);
    await act(async () => land({ pieces: [piece("Top")], more: true, next: "1.1.Top" }));
    fireEvent.click(loadMore()!);
    expect(mocks.rackList).toHaveBeenLastCalledWith({ data: { sort: "crowned", after: "1.1.Top" } });
  });
});
