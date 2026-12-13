import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DpiDemo } from "./dpi-demo.tsx";

const originalFonts = Object.getOwnPropertyDescriptor(document, "fonts");

function stubCanvas() {
  const fillText = vi.fn();
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textBaseline: "",
    imageSmoothingEnabled: false,
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText,
    clearRect: vi.fn(),
    drawImage: vi.fn(),
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  return fillText;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  if (originalFonts) Object.defineProperty(document, "fonts", originalFonts);
  else Reflect.deleteProperty(document, "fonts");
});

describe("the print sharpness demo", () => {
  it("draws again once the web fonts are ready", async () => {
    const fillText = stubCanvas();
    let resolveFonts: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, "fonts", { configurable: true, value: { ready } });
    render(<DpiDemo />);
    const first = fillText.mock.calls.length;
    expect(first).toBeGreaterThan(0);
    resolveFonts();
    await waitFor(() => expect(fillText.mock.calls.length).toBeGreaterThan(first));
  });

  it("still draws when the browser has no font loader", () => {
    const fillText = stubCanvas();
    Object.defineProperty(document, "fonts", { configurable: true, value: undefined });
    expect(() => render(<DpiDemo />)).not.toThrow();
    expect(fillText.mock.calls.length).toBeGreaterThan(0);
  });
});
