import { beforeEach, describe, expect, it, vi } from "vitest";

/** Chey's page and your store read a whole shop, a page at a time, up to their old count or more. */

const mocks = vi.hoisted(() => ({ makerPage: vi.fn() }));
vi.mock("./api.ts", () => ({ makerPage: mocks.makerPage }));

const { makerShopUpTo } = await import("./maker-pages.ts");

const ids = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => ({ id: `p${from + index}` }));
const page = (pieces: { id: string }[], more: boolean, next: string | null) => ({
  maker: { handle: "ada" },
  pieces,
  more,
  next,
  look: { lead: [] },
});

beforeEach(() => mocks.makerPage.mockReset());

describe("makerShopUpTo", () => {
  it("reads one page when that is everything", async () => {
    mocks.makerPage.mockResolvedValue(page(ids(0, 3), false, null));
    const shop = await makerShopUpTo("ada", 60);
    expect(mocks.makerPage).toHaveBeenCalledTimes(1);
    expect(mocks.makerPage).toHaveBeenCalledWith({ data: { handle: "ada" } });
    expect("moved" in shop ? [] : shop.pieces).toHaveLength(3);
  });

  it("keeps reading until it has the cap, with no piece twice, and says more are left", async () => {
    mocks.makerPage
      .mockResolvedValueOnce(page(ids(0, 48), true, "k1"))
      .mockResolvedValueOnce(page([...ids(47, 48), ...ids(48, 95)], true, "k2"));
    const shop = await makerShopUpTo("ada", 60);
    if ("moved" in shop) throw new Error("moved");
    expect(mocks.makerPage).toHaveBeenCalledTimes(2);
    expect(mocks.makerPage).toHaveBeenLastCalledWith({ data: { handle: "ada", after: "k1" } });
    expect(shop.pieces).toHaveLength(60);
    expect(new Set(shop.pieces.map((piece) => piece.id)).size).toBe(60);
    expect(shop.more).toBe(true);
  });

  it("stops when the pages run out before the cap", async () => {
    mocks.makerPage
      .mockResolvedValueOnce(page(ids(0, 48), true, "k1"))
      .mockResolvedValueOnce(page(ids(48, 50), false, null));
    const shop = await makerShopUpTo("ada", 200);
    if ("moved" in shop) throw new Error("moved");
    expect(shop.pieces).toHaveLength(50);
    expect(shop.more).toBe(false);
  });

  it("keeps what it read and warns when the handle moves between pages", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.makerPage
      .mockResolvedValueOnce(page(ids(0, 48), true, "k1"))
      .mockResolvedValueOnce({ moved: "ada_k" });
    const shop = await makerShopUpTo("ada", 200);
    if ("moved" in shop) throw new Error("moved");
    expect(shop.pieces).toHaveLength(48);
    expect(warn).toHaveBeenCalledWith("maker pages: handle moved mid-read", {
      handle: "ada",
      moved: "ada_k",
    });
    warn.mockRestore();
  });

  it("answers a moved handle as the page does", async () => {
    mocks.makerPage.mockResolvedValue({ moved: "ada_k" });
    expect(await makerShopUpTo("ada", 60)).toEqual({ moved: "ada_k" });
  });
});
