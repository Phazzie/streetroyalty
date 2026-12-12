import { beforeEach, describe, expect, it, vi } from "vitest";
import { personMeter, reserveSpend, spentToday } from "./budget.server.ts";
import { OPEN_POT_METER } from "./claude-cost.ts";
import { truncateAll } from "../../test/db.ts";

/** The real database, with one chosen query failing, as a dropped connection mid-hold would. */
const failing = vi.hoisted(() => ({ at: 0, count: 0 }));

vi.mock("../db.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../db.ts")>();
  return {
    ...actual,
    getSql: async () => {
      const real = await actual.getSql();
      const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
        failing.count += 1;
        if (failing.count === failing.at) return Promise.reject(new Error("connection dropped"));
        return real(strings, ...values);
      };
      return Object.assign(sql, { query: real.query.bind(real) });
    },
  };
});

/**
 * A hold is the person's row, then the open pot, then the site. When a later write fails
 * outright (not a refusal), every earlier hold must still be handed back.
 */
describe("a hold whose later write fails", () => {
  const share = { who: "u:ada", capMicro: 1_500_000, pool: { meter: OPEN_POT_METER, capMicro: 2_000_000 } };

  beforeEach(async () => {
    await truncateAll();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    failing.count = 0;
    failing.at = 0;
  });

  it("hands the person's hold back when the pot's write throws", async () => {
    failing.at = 2;
    expect(await reserveSpend("claude", 100_000, 5_000_000, new Date(), share)).toBe(false);
    expect(await spentToday(personMeter("claude", "u:ada"))).toBe(0);
    expect(await spentToday(OPEN_POT_METER)).toBe(0);
    expect(await spentToday("claude")).toBe(0);
  });

  it("hands the person's and the pot's holds back when the site's write throws", async () => {
    failing.at = 3;
    expect(await reserveSpend("claude", 100_000, 5_000_000, new Date(), share)).toBe(false);
    expect(await spentToday(personMeter("claude", "u:ada"))).toBe(0);
    expect(await spentToday(OPEN_POT_METER)).toBe(0);
    expect(await spentToday("claude")).toBe(0);
  });

  it("holds all three when nothing fails", async () => {
    expect(await reserveSpend("claude", 100_000, 5_000_000, new Date(), share)).toBe(true);
    expect(await spentToday(personMeter("claude", "u:ada"))).toBe(100_000);
    expect(await spentToday(OPEN_POT_METER)).toBe(100_000);
    expect(await spentToday("claude")).toBe(100_000);
  });
});
