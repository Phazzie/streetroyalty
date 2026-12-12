import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { PieceCard, PieceShelf } from "@/lib/pod/piece-cards";

/**
 * The All pieces page searches the way the studio's picker does: a word can match the
 * shelf a piece sits on, so "hoodie" finds a "Hooded Sweatshirt" on the Hoodies shelf.
 */

const loaded = vi.hoisted(() => ({ shelves: [] as unknown[], count: 0 }));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useLoaderData: () => loaded,
  }),
}));
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/studio/pieces-api", () => ({
  allPieces: vi.fn(),
  catalogReport: vi.fn(),
  refreshCatalog: vi.fn(),
}));
vi.mock("@/lib/studio/api", () => ({ studioAccess: async () => ({ admin: false }) }));

const { Route } = await import("@/routes/pieces.tsx");
const PiecesPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const card = (id: string, name: string, maker: string, group: PieceCard["group"]): PieceCard => ({
  id,
  printfulId: id,
  name,
  maker,
  group,
  shape: "tee",
  spots: [{ placement: "front", title: "Front", extraCents: 0 }],
  colors: [{ name: "Black", hex: "#111111" }],
  sizes: "S-XL",
  fromCents: 3000,
  house: false,
});

const SHELVES: PieceShelf[] = [
  { key: "tees", title: "Tees", pieces: [card("1", "Heavyweight Tee", "Comfort Colors", "tees")] },
  {
    key: "hoodies",
    title: "Hoodies",
    pieces: [
      card("2", "Unisex Hooded Sweatshirt", "Gildan", "hoodies"),
      card("3", "Zip Pullover", "Independent", "hoodies"),
    ],
  },
];

function search(words: string) {
  fireEvent.change(screen.getByLabelText("Find a piece"), { target: { value: words } });
}

const names = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("the All pieces search", () => {
  it("finds pieces on the Hoodies shelf whose names don't say hoodie", () => {
    loaded.shelves = SHELVES;
    loaded.count = 3;
    render(<PiecesPage />);
    expect(names()).toHaveLength(3);

    search("hoodie");
    expect(names()).toEqual(["Unisex Hooded Sweatshirt", "Zip Pullover"]);

    search("hoodies gildan");
    expect(names()).toEqual(["Unisex Hooded Sweatshirt"]);

    search("comfort");
    expect(names()).toEqual(["Heavyweight Tee"]);

    search("parka");
    expect(names()).toEqual([]);
    expect(screen.getByText(/Nothing matches/)).toBeTruthy();
  });

  it("keeps the kind chips working beside the search", () => {
    loaded.shelves = SHELVES;
    loaded.count = 3;
    render(<PiecesPage />);
    fireEvent.click(screen.getByRole("button", { name: /^Tees/ }));
    expect(names()).toEqual(["Heavyweight Tee"]);
    search("hoodie");
    expect(names()).toEqual([]);
  });
});
