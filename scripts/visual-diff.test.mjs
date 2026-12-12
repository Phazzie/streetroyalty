import { describe, expect, it } from "vitest";
import { parseArgs, slug } from "./visual-diff.mjs";

describe("visual-diff arguments", () => {
  it("needs both sides", () => {
    expect(() => parseArgs(["--base", "http://a"])).toThrow(/both/);
  });

  it("reads pages, threshold and output", () => {
    const args = parseArgs(["--base", "http://a", "--head", "http://b", "--pages", "/, /rack", "--threshold", "0.01", "--out", "x"]);
    expect(args).toMatchObject({ base: "http://a", head: "http://b", pages: ["/", "/rack"], threshold: 0.01, out: "x" });
  });

  it("refuses a nonsense threshold", () => {
    expect(() => parseArgs(["--base", "a", "--head", "b", "--threshold", "lots"])).toThrow(/threshold/);
  });
});

describe("visual-diff file names", () => {
  it("names pages safely", () => {
    expect(slug("/")).toBe("home");
    expect(slug("/m/chey")).toBe("m-chey");
    expect(slug("/rack/some piece?x=1")).toBe("rack-some-piece-x-1");
  });
});
