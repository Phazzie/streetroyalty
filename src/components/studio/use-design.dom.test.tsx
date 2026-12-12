import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTLE_MS } from "@/lib/studio/history";
import { STARTER_LAYER, useDesign } from "./use-design";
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

  it("opens a fresh piece on YOUR NAME", () => {
    const { result } = renderHook(useBareStudio);
    expect(result.current.design.layers).toEqual([{ ...STARTER_LAYER, text: "YOUR NAME" }]);
  });

  it("puts the designer's name on the starter before any touch, and that is no undo step", () => {
    const { result } = renderHook(useBareStudio);
    let named = false;
    act(() => {
      named = result.current.design.nameStarter("MOTH & RUST");
    });
    expect(named).toBe(true);
    expect(result.current.design.layers).toEqual([{ ...STARTER_LAYER, text: "MOTH & RUST" }]);
    act(() => vi.advanceTimersByTime(SETTLE_MS + 10));
    expect(result.current.design.canUndo).toBe(false);
    // Once only: the starter no longer reads as it opened.
    act(() => {
      named = result.current.design.nameStarter("SOMEONE ELSE");
    });
    expect(named).toBe(false);
    expect(result.current.design.layers[0]).toMatchObject({ text: "MOTH & RUST" });
  });

  it("never names the starter once the designer has touched the piece", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.design.arm());
    act(() => result.current.design.patchAnywhere("tagline", { x: 0.2 }));
    act(() => {
      result.current.design.nameStarter("MOTH & RUST");
    });
    expect(result.current.design.layers[0]).toMatchObject({ text: "YOUR NAME", x: 0.2 });
  });

  it("never names the starter after an edit, even one made before the first touch", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.design.patchAnywhere("tagline", { text: "MINE" }));
    act(() => {
      result.current.design.nameStarter("MOTH & RUST");
    });
    expect(result.current.design.layers[0]).toMatchObject({ text: "MINE" });
  });

  it("never names the starter once the layers were replaced, by a landed look or a loaded design", () => {
    const { result } = renderHook(useBareStudio);
    const loaded = { ...STARTER_LAYER, id: "saved", text: "SAVED" };
    act(() => result.current.design.setLayers([loaded]));
    act(() => {
      result.current.design.nameStarter("MOTH & RUST");
    });
    expect(result.current.design.layers).toEqual([loaded]);
  });

  it("never names the starter when another spot already has art", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.design.setSpotLayers({ back: [{ ...STARTER_LAYER, id: "b" }] }));
    act(() => {
      result.current.design.nameStarter("MOTH & RUST");
    });
    expect(result.current.design.layers[0]).toMatchObject({ text: "YOUR NAME" });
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

  it("puts a late result on a layer that moved under another spot", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.design.switchSpot("back"));
    act(() => result.current.design.patchAnywhere("tagline", { x: 0.2 }));
    expect(result.current.design.spotLayers.front?.[0]).toMatchObject({ id: "tagline", x: 0.2 });
    act(() => result.current.design.switchSpot("front"));
    expect(result.current.design.layers[0]).toMatchObject({ id: "tagline", x: 0.2 });
  });

  it("keeps a print effect's starting picture in step with undo and redo", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.actions.addArt("data:upload", "data:upload"));
    act(() => vi.advanceTimersByTime(SETTLE_MS + 10));
    const id = result.current.design.active?.id ?? "";
    const base = () => {
      const layer = result.current.design.layers.find((item) => item.id === id);
      return layer && layer.type === "image" ? result.current.design.baseFor(layer) : null;
    };
    expect(base()).toBe("data:upload");

    // A clean-up: its picture is the new start.
    act(() => {
      result.current.design.setBase(id, "data:clean", "data:clean");
      result.current.design.patchAnywhere(id, { src: "data:clean" });
    });
    act(() => vi.advanceTimersByTime(SETTLE_MS + 10));
    expect(base()).toBe("data:clean");

    // Undo brings back the upload and its own start; redo the clean-up's.
    act(() => result.current.design.undo());
    expect(base()).toBe("data:upload");
    act(() => result.current.design.redo());
    expect(base()).toBe("data:clean");
  });

  it("keeps two layers' starting pictures apart when they show the same picture", () => {
    const { result } = renderHook(useBareStudio);
    act(() => result.current.actions.addArt("data:a", "data:a"));
    const first = result.current.design.active?.id ?? "";
    act(() => result.current.actions.addArt("data:b", "data:b"));
    const second = result.current.design.active?.id ?? "";
    act(() => {
      result.current.design.setBase(first, "data:ink", "data:a");
      result.current.design.setBase(second, "data:ink", "data:b");
    });
    expect(result.current.design.baseFor({ id: first, src: "data:ink" })).toBe("data:a");
    expect(result.current.design.baseFor({ id: second, src: "data:ink" })).toBe("data:b");
    act(() => result.current.actions.duplicate(first));
    const copy = result.current.design.active?.id ?? "";
    expect(result.current.design.baseFor({ id: copy, src: "data:ink" })).toBe("data:a");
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
