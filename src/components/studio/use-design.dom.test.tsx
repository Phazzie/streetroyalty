import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_MS } from "@/lib/studio/history";
import { useDesign } from "./use-design";
import { useLayerActions } from "./use-layer-actions";

/**
 * The design and its layer actions with no screen at all, the way a phone layout or an
 * agent would hold them.
 */

const area = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };

function useBareStudio() {
  const design = useDesign();
  const actions = useLayerActions({ design, area, factsFor: () => undefined, onNote: () => {} });
  return { design, actions };
}

describe("a design held without a screen", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens on the starter line, picked", () => {
    const { result } = renderHook(useBareStudio);
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual(["tagline"]);
    expect(result.current.design.active?.id).toBe("tagline");
    expect(result.current.design.canUndo).toBe(false);
  });

  it("adds words as one undo step and takes them back", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.actions.addText());
    expect(result.current.design.layers).toHaveLength(2);
    expect(result.current.design.active?.type).toBe("text");
    act(() => vi.advanceTimersByTime(SETTLE_MS + 10));
    expect(result.current.design.canUndo).toBe(true);

    act(() => result.current.design.undo());
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual(["tagline"]);
    expect(result.current.design.selected).toBe("");
    expect(result.current.design.canRedo).toBe(true);

    act(() => result.current.design.redo());
    expect(result.current.design.layers).toHaveLength(2);
  });

  it("keeps each spot's art apart when the spot changes", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.design.switchSpot("back"));
    expect(result.current.design.placement).toBe("back");
    expect(result.current.design.layers).toEqual([]);
    expect(result.current.design.spotLayers.front?.map((layer) => layer.id)).toEqual(["tagline"]);
    act(() => result.current.design.switchSpot("front"));
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual(["tagline"]);
    expect(result.current.design.spotLayers).toEqual({});
  });

  it("copies, restacks, lines up and drops the picked layer", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.actions.duplicate("tagline"));
    const copyId = result.current.design.selected;
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual(["tagline", copyId]);
    act(() => result.current.actions.restack(copyId, false));
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual([copyId, "tagline"]);
    act(() => result.current.actions.align("centre"));
    expect(result.current.design.active?.x).toBe(0.5);
    act(() => result.current.actions.drop(copyId));
    expect(result.current.design.layers.map((layer) => layer.id)).toEqual(["tagline"]);
    expect(result.current.design.selected).toBe("");
  });

  it("stops at eight layers", () => {
    const { result } = renderHook(useBareStudio);
    for (let count = 0; count < 10; count += 1) act(() => result.current.actions.addText());
    expect(result.current.design.layers).toHaveLength(8);
    expect(result.current.actions.atLayerLimit).toBe(true);
  });
});
