import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encodeQr, inlineMark, markRect, qrPngDataUrl } from "./index.ts";

// The PNG download and the SVG download, with the browser's picture and canvas faked.

const LINK = "https://shop.example.com/rack/paid-in-full?via=tag";

/** Pictures load at once, at 300 by 150, except the ones named in `broken`. */
function fakeImages(broken: string[] = []) {
  const loaded: string[] = [];
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 300;
      naturalHeight = 150;
      crossOrigin = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(value: string) {
        loaded.push(value.startsWith("data:image/svg+xml;charset") ? "code" : value);
        queueMicrotask(() => (broken.includes(value) ? this.onerror?.() : this.onload?.()));
      }
    },
  );
  return loaded;
}

function fakeCanvas() {
  const draws: unknown[][] = [];
  const context = { drawImage: (...args: unknown[]) => draws.push(args.slice(1)) };
  const original = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string) =>
    tag === "canvas"
      ? ({ width: 0, height: 0, getContext: () => context, toDataURL: () => "data:image/png;base64,AA" } as never)
      : original(tag),
  );
  return draws;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("qrPngDataUrl", () => {
  const matrix = encodeQr(LINK);

  it("draws the code with its tile bare, then the mark on top, inside the tile", async () => {
    const loaded = fakeImages();
    const draws = fakeCanvas();
    const png = await qrPngDataUrl(matrix, 1600, {
      mark: { href: "/chey/chy-eye.svg", ground: "#4a0d1a", inset: 0.1 },
    });
    expect(png).toBe("data:image/png;base64,AA");
    expect(loaded).toEqual(["code", "/chey/chy-eye.svg"]);
    expect(draws).toHaveLength(2);
    expect(draws[0]).toEqual([0, 0, 1600, 1600]);
    const tile = markRect(matrix, 1600)!;
    const [x, y, width, height] = draws[1] as number[];
    // 300 by 150, fitted in the tile a tenth in from its edge.
    expect(width).toBeCloseTo(tile.width * 0.8, 6);
    expect(height).toBeCloseTo(tile.width * 0.4, 6);
    expect(x).toBeCloseTo(tile.x + tile.width * 0.1, 6);
    expect(y + height / 2).toBeCloseTo(tile.y + tile.height / 2, 6);
  });

  it("leaves the tile plain when the mark fails or is not trusted, and still makes the picture", async () => {
    for (const href of ["/broken.svg", "https://evil.example/x.png"]) {
      const loaded = fakeImages(["/broken.svg"]);
      const draws = fakeCanvas();
      await expect(qrPngDataUrl(matrix, 800, { mark: { href } })).resolves.toBe("data:image/png;base64,AA");
      expect(draws).toHaveLength(1);
      expect(loaded.includes("https://evil.example/x.png")).toBe(false);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});

describe("inlineMark", () => {
  const answer = (body: string, type: string, ok = true) =>
    vi.fn(async () => ({ ok, blob: async () => new Blob([body], { type }) }));

  beforeEach(() => vi.unstubAllGlobals());

  it("reads a path on this site into a data URL, dropping any type parameters", async () => {
    const fetch = answer("<svg/>", "image/svg+xml; charset=utf-8");
    vi.stubGlobal("fetch", fetch);
    expect(await inlineMark("/chey/chy-eye.svg")).toBe(`data:image/svg+xml;base64,${btoa("<svg/>")}`);
    expect(fetch).toHaveBeenCalledWith("/chey/chy-eye.svg");
  });

  it("passes a data URL through, and gives up on a bad answer or one it cannot trust", async () => {
    vi.stubGlobal("fetch", vi.fn());
    expect(await inlineMark("data:image/png;base64,AA")).toBe("data:image/png;base64,AA");
    vi.stubGlobal("fetch", answer("gone", "text/plain", false));
    expect(await inlineMark("/missing.svg")).toBeUndefined();
    vi.stubGlobal("fetch", answer("<b>hi</b>", "text/html"));
    expect(await inlineMark("/page")).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))));
    expect(await inlineMark("/chey/chy-eye.svg")).toBeUndefined();
    vi.stubGlobal("fetch", vi.fn());
    expect(await inlineMark("https://evil.example/x.png")).toBeUndefined();
  });
});
