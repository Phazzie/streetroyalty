import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOUSE_BLANKS } from "../pod/house-blanks.ts";
import { mergeChoices } from "./brand-choices.ts";

// The printer is never called: each house piece is whatever this says.
const printer = vi.hoisted(() => ({
  calls: [] as string[],
  failing: new Set<string>(),
  hanging: new Set<string>(),
  nameless: false,
  open: 0,
  most: 0,
}));
vi.mock("../studio/shared.server.ts", () => ({
  loadProduct: async (id: string) => {
    printer.calls.push(id);
    if (printer.hanging.has(id)) return new Promise(() => undefined);
    printer.open += 1;
    printer.most = Math.max(printer.most, printer.open);
    await new Promise((resolve) => setTimeout(resolve, 5));
    printer.open -= 1;
    if (printer.failing.has(id)) throw new Error("printer is down");
    return {
      colors: [{ name: printer.nameless ? undefined : `Live ${id}`, hex: "#123456" }],
      placements: [{ placement: "front", title: "Front" }],
    };
  },
}));

const { brandChoices, resetBrandChoicesForTests } = await import("./brand-choices.server.ts");

const live = (id: string) => ({
  colors: [{ name: `Live ${id}`, hex: "#123456" }],
  placements: [{ placement: "front", title: "Front" }],
});

beforeEach(() => {
  resetBrandChoicesForTests();
  printer.calls = [];
  printer.failing = new Set();
  printer.hanging = new Set();
  printer.nameless = false;
  printer.most = 0;
  vi.stubEnv("POD_MODE", "live");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("brandChoices", () => {
  it("reads every house piece at once and merges them", async () => {
    const read = await brandChoices();
    expect(printer.calls).toEqual(HOUSE_BLANKS.map((blank) => blank.id));
    expect(printer.most).toBe(HOUSE_BLANKS.length);
    expect(read).toEqual({
      choices: mergeChoices(HOUSE_BLANKS.map((blank) => live(blank.id))),
      complete: true,
    });
  });

  it("uses a piece's hand list when it can't be read, says so, and logs once", async () => {
    const [first, second] = HOUSE_BLANKS;
    printer.failing = new Set([first!.id, second!.id]);
    const read = await brandChoices();
    expect(read.complete).toBe(false);
    expect(read.choices).toEqual(
      mergeChoices(
        HOUSE_BLANKS.map((blank) => (printer.failing.has(blank.id) ? blank : live(blank.id))),
      ),
    );
    expect(read.choices.garments.map((garment) => garment.code)).toContain("black");
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("never throws or keeps a failure when the printer sends a colour it can't merge", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    printer.nameless = true;
    const read = await brandChoices();
    expect(read).toEqual({ choices: mergeChoices(HOUSE_BLANKS), complete: false });
    printer.nameless = false;
    vi.setSystemTime(new Date("2026-12-12T12:01:01Z"));
    expect((await brandChoices()).complete).toBe(true);
  });

  it("stops waiting on a piece after five seconds and uses its hand list", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const blank = HOUSE_BLANKS[1]!;
    printer.hanging = new Set([blank.id]);
    const pending = brandChoices();
    await vi.advanceTimersByTimeAsync(4_999);
    let done = false;
    void pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2);
    const read = await pending;
    expect(read.complete).toBe(false);
    expect(read.choices.garments.map((garment) => garment.code)).toEqual(
      expect.arrayContaining(blank.colors.map((color) => color.code)),
    );
  });

  it("keeps a full read for ten minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    const first = await brandChoices();
    vi.setSystemTime(new Date("2026-12-12T12:09:59Z"));
    expect(await brandChoices()).toBe(first);
    expect(printer.calls).toHaveLength(HOUSE_BLANKS.length);
    vi.setSystemTime(new Date("2026-12-12T12:10:01Z"));
    await brandChoices();
    expect(printer.calls).toHaveLength(HOUSE_BLANKS.length * 2);
  });

  it("asks once for callers that arrive together", async () => {
    await Promise.all([brandChoices(), brandChoices(), brandChoices()]);
    expect(printer.calls).toHaveLength(HOUSE_BLANKS.length);
  });

  it("tries a read that fell back again after a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    printer.failing = new Set([HOUSE_BLANKS[0]!.id]);
    expect((await brandChoices()).complete).toBe(false);
    vi.setSystemTime(new Date("2026-12-12T12:00:30Z"));
    await brandChoices();
    expect(printer.calls).toHaveLength(HOUSE_BLANKS.length);
    printer.failing = new Set();
    vi.setSystemTime(new Date("2026-12-12T12:01:01Z"));
    expect((await brandChoices()).complete).toBe(true);
  });

  it("reads again when the shop changes printer mode", async () => {
    await brandChoices();
    vi.stubEnv("POD_MODE", "sandbox");
    await brandChoices();
    expect(printer.calls).toHaveLength(HOUSE_BLANKS.length * 2);
  });
});
