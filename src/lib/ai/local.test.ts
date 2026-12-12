import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  filterByTerms,
  localLines,
  localPrintNote,
  parseLines,
  parsePrintNote,
  parseTerms,
  searchTerms,
} from "./local.ts";

describe("local lines and print notes", () => {
  it("keeps three short lines", () => {
    assert.equal(localLines("night bus").length, 3);
    assert.deepEqual(parseLines("1. CROWN\n- ON\n\"LATE\""), ["CROWN", "ON", "LATE"]);
  });

  it("gives sleeve, back, and front different print advice", () => {
    assert.match(localPrintNote("sleeve", "tee"), /Sleeve/);
    assert.match(localPrintNote("back", "hoodie"), /back/);
    assert.match(localPrintNote("front", "tee"), /poster/);
  });
});

describe("AI print advice", () => {
  /** A note of exactly `length` characters, one sentence that ends on its last character. */
  const exact = (length: number) => `${("Print it big" + " ink".repeat(80)).slice(0, length - 1)}.`;

  /** True when the note is whole, ends a sentence, or stops at a space and says so. */
  function endsCleanly(note: string, from: string): boolean {
    if (note === from) return true;
    if (note.endsWith("…")) return /\s/.test(from[note.length - 1] ?? "");
    return /[.!?]$/.test(note) && /\s/.test(from[note.length] ?? "");
  }

  it("keeps a note of 219 or 220 characters whole", () => {
    assert.equal(parsePrintNote(exact(219)), exact(219));
    assert.equal(parsePrintNote(exact(220)), exact(220));
    assert.equal(parsePrintNote(`"${exact(200)}"`), exact(200));
    assert.equal(parsePrintNote("short"), null);
  });

  it("stops a longer note at the last whole word when no sentence ends in time", () => {
    const note = parsePrintNote(exact(221)) ?? "";
    assert.ok(note.length <= 220);
    assert.ok(note.endsWith("…"));
    assert.ok(endsCleanly(note, exact(221)));
  });

  it("ends a 400-character note on its last full sentence", () => {
    const from = "Keep the type big. ".repeat(21).trim();
    assert.equal(from.length, 398);
    const note = parsePrintNote(from);
    assert.equal(note, "Keep the type big. ".repeat(11).trim());
  });

  it("stops a 300-character sentence with no full stop at a space", () => {
    const from = "night shift crew rolling deep ".repeat(10).trim();
    const note = parsePrintNote(from) ?? "";
    assert.ok(note.length <= 220);
    assert.ok(note.endsWith("…"));
    assert.ok(endsCleanly(note, from));
  });

  it("does not take a decimal point for the end of a sentence", () => {
    const from = `Use ${"ink ".repeat(18)}at 3.5 inches wide and ${"keep it bold ".repeat(12)}`.trim();
    const note = parsePrintNote(from) ?? "";
    assert.ok(endsCleanly(note, from));
    assert.ok(!note.endsWith("3."));
  });

  it("cuts a single 230-letter word at 219 and says so, the one time a word is cut", () => {
    assert.equal(parsePrintNote("a".repeat(230)), `${"a".repeat(219)}…`);
  });
});

describe("rack search", () => {
  it("matches any useful word and ignores tiny ones", () => {
    assert.deepEqual(searchTerms("a pink hoodie"), ["pink", "hoodie"]);
    const rack = [
      { title: "Night bus tee", productName: "Heavyweight Street Tee" },
      { title: "Lime hat", productName: "Dad Hat" },
    ];
    assert.equal(filterByTerms(rack, parseTerms("tee, hat"), (item) => `${item.title} ${item.productName}`).length, 2);
    assert.equal(filterByTerms(rack, ["missing"], (item) => item.title).length, 0);
  });
});
