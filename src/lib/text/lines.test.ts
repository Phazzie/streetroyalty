import { describe, expect, it } from "vitest";
import {
  blockLineOffsets,
  clampLeading,
  cleanWords,
  DEFAULT_LEADING,
  MAX_LINES,
  MAX_TEXT_LETTERS,
  oneLine,
  textFx,
  textLines,
  typedWords,
} from "./layout.ts";

/** Words over several lines: one set of rules every renderer and check reads. */

describe("textLines and cleanWords", () => {
  it("keeps line breaks and drops what is not words", () => {
    expect(textLines("NO DAYS\nOFF")).toEqual(["NO DAYS", "OFF"]);
    expect(cleanWords("NO DAYS\r\nOFF")).toBe("NO DAYS\nOFF");
    expect(cleanWords("  a  \n\n b ")).toBe("a\nb");
    // Tabs become a space, inner spaces stay as typed.
    expect(textLines("a\tb   c")).toEqual(["a b   c"]);
  });

  it("keeps the first six lines", () => {
    const eight = Array.from({ length: 8 }, (_, index) => `L${index + 1}`).join("\n");
    expect(MAX_LINES).toBe(6);
    expect(textLines(eight)).toEqual(["L1", "L2", "L3", "L4", "L5", "L6"]);
  });

  it("cuts the block at 200 letters, line breaks not counted, by code point", () => {
    expect(MAX_TEXT_LETTERS).toBe(200);
    expect(cleanWords("x".repeat(260))).toHaveLength(200);
    const two = textLines(`${"a".repeat(150)}\n${"b".repeat(110)}`);
    expect(two[0]).toHaveLength(150);
    expect(two[1]).toHaveLength(50);
    const crowns = textLines("👑".repeat(210));
    expect([...(crowns[0] ?? "")]).toHaveLength(200);
  });

  it("never throws, whatever it is given", () => {
    for (const junk of [null, undefined, 7, {}, [], { text: "x" }, Symbol.for("x")]) {
      expect(() => textLines(junk)).not.toThrow();
    }
    expect(textLines(null)).toEqual([]);
    expect(textLines(undefined)).toEqual([]);
    expect(textLines(42)).toEqual(["42"]);
    expect(cleanWords(null)).toBe("");
  });

  it("says several lines as one, for lists and messages", () => {
    expect(oneLine("A\nB")).toBe("A / B");
    expect(oneLine("SOLO")).toBe("SOLO");
  });
});

describe("typedWords, what the field keeps while typing", () => {
  it("keeps spaces and empty lines as typed, up to six lines and 200 letters", () => {
    expect(typedWords("NO DAYS\n")).toBe("NO DAYS\n");
    expect(typedWords("a \n\n b")).toBe("a \n\n b");
    expect(typedWords("1\n2\n3\n4\n5\n6\n7")).toBe("1\n2\n3\n4\n5\n6");
    expect(typedWords(`${"a".repeat(150)}\n${"b".repeat(80)}`)).toBe(`${"a".repeat(150)}\n${"b".repeat(50)}`);
  });
});

describe("line spacing", () => {
  it("defaults to 1.05 and stays between 0.8 and 1.6", () => {
    expect(DEFAULT_LEADING).toBe(1.05);
    expect(clampLeading(undefined)).toBe(1.05);
    expect(clampLeading("x")).toBe(1.05);
    expect(clampLeading(0.2)).toBe(0.8);
    expect(clampLeading(9)).toBe(1.6);
    expect(clampLeading(1.3)).toBe(1.3);
  });

  it("puts each line's centre round the block's middle, a leading apart", () => {
    expect(blockLineOffsets(1, 1.05)).toEqual([0]);
    expect(blockLineOffsets(2, 1)).toEqual([-0.5, 0.5]);
    expect(blockLineOffsets(3, 1.2).map((value) => Math.round(value * 100) / 100)).toEqual([-1.2, 0, 1.2]);
  });
});

describe("textFx", () => {
  it("bends one line only, and never loses the stored bend", () => {
    expect(textFx({ text: "SOLO", arc: -38 }).arc).toBe(-38);
    expect(textFx({ text: "NO DAYS\nOFF", arc: -38 }).arc).toBe(0);
    // An empty line under the words is not a second line.
    expect(textFx({ text: "SOLO\n", arc: 20, tracking: 0.1 })).toEqual({ arc: 20, outline: false, tracking: 0.1 });
    expect(textFx({ text: "A\nB", arc: 20, tracking: 0.1, outline: true })).toEqual({ arc: 0, outline: true, tracking: 0.1 });
  });
});
