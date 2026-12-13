import { describe, expect, it } from "vitest";
import type { DesignLayer } from "../pod/types.ts";
import { applyOps, briefLayer, cleanContext, parseOp, systemPrompt, turnPrompt } from "./chat.ts";

/** Words from Claude keep their line breaks, and an edit keeps how the lines sit. */

const block: DesignLayer = {
  id: "w",
  type: "text",
  text: "NO DAYS\nOFF",
  font: "Anton",
  color: "#ffffff",
  x: 0.5,
  y: 0.4,
  scale: 1,
  rotation: 0,
  align: "left",
  leading: 1.3,
};

describe("lines from Claude", () => {
  it("keeps line breaks in new and edited words, within six lines and 200 letters", () => {
    expect(parseOp({ op: "add_text", text: "NO DAYS\nOFF" })).toMatchObject({ text: "NO DAYS\nOFF" });
    expect(parseOp({ op: "edit", layer: "w", text: " NO DAYS \r\n\r\n OFF " })).toMatchObject({ text: "NO DAYS\nOFF" });
    const eight = parseOp({ op: "add_text", text: "1\n2\n3\n4\n5\n6\n7\n8" });
    expect(eight).toMatchObject({ text: "1\n2\n3\n4\n5\n6" });
    const long = parseOp({ op: "add_text", text: "x".repeat(260) });
    expect(long?.op === "add_text" ? long.text : "").toHaveLength(200);
    expect(parseOp({ op: "add_text", text: " \n " })).toBeNull();
  });

  it("keeps a layer's align and line spacing when Claude edits its words", () => {
    const { canvas } = applyOps(
      { placement: "front", spots: { front: [block] }, selected: "w" },
      [{ op: "edit", layer: "w", text: "NO DAYS\nOFF\nEVER", color: "#d6ff3c" }],
      { placements: ["front"], stamps: {}, newId: (kind) => `${kind}-1` },
    );
    expect(canvas.spots.front?.[0]).toMatchObject({ text: "NO DAYS\nOFF\nEVER", align: "left", leading: 1.3, color: "#d6ff3c" });
  });

  it("shows the model a two-line layer with its line break", () => {
    const context = cleanContext({
      blank: { id: "tee", name: "Tee", type: "T-Shirt" },
      spots: [{ placement: "front", title: "Front" }],
      layers: { front: [briefLayer(block)] },
    });
    expect(context?.layers.front?.[0]?.text).toBe("NO DAYS\nOFF");
    expect(turnPrompt(context!, "make it red")).toContain('"text":"NO DAYS\\nOFF"');
  });

  it("tells the model how lines work", () => {
    const prompt = systemPrompt();
    expect(prompt).toContain("Use \\n in text for a new line, up to 6 lines; arc bends one line only.");
    expect(prompt).toContain("Keep a layer's line breaks unless asked to change them.");
  });

  it("allows stitching on stitched spots", () => {
    const prompt = systemPrompt();
    expect(prompt).toMatch(/stitched spots/);
    expect(prompt).not.toContain("add embroidery,");
  });
});
