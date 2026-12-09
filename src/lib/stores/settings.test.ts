import { describe, expect, it } from "vitest";
import { readStoreSettings } from "./settings.ts";

describe("store settings", () => {
  it("defaults to an open shop with no site cut and no minimum", () => {
    expect(readStoreSettings({})).toEqual({
      houseBps: 0,
      minKeepCents: 0,
      signup: "open",
      payouts: "record",
    });
  });

  it("reads percent and dollars, and keeps them in sane bounds", () => {
    expect(
      readStoreSettings({ STORE_HOUSE_CUT_PERCENT: "12.5", STORE_MIN_KEEP_DOLLARS: "3" }),
    ).toMatchObject({
      houseBps: 1250,
      minKeepCents: 300,
    });
    expect(readStoreSettings({ STORE_HOUSE_CUT_PERCENT: "500" }).houseBps).toBe(9000);
    expect(
      readStoreSettings({ STORE_HOUSE_CUT_PERCENT: "-4", STORE_MIN_KEEP_DOLLARS: "lots" }),
    ).toMatchObject({
      houseBps: 0,
      minKeepCents: 0,
    });
  });

  it("only closes sign-up when told to exactly", () => {
    expect(readStoreSettings({ STORE_SIGNUP: " Admins " }).signup).toBe("admins");
    expect(readStoreSettings({ STORE_SIGNUP: "closed" }).signup).toBe("open");
  });
});
