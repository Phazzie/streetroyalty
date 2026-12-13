import { describe, expect, it } from "vitest";
import {
  CHANNEL_TOLERANCE,
  countDiff,
  DEFAULT_PAGES,
  expectedStatus,
  freezeStyle,
  maskSelector,
  parseArgs,
  redact,
  slug,
  tagPath,
  verdict,
} from "./visual-diff.mjs";

describe("visual-diff arguments", () => {
  it("needs both sides", () => {
    expect(() => parseArgs(["--base", "http://a"])).toThrow(/both/);
  });

  it("reads pages, pixel allowance and output", () => {
    const args = parseArgs(["--base", "http://a", "--head", "http://b", "--pages", "/, /rack", "--max-pixels", "10", "--out", "x"]);
    expect(args).toMatchObject({ base: "http://a", head: "http://b", pages: ["/", "/rack"], maxPixels: 10, out: "x" });
  });

  it("reads a mask as one selector list, commas and quotes included", () => {
    const mask = '.srt-link,canvas[aria-label^="Story card, with a, comma"]';
    const args = parseArgs(["--base", "a", "--head", "b", "--pages", "@first-tag", "--mask", mask]);
    expect(args.mask).toBe(mask);
    expect(args.pages).toEqual(["@first-tag"]);
    expect(parseArgs(["--base", "a", "--head", "b"]).mask).toBe("");
    expect(() => parseArgs(["--base", "a", "--head", "b", "--mask", "  "])).toThrow(/no selectors/);
  });

  it("blanks the extra mask with the marked elements, layout kept", () => {
    expect(maskSelector("")).toBe("[data-visual-mask]");
    expect(maskSelector(".srt-link,canvas")).toBe("[data-visual-mask], .srt-link,canvas");
    expect(freezeStyle(".srt-link,canvas")).toContain(
      ":is([data-visual-mask], .srt-link,canvas){visibility:hidden!important}",
    );
    expect(freezeStyle("")).toContain(":is([data-visual-mask]){visibility:hidden!important}");
  });

  it("finds a piece's tag page from its rack link", () => {
    expect(tagPath("/rack/paid-in-full-0f5c2a9e")).toBe("/tag/paid-in-full-0f5c2a9e");
  });

  it("defaults to 50 pixels", () => {
    expect(parseArgs(["--base", "a", "--head", "b"]).maxPixels).toBe(50);
  });

  it("refuses a nonsense allowance", () => {
    expect(() => parseArgs(["--base", "a", "--head", "b", "--max-pixels", "lots"])).toThrow(/max-pixels/);
    expect(() => parseArgs(["--base", "a", "--head", "b", "--max-pixels", "-1"])).toThrow(/max-pixels/);
    expect(() => parseArgs(["--base", "a", "--head", "b", "--max-pixels", "0.5"])).toThrow(/max-pixels/);
  });
});

describe("visual-diff pages", () => {
  it("shoots the house shop, a maker the practice data really has", () => {
    expect(DEFAULT_PAGES).toContain("/m/cheysociety");
    expect(DEFAULT_PAGES).not.toContain("/m/chey");
    expect(DEFAULT_PAGES).toHaveLength(15);
    expect(DEFAULT_PAGES.indexOf("/studio?open=editor")).toBe(DEFAULT_PAGES.indexOf("/studio") + 1);
  });
});

describe("visual-diff file names", () => {
  it("names pages safely", () => {
    expect(slug("/")).toBe("home");
    expect(slug("/m/cheysociety")).toBe("m-cheysociety");
    expect(slug("/rack/some piece?x=1")).toBe("rack-some-piece-x-1");
  });
});

describe("visual-diff expected status", () => {
  it("wants 200 everywhere except the missing page", () => {
    expect(expectedStatus("/")).toBe(200);
    expect(expectedStatus("/rack")).toBe(200);
    expect(expectedStatus("/this-page-does-not-exist")).toBe(404);
  });
});

describe("visual-diff pixel count", () => {
  const pixel = (r, g, b, a = 255) => [r, g, b, a];
  const buffer = (...pixels) => new Uint8ClampedArray(pixels.flat());

  it("counts nothing for identical pictures", () => {
    const one = buffer(pixel(10, 20, 30), pixel(200, 200, 200));
    expect(countDiff(one, one.slice(), CHANNEL_TOLERANCE)).toBe(0);
  });

  it("ignores rounding within the tolerance", () => {
    const one = buffer(pixel(10, 20, 30));
    const two = buffer(pixel(12, 18, 32));
    expect(countDiff(one, two, CHANNEL_TOLERANCE)).toBe(0);
  });

  it("counts a small colour shift past the tolerance", () => {
    const one = buffer(pixel(10, 20, 30), pixel(10, 20, 30));
    const two = buffer(pixel(10, 20, 33), pixel(10, 20, 30));
    expect(countDiff(one, two, CHANNEL_TOLERANCE)).toBe(1);
  });

  it("counts a change in transparency", () => {
    expect(countDiff(buffer(pixel(0, 0, 0, 255)), buffer(pixel(0, 0, 0, 0)), CHANNEL_TOLERANCE)).toBe(1);
  });

  it("paints changed pixels pink in the difference picture", () => {
    const out = new Uint8ClampedArray(8);
    countDiff(buffer(pixel(0, 0, 0), pixel(60, 60, 60)), buffer(pixel(255, 0, 0), pixel(60, 60, 60)), CHANNEL_TOLERANCE, out);
    expect([...out.slice(0, 4)]).toEqual([255, 0, 80, 255]);
    expect([...out.slice(4)]).toEqual([15, 15, 15, 255]);
  });
});

describe("visual-diff verdict", () => {
  const same = {
    path: "/",
    differ: 0,
    maxPixels: 50,
    sizes: ["390x2000", "390x2000"],
    status: [200, 200],
    pageErrors: [0, 0],
    consoleErrors: [0, 0],
  };

  it("passes an unchanged page", () => {
    expect(verdict(same)).toEqual([]);
  });

  it("allows a few pixels", () => {
    expect(verdict({ ...same, differ: 50 })).toEqual([]);
    expect(verdict({ ...same, differ: 51 })).toEqual(["51 pixels differ"]);
  });

  it("fails a height change even with no pixel count", () => {
    expect(verdict({ ...same, sizes: ["390x2000", "390x2100"] })).toEqual(["size 390x2000 / 390x2100"]);
  });

  it("fails a page that errors on both sides", () => {
    expect(verdict({ ...same, status: [500, 500] })[0]).toMatch(/expected 200/);
  });

  it("wants the missing page missing on both sides", () => {
    const missing = { ...same, path: "/this-page-does-not-exist" };
    expect(verdict({ ...missing, status: [404, 404] })).toEqual([]);
    expect(verdict({ ...missing, status: [404, 200] })[0]).toMatch(/expected 404/);
  });

  it("fails new errors on the head side only", () => {
    expect(verdict({ ...same, pageErrors: [1, 1], consoleErrors: [2, 2] })).toEqual([]);
    expect(verdict({ ...same, pageErrors: [0, 1] })).toEqual(["uncaught errors 0 / 1"]);
    expect(verdict({ ...same, consoleErrors: [1, 3] })).toEqual(["console errors 1 / 3"]);
  });
});

describe("visual-diff guard rails", () => {
  it("refuses a mistyped option", () => {
    expect(() => parseArgs(["--base", "a", "--head", "b", "--max-pixel", "5"])).toThrow(/Unknown option --max-pixel.*--mask/);
  });

  it("refuses an option with no value", () => {
    expect(() => parseArgs(["--base", "a", "--head"])).toThrow(/needs a value/);
  });

  it("refuses an empty page list", () => {
    expect(() => parseArgs(["--base", "a", "--head", "b", "--pages", " , ,"])).toThrow(/no pages/);
  });

  it("keeps passwords and queries out of reports", () => {
    expect(redact("http://user:secret@127.0.0.1:8081/path?token=x")).toBe("http://127.0.0.1:8081");
    expect(redact("nonsense")).toBe("(not a URL)");
  });
});
