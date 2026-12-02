import { describe, expect, it } from "vitest";
import type { DesignLayer } from "@/lib/pod/types";
import {
  canRedo,
  canUndo,
  createHistory,
  HISTORY_LIMIT,
  observeDesign,
  settleHistory,
  stepBack,
  stepForward,
  type Snapshot,
} from "./history";

const word = (text: string): DesignLayer => ({
  id: text,
  type: "text",
  text,
  font: "Archivo Black",
  color: "#fff",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
});

const snap = (...texts: string[]): Snapshot => ({ placement: "front", layers: texts.map(word), spotLayers: {} });

describe("the studio's undo memory", () => {
  it("records nothing until the designer has touched the piece", () => {
    const h = createHistory();
    expect(observeDesign(h, snap("a"))).toEqual({ opened: false, wait: false });
    expect(observeDesign(h, snap("a", "b"))).toEqual({ opened: false, wait: false });
    expect(canUndo(h)).toBe(false);
    expect(h.settled).toEqual(snap("a", "b"));
  });

  it("folds edits that land together into one step and closes it when they stop", () => {
    const h = createHistory();
    observeDesign(h, snap("a"));
    h.armed = true;
    expect(observeDesign(h, snap("a", "b"))).toEqual({ opened: true, wait: true });
    expect(observeDesign(h, snap("a", "b", "c"))).toEqual({ opened: false, wait: true });
    expect(canUndo(h)).toBe(true);
    expect(settleHistory(h)).toBe(true);
    expect(h.undo).toEqual([snap("a")]);
    expect(settleHistory(h)).toBe(false);
  });

  it("goes back and forward, and putting a design back is not itself an edit", () => {
    const h = createHistory();
    observeDesign(h, snap("a"));
    h.armed = true;
    observeDesign(h, snap("a", "b"));
    settleHistory(h);

    expect(stepBack(h)).toEqual(snap("a"));
    expect(h.restoring).toBe(true);
    expect(observeDesign(h, snap("a"))).toEqual({ opened: false, wait: false });
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(true);

    expect(stepForward(h)).toEqual(snap("a", "b"));
    observeDesign(h, snap("a", "b"));
    expect(canUndo(h)).toBe(true);
    expect(canRedo(h)).toBe(false);
  });

  it("forgets the steps forward once a new edit settles", () => {
    const h = createHistory();
    observeDesign(h, snap("a"));
    h.armed = true;
    observeDesign(h, snap("a", "b"));
    settleHistory(h);
    stepBack(h);
    observeDesign(h, snap("a"));
    observeDesign(h, snap("a", "z"));
    settleHistory(h);
    expect(canRedo(h)).toBe(false);
  });

  it("has nothing to give back when there is no step", () => {
    const h = createHistory();
    expect(stepBack(h)).toBeNull();
    expect(stepForward(h)).toBeNull();
    expect(h.restoring).toBe(false);
  });

  it(`remembers the last ${HISTORY_LIMIT} steps`, () => {
    const h = createHistory();
    observeDesign(h, snap("0"));
    h.armed = true;
    for (let step = 1; step <= HISTORY_LIMIT + 5; step += 1) {
      observeDesign(h, snap(String(step)));
      settleHistory(h);
    }
    expect(h.undo).toHaveLength(HISTORY_LIMIT);
    expect(h.undo[0]).toEqual(snap("5"));
  });
});
