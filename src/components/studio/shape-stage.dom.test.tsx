import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignLayer, PrintArea } from "@/lib/pod/types";
import { DesignStage } from "./design-stage";
import { ShapeGlyph } from "./shape-tools";

const AREA: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };
const STAR: DesignLayer = { id: "s", type: "shape", shape: "star", color: "#111111", x: 0.5, y: 0.5, scale: 1, rotation: 0 };

/** happy-dom has no layout or canvas: give every box a size and a canvas that takes any call. */
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  const ctx = new Proxy({}, { get: (_target, key) => (key === "measureText" ? () => ({ width: 60 }) : () => undefined), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
});

function stage(layers: DesignLayer[]) {
  const onPatch = vi.fn();
  const onSelect = vi.fn();
  render(
    <DesignStage
      layers={layers}
      selected=""
      area={AREA}
      colorHex="#141414"
      productType="T-Shirt"
      placement="front"
      view="flat"
      onSelect={onSelect}
      onPatch={onPatch}
    />,
  );
  return { onPatch, onSelect };
}

function drag(target: Element) {
  fireEvent.pointerDown(target, { pointerId: 1, clientX: 100, clientY: 100 });
  act(() => {
    window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 160, clientY: 140 }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 160, clientY: 140 }));
  });
}

describe("a shape on the stage", () => {
  it("is a button named for its shape, and moves when dragged", () => {
    const { onPatch } = stage([STAR]);
    drag(screen.getByRole("button", { name: "Shape: Star" }));
    expect(onPatch).toHaveBeenCalledWith("s", expect.objectContaining({ x: expect.any(Number) }));
  });

  it("is picked but never moved when locked", () => {
    const { onPatch, onSelect } = stage([{ ...STAR, locked: true }]);
    drag(screen.getByRole("button", { name: "Shape: Star, locked" }));
    expect(onSelect).toHaveBeenCalledWith("s");
    expect(onPatch).not.toHaveBeenCalled();
  });
});

describe("the shape glyph", () => {
  it("draws the shape in its ink over a bone edge, as a picture no one reads out", () => {
    const { container } = render(<ShapeGlyph layer={STAR} />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(svg?.style.color).toBe("#111111");
    const [edge, ink] = [...container.querySelectorAll("path")];
    expect(edge?.getAttribute("class")).toContain("stroke-paper");
    expect(ink?.getAttribute("fill")).toBe("currentColor");
    expect(ink?.getAttribute("d")).toBe(edge?.getAttribute("d"));
    expect(container.querySelector("img")).toBeNull();
  });
});
