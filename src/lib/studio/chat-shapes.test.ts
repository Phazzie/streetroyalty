import { describe, expect, it } from "vitest";
import type { DesignLayer } from "../pod/types.ts";
import { applyOps, briefLayer, type ChatOp } from "./chat.ts";

const STAR: DesignLayer = { id: "s", type: "shape", shape: "star", color: "#ff2d95", x: 0.5, y: 0.5, scale: 1, rotation: 0 };
const WORD: DesignLayer = { id: "w", type: "text", text: "SR", font: "Anton", color: "#ffffff", x: 0.5, y: 0.3, scale: 1, rotation: 0 };

const run = (layers: DesignLayer[], ops: ChatOp[]) =>
  applyOps({ placement: "front", spots: { front: layers }, selected: "" }, ops, {
    placements: ["front"],
    stamps: {},
    newId: (kind) => `${kind}-new`,
  });

describe("the design partner and shapes", () => {
  it("briefs a shape as art", () => {
    expect(briefLayer(STAR)).toEqual({ id: "s", x: 0.5, y: 0.5, scale: 1, rotation: 0, kind: "art" });
  });

  it("moves, sizes, restacks and removes a shape", () => {
    const nudged = run([STAR], [{ op: "nudge", layer: "s", dx: 0.1, turn: 15 }]).canvas.spots.front?.[0];
    expect(nudged).toMatchObject({ type: "shape", x: 0.6, rotation: 15 });
    expect(run([STAR], [{ op: "edit", layer: "s", scale: 2 }]).canvas.spots.front?.[0]).toMatchObject({ type: "shape", scale: 2 });
    expect(run([STAR, WORD], [{ op: "stack", layer: "s", to: "front" }]).canvas.spots.front?.map((layer) => layer.id)).toEqual(["w", "s"]);
    expect(run([STAR, WORD], [{ op: "remove", layer: "s" }]).canvas.spots.front).toEqual([WORD]);
  });

  it("leaves a shape's colour alone when asked to recolour it", () => {
    const out = run([STAR], [{ op: "edit", layer: "s", color: "#00ff00" }]).canvas.spots.front?.[0];
    expect(out).toEqual(STAR);
  });

  it("never moves a locked shape", () => {
    const locked = { ...STAR, locked: true };
    const { canvas, skipped } = run([locked], [{ op: "nudge", layer: "s", dx: 0.2 }]);
    expect(canvas.spots.front?.[0]).toEqual(locked);
    expect(skipped).toHaveLength(1);
  });
});
