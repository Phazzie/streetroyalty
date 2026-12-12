import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A maker's page past one page: Load more under their pieces brings the next page on the end,
 * keeps the maker and their look from the first page, and goes once everything is showing.
 */

const mocks = vi.hoisted(() => ({
  makerPage: vi.fn(),
  navigate: vi.fn(),
  params: { handle: "ada" },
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
vi.mock("@/components/site/shell", () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: ReactNode }) => children,
  Note: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/makers/fronts/store-front", () => ({
  drawnFront: (front: string) => front,
  StoreFront: ({
    pieces,
    maker,
    more,
  }: {
    pieces: { title: string }[];
    maker: { name: string };
    more?: ReactNode;
  }) => (
    <main>
      <h1>{maker.name}</h1>
      {pieces.map((piece) => (
        <article key={piece.title}>{piece.title}</article>
      ))}
      {more}
    </main>
  ),
}));
vi.mock("@/components/rack/follow-button", () => ({ FollowButton: () => null }));
vi.mock("@/components/rack/report-link", () => ({ ReportLink: () => null }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/social/api", () => ({ makerPage: mocks.makerPage }));

const { Route } = await import("@/routes/m.$handle.tsx");
const MakerPage = (Route as unknown as { options: { component: () => ReactNode } }).options
  .component;

const piece = (title: string) => ({ id: title, title });
const shop = (pieces: string[], more: boolean, next: string | null, name = "Ada Royal") => ({
  maker: { handle: "ada", name, pieces: 3, isMe: false, followedByMe: false, followers: 0 },
  pieces: pieces.map(piece),
  more,
  next,
  look: { lead: [] },
  face: { front: "poster" },
});
const cards = () => screen.queryAllByRole("article").map((card) => card.textContent);

beforeEach(() => {
  mocks.makerPage.mockReset();
  mocks.params = { handle: "ada" };
});

describe("Load more on a maker's page", () => {
  it("is not there when the first page is everything", async () => {
    mocks.makerPage.mockResolvedValue(shop(["One"], false, null));
    render(<MakerPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    expect(screen.queryByRole("button", { name: /Load more/ })).toBeNull();
  });

  it("brings the next page on the end with no piece twice, then goes", async () => {
    mocks.makerPage
      .mockResolvedValueOnce(shop(["One", "Two"], true, "0.2.Two"))
      .mockResolvedValueOnce(shop(["Two", "Three"], false, null, "Renamed"));
    render(<MakerPage />);
    await waitFor(() => expect(cards()).toEqual(["One", "Two"]));
    expect(screen.getByText("2 of 3 on the rail")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Load more/ }));
    await waitFor(() => expect(cards()).toEqual(["One", "Two", "Three"]));
    expect(mocks.makerPage).toHaveBeenLastCalledWith({ data: { handle: "ada", after: "0.2.Two" } });
    // The maker stays as the first page had them.
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ada Royal");
    expect(screen.queryByRole("button", { name: /Load more/ })).toBeNull();
  });

  it("drops a Load more page that lands after the handle changed", async () => {
    let land: (value: unknown) => void = () => undefined;
    mocks.makerPage
      .mockResolvedValueOnce(shop(["One"], true, "0.1.One"))
      .mockImplementationOnce(() => new Promise((resolve) => (land = resolve)))
      .mockResolvedValueOnce(shop(["Bo One"], false, null, "Bo"));
    const { rerender } = render(<MakerPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    fireEvent.click(screen.getByRole("button", { name: /Load more/ }));
    await screen.findByRole("button", { name: /Loading/ });
    mocks.params = { handle: "bo" };
    rerender(<MakerPage />);
    await waitFor(() => expect(cards()).toEqual(["Bo One"]));
    // Ada's second page arrives late: it must not land on Bo's page.
    await act(async () => land(shop(["Ada Two"], false, null)));
    expect(cards()).toEqual(["Bo One"]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Bo");
  });

  it("takes the last maker's page and Load more away while the next maker's page loads", async () => {
    let landBo: (value: unknown) => void = () => undefined;
    mocks.makerPage
      .mockResolvedValueOnce(shop(["One"], true, "0.1.One"))
      .mockImplementationOnce(() => new Promise((resolve) => (landBo = resolve)));
    const { rerender } = render(<MakerPage />);
    await waitFor(() => expect(cards()).toEqual(["One"]));
    mocks.params = { handle: "bo" };
    rerender(<MakerPage />);
    // Ada's cursor must never be sent with Bo's handle.
    expect(screen.queryByRole("button", { name: /Load more/ })).toBeNull();
    expect(cards()).toEqual([]);
    await act(async () => landBo(shop(["Bo One"], true, "0.1.BoOne", "Bo")));
    expect(cards()).toEqual(["Bo One"]);
    fireEvent.click(screen.getByRole("button", { name: /Load more/ }));
    expect(mocks.makerPage).toHaveBeenLastCalledWith({ data: { handle: "bo", after: "0.1.BoOne" } });
  });
});
