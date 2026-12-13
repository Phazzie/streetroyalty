import { describe, expect, it } from "vitest";
import { guideAsk } from "./guide-api.ts";

describe("the guide's handle", () => {
  it("is trimmed and cut to 64 characters", () => {
    expect(guideAsk({ handle: `  ${"a".repeat(80)}  ` })).toEqual({ handle: "a".repeat(64) });
    expect(guideAsk({ handle: " ada " })).toEqual({ handle: "ada" });
  });

  it("is empty for anything that isn't a handle", () => {
    expect(guideAsk(undefined)).toEqual({ handle: "" });
    expect(guideAsk({})).toEqual({ handle: "" });
  });
});
