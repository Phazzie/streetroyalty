import { describe, expect, it } from "vitest";
import { isInline, MIN_TAP, parseArgs, smallTargets, TARGETS } from "./tap-targets.mjs";
import { DEFAULT_PAGES } from "./visual-diff.mjs";

/** One measured element, as the page reports it. */
function measured(overrides = {}) {
  return {
    text: "Shipping",
    w: 80,
    h: 20,
    tag: "A",
    display: "inline",
    parentTag: "LI",
    textLength: 8,
    parentTextLength: 8,
    ...overrides,
  };
}

describe("tap-targets arguments", () => {
  it("needs a base URL", () => {
    expect(() => parseArgs([])).toThrow(/base URL/);
  });

  it("defaults to the picture check's pages on a phone", () => {
    const args = parseArgs(["http://127.0.0.1:8230"]);
    expect(args).toMatchObject({ base: "http://127.0.0.1:8230", desktop: false, signUp: false });
    expect(args.paths).toEqual(DEFAULT_PAGES);
  });

  it("reads paths, a laptop viewport and a fresh account", () => {
    const args = parseArgs(["http://a", "/", "/rack", "--desktop", "--sign-up"]);
    expect(args).toMatchObject({
      base: "http://a",
      paths: ["/", "/rack"],
      desktop: true,
      signUp: true,
    });
  });

  it("refuses an option it does not know", () => {
    expect(() => parseArgs(["http://a", "--wide"])).toThrow(/Unknown option --wide/);
  });
});

describe("what counts as a tap target", () => {
  it("covers links, buttons, fields, summaries and labels for a field", () => {
    for (const part of [
      "a[href]",
      "button",
      '[role="button"]',
      "select",
      "textarea",
      "summary",
      "label[for]",
    ]) {
      expect(TARGETS).toContain(part);
    }
    expect(TARGETS).toContain('input:not([type="hidden"])');
  });
});

describe("inline links", () => {
  it("exempts a text link inside a longer sentence", () => {
    expect(isInline(measured({ parentTag: "P", textLength: 15, parentTextLength: 60 }))).toBe(true);
  });

  it("does not exempt a link that is its whole list item", () => {
    expect(isInline(measured())).toBe(false);
  });

  it("does not exempt a link only a few letters shorter than its parent", () => {
    expect(isInline(measured({ parentTag: "P", textLength: 15, parentTextLength: 25 }))).toBe(
      false,
    );
  });

  it("does not exempt a link drawn as a block or flex box", () => {
    expect(
      isInline(measured({ display: "inline-flex", parentTag: "P", parentTextLength: 80 })),
    ).toBe(false);
  });

  it("does not exempt a button, whatever its parent", () => {
    expect(isInline(measured({ tag: "BUTTON", parentTag: "P", parentTextLength: 80 }))).toBe(false);
  });

  it("does not exempt a link inside a div", () => {
    expect(isInline(measured({ parentTag: "DIV", parentTextLength: 80 }))).toBe(false);
  });
});

describe("small targets", () => {
  it("passes anything at least 44 both ways", () => {
    expect(MIN_TAP).toBe(44);
    expect(smallTargets([measured({ w: 44, h: 44 }), measured({ w: 300, h: 48 })])).toEqual([]);
  });

  it("reports a target short in either direction, rounded, with its inline flag", () => {
    const report = smallTargets([
      measured({ w: 150.4, h: 20.2 }),
      measured({ text: "×", tag: "BUTTON", w: 40, h: 44 }),
    ]);
    expect(report).toEqual([
      { text: "Shipping", tag: "A", w: 150, h: 20, inline: false },
      { text: "×", tag: "BUTTON", w: 40, h: 44, inline: false },
    ]);
  });

  it("keeps inline links in the report, marked, so a reader can see them", () => {
    const [only] = smallTargets([
      measured({ parentTag: "P", textLength: 12, parentTextLength: 70, h: 15 }),
    ]);
    expect(only).toMatchObject({ inline: true, h: 15 });
  });

  it("keeps a padded handle's flag, so the run lists it apart instead of failing on it", () => {
    const [only] = smallTargets([measured({ text: "Size guide", w: 62, h: 20, padded: true })]);
    expect(only).toMatchObject({ text: "Size guide", padded: true });
    expect(smallTargets([measured({ w: 62, h: 20 })])[0]).not.toHaveProperty("padded");
  });

  it("skips a label whose field is on screen: the field is measured on its own", () => {
    expect(
      smallTargets([
        measured({ tag: "LABEL", text: "Name", w: 322, h: 20, labelsVisibleField: true }),
      ]),
    ).toEqual([]);
  });

  it("measures a label that stands in for a hidden field", () => {
    const [only] = smallTargets([
      measured({ tag: "LABEL", text: "Find a piece", w: 90, h: 20, labelsVisibleField: false }),
    ]);
    expect(only).toMatchObject({ tag: "LABEL", h: 20 });
  });

  it("takes a different floor when asked", () => {
    expect(smallTargets([measured({ w: 48, h: 40 })], 40)).toEqual([]);
  });
});
