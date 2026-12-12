import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ allPieces: vi.fn() }));
vi.mock("./pieces-api.ts", () => api);

const { forgetAllPieces, loadAllPieces, PIECES_TTL_MS } = await import("./pieces-cache.ts");

const ONE = { shelves: [], count: 1 };
const TWO = { shelves: [], count: 2 };

beforeEach(() => {
  forgetAllPieces();
  api.allPieces.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loadAllPieces", () => {
  it("asks the server once for any number of callers in a tab", async () => {
    api.allPieces.mockResolvedValue(ONE);
    const [first, second] = await Promise.all([loadAllPieces(), loadAllPieces()]);
    expect(await loadAllPieces()).toBe(ONE);
    expect(first).toBe(ONE);
    expect(second).toBe(ONE);
    expect(api.allPieces).toHaveBeenCalledTimes(1);
  });

  it("drops a failed read so the next call fetches again", async () => {
    api.allPieces.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(TWO);
    await expect(loadAllPieces()).rejects.toThrow("offline");
    expect(await loadAllPieces()).toBe(TWO);
    expect(await loadAllPieces()).toBe(TWO);
    expect(api.allPieces).toHaveBeenCalledTimes(2);
  });

  it("doesn't keep a list that only has the house pieces because the catalog failed", async () => {
    const house = { shelves: [], count: 4, complete: false };
    const full = { shelves: [], count: 40, complete: true };
    api.allPieces.mockResolvedValueOnce(house).mockResolvedValueOnce(full);
    expect(await loadAllPieces()).toBe(house);
    expect(await loadAllPieces()).toBe(full);
    expect(await loadAllPieces()).toBe(full);
    expect(api.allPieces).toHaveBeenCalledTimes(2);
  });

  it("reads again once five minutes have passed", async () => {
    vi.useFakeTimers();
    api.allPieces.mockResolvedValueOnce(ONE).mockResolvedValueOnce(TWO);
    expect(await loadAllPieces()).toBe(ONE);
    vi.advanceTimersByTime(PIECES_TTL_MS - 1);
    expect(await loadAllPieces()).toBe(ONE);
    vi.advanceTimersByTime(1);
    expect(await loadAllPieces()).toBe(TWO);
    expect(api.allPieces).toHaveBeenCalledTimes(2);
  });
});
