import { describe, expect, it } from "vitest";
import { appendNew, isFirstPage, pageAsk, PAGE_SIZE } from "./paging.ts";

describe("pageAsk", () => {
  it("is the first 48 when nothing is asked", () => {
    expect(PAGE_SIZE).toBe(48);
    expect(pageAsk(undefined)).toEqual({ offset: 0, limit: 48, after: null });
    expect(pageAsk({})).toEqual({ offset: 0, limit: 48, after: null });
  });

  it("keeps offset 0-10,000 and limit 1-48, in whole numbers", () => {
    expect(pageAsk({ offset: -5, limit: 0 })).toEqual({ offset: 0, limit: 1, after: null });
    expect(pageAsk({ offset: 99_999, limit: 500 })).toEqual({ offset: 10_000, limit: 48, after: null });
    expect(pageAsk({ offset: 48.7, limit: 4.2 })).toEqual({ offset: 48, limit: 4, after: null });
    expect(pageAsk({ offset: Number.NaN, limit: "x" as never })).toEqual({
      offset: 0,
      limit: 48,
      after: null,
    });
  });

  it("passes a page key through, cut short, and drops anything that isn't text", () => {
    expect(pageAsk({ after: "0.1.abc" }).after).toBe("0.1.abc");
    expect(pageAsk({ after: "x".repeat(500) }).after).toHaveLength(120);
    expect(pageAsk({ after: 7 as never }).after).toBeNull();
    expect(pageAsk({ after: "" }).after).toBeNull();
  });
});

describe("isFirstPage", () => {
  it("is true with no key and no offset", () => {
    expect(isFirstPage(undefined)).toBe(true);
    expect(isFirstPage({ limit: 4 })).toBe(true);
    expect(isFirstPage({ offset: 0, after: null })).toBe(true);
    expect(isFirstPage({ offset: 48 })).toBe(false);
    expect(isFirstPage({ after: "0.1.abc" })).toBe(false);
  });
});

describe("appendNew", () => {
  it("adds a page on the end, leaving out pieces already shown or repeated", () => {
    const shown = [{ id: "a" }, { id: "b" }];
    expect(appendNew(shown, [{ id: "b" }, { id: "c" }, { id: "c" }, { id: "d" }])).toEqual([
      { id: "a" },
      { id: "b" },
      { id: "c" },
      { id: "d" },
    ]);
    expect(appendNew([], [])).toEqual([]);
  });
});
