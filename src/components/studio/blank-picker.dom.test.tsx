import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PieceGroup } from "@/lib/pod/catalog-rules";
import type { PieceCard, PieceShelf } from "@/lib/pod/piece-cards";
import type { CatalogProduct } from "@/lib/pod/types";
import type { Studio } from "@/components/studio/use-studio";

/**
 * The studio's blank picker offers every piece All pieces offers, a screen at a time,
 * and picking one puts the design on it the same way ?piece= does.
 */

const GROUPS: { key: PieceGroup; title: string }[] = [
  { key: "tees", title: "Tees" },
  { key: "hoodies", title: "Hoodies" },
  { key: "sweatshirts", title: "Sweatshirts" },
  { key: "bottoms", title: "Bottoms" },
  { key: "hats", title: "Hats" },
  { key: "bags", title: "Bags" },
];
const HOUSE = [
  "house-tee",
  "house-hoodie",
  "house-crew",
  "house-joggers",
  "house-cap",
  "house-tote",
];

function card(id: string, name: string, group: PieceGroup, house: boolean): PieceCard {
  return {
    id,
    printfulId: id,
    name,
    maker: house ? "House" : "Printful",
    group,
    shape: "tee",
    spots: [{ placement: "front", title: "Front", extraCents: 0 }],
    colors: [{ name: "Black", hex: "#0c0c0c" }],
    sizes: "S–XL",
    fromCents: 3100,
    house,
  };
}

// 6 house pieces and 139 more from the synced catalog: 145, as on All pieces.
const SHELVES: PieceShelf[] = GROUPS.map((group, index) => ({
  key: group.key,
  title: group.title,
  pieces: [
    card(HOUSE[index]!, `House ${group.title}`, group.key, true),
    ...Array.from({ length: index === 0 ? 29 : 22 }, (_, n) => {
      const id = String(1000 + index * 100 + n);
      return card(id, `Catalog ${group.title} ${id}`, group.key, false);
    }),
  ],
}));
const ALL_IDS = SHELVES.flatMap((shelf) => shelf.pieces.map((piece) => piece.id));

function detail(id: string): CatalogProduct {
  return {
    id,
    name: SHELVES.flatMap((shelf) => shelf.pieces).find((piece) => piece.id === id)?.name ?? id,
    type: "T-shirt",
    description: "",
    discontinued: false,
    techniques: [],
    placements: [{ placement: "front", technique: "dtg", title: "Front" }],
    colors: [{ name: "Black", hex: "#0c0c0c" }],
    sizes: ["M"],
    variants: [
      {
        id: `${id}-m`,
        productId: id,
        name: "Black M",
        size: "M",
        color: "Black",
        colorHex: "#0c0c0c",
        wholesaleCents: 1200,
        retailCents: 3100,
        currency: "USD",
        printAreas: [{ placement: "front", widthIn: 12, heightIn: 16, dpi: 150 }],
        inStock: true,
      },
    ],
  };
}

const api = vi.hoisted(() => ({ listCatalog: vi.fn(), getCatalogProduct: vi.fn() }));
const pieces = vi.hoisted(() => ({ allPieces: vi.fn() }));
vi.mock("@/lib/studio/api", () => api);
vi.mock("@/lib/studio/pieces-api", () => pieces);

const { useDesign } = await import("./use-design");
const { useBlank } = await import("./use-blank");
const { BlanksPanel } = await import("./studio-panels");
const { forgetAllPieces } = await import("@/lib/studio/pieces-cache");

const chosen = vi.fn();

function Harness({ pieceId = "" }: { pieceId?: string }) {
  const design = useDesign();
  const blank = useBlank({ designId: "", pieceId, design, onNote: () => undefined });
  const studio = {
    blank: {
      ...blank,
      chooseProduct: (id: string) => {
        chosen(id);
        return blank.chooseProduct(id);
      },
    },
    design,
    status: { setNote: () => undefined },
  } as unknown as Studio;
  return <BlanksPanel studio={studio} />;
}

const shownIds = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-piece-id]")).map(
    (node) => node.dataset.pieceId,
  );

describe("the blank picker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forgetAllPieces();
    api.listCatalog.mockResolvedValue({
      products: HOUSE.map((id) => ({
        id,
        name: id,
        type: "T-shirt",
        imageUrl: `/brand/${id}.webp`,
      })),
      total: 6,
      offset: 0,
      limit: 24,
    });
    api.getCatalogProduct.mockImplementation(async ({ data }: { data: { productId: string } }) =>
      detail(data.productId),
    );
    pieces.allPieces.mockResolvedValue({ shelves: SHELVES, count: ALL_IDS.length });
  });

  it("offers all 145 pieces, one screen first, the rest by scrolling on", async () => {
    render(<Harness />);
    await screen.findByRole("button", { name: /^all 145/i });
    // House first, with the house shelf's photo.
    expect(shownIds()[0]).toBe("house-tee");
    expect(
      document
        .querySelector<HTMLImageElement>('[data-piece-id="house-tee"] img')
        ?.getAttribute("src"),
    ).toBe("/brand/house-tee.webp");
    expect(shownIds().length).toBeLessThanOrEqual(12);

    for (
      let guard = 0;
      guard < 50 && screen.queryByRole("button", { name: /more pieces/i });
      guard += 1
    ) {
      fireEvent.click(screen.getByRole("button", { name: /more pieces/i }));
    }
    expect(shownIds().sort()).toEqual([...ALL_IDS].sort());
  });

  it("finds any piece by name, narrows by group, and comes back on an empty search", async () => {
    render(<Harness />);
    await screen.findByRole("button", { name: /^all 145/i });
    const search = screen.getByRole("searchbox", { name: /find a blank/i });

    fireEvent.change(search, { target: { value: "catalog bags 1521" } });
    expect(shownIds()).toEqual(["1521"]);

    fireEvent.change(search, { target: { value: "" } });
    expect(shownIds()[0]).toBe("house-tee");

    fireEvent.click(screen.getByRole("button", { name: /^hats/i }));
    expect(shownIds()[0]).toBe("house-cap");
    expect(shownIds().every((id) => id === "house-cap" || id!.startsWith("14"))).toBe(true);

    fireEvent.change(search, { target: { value: "no such thing" } });
    expect(shownIds()).toEqual([]);
    // No empty list left behind, and the count is read out.
    expect(screen.queryByRole("list", { name: "Blanks" })).toBeNull();
    expect(screen.getByText("0 pieces").getAttribute("aria-live")).toBe("polite");
    fireEvent.click(screen.getByRole("button", { name: /show every piece/i }));
    expect(shownIds()[0]).toBe("house-tee");
  });

  it("puts the design on a non-house piece the same way ?piece= does", async () => {
    render(<Harness />);
    await screen.findByRole("button", { name: /^all 145/i });
    await waitFor(() => expect(within(cardFor("house-tee")).getByText("House Tees")).toBeTruthy());
    await waitFor(() => expect(cardFor("house-tee").getAttribute("aria-pressed")).toBe("true"));

    fireEvent.change(screen.getByRole("searchbox", { name: /find a blank/i }), {
      target: { value: "1305" },
    });
    await act(async () => {
      fireEvent.click(cardFor("1305"));
    });
    expect(chosen).toHaveBeenCalledWith("1305");
    expect(api.getCatalogProduct).toHaveBeenCalledWith({ data: { productId: "1305" } });
    await waitFor(() => expect(cardFor("1305").getAttribute("aria-pressed")).toBe("true"));
  });

  it("names the shelf chips as a group and reads out how many pieces match", async () => {
    render(<Harness />);
    await screen.findByRole("button", { name: /^all 145/i });
    expect(
      within(screen.getByRole("group", { name: "Kinds of blank" })).getAllByRole("button"),
    ).toHaveLength(7);
    expect(screen.getByText("145 pieces")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: /find a blank/i }), {
      target: { value: "catalog bags 1521" },
    });
    expect(screen.getByText("1 piece")).toBeTruthy();
  });

  it("never pins a piece picked from further down the list, so the list holds still", async () => {
    render(<Harness />);
    await screen.findByRole("button", { name: /^all 145/i });
    // Scroll on until a bottoms piece, past the first screen, is drawn, then pick it.
    while (!document.querySelector('[data-piece-id="1305"]')) {
      fireEvent.click(screen.getByRole("button", { name: /more pieces/i }));
    }
    const before = shownIds();
    await act(async () => {
      fireEvent.click(cardFor("1305"));
    });
    await waitFor(() => expect(cardFor("1305").getAttribute("aria-pressed")).toBe("true"));
    expect(screen.queryByText("On it now")).toBeNull();
    expect(shownIds()).toEqual(before);
    expect(document.querySelectorAll('[aria-pressed="true"][data-piece-id]')).toHaveLength(1);
  });

  it("opens on a ?piece= past the first screen and still shows it, picked", async () => {
    render(<Harness pieceId="1520" />);
    await screen.findByRole("button", { name: /^all 145/i });
    await waitFor(() => expect(cardFor("1520").getAttribute("aria-pressed")).toBe("true"));
    expect(api.getCatalogProduct).toHaveBeenCalledWith({ data: { productId: "1520" } });
  });

  it("still offers the house pieces when the full list can't be read", async () => {
    pieces.allPieces.mockRejectedValue(new Error("offline"));
    render(<Harness />);
    await waitFor(() => expect(shownIds()).toEqual(HOUSE));
  });
});

function cardFor(id: string): HTMLElement {
  const node = document.querySelector<HTMLElement>(`[data-piece-id="${id}"]`);
  if (!node) throw new Error(`no card for ${id}`);
  return node;
}
