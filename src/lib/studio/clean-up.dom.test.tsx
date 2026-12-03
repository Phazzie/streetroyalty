import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Pixels } from "@/lib/gfx/effects";
import type { CleanPlan, CleanStep } from "./cleanup-rules.ts";

/**
 * The studio's side of "Clean it up", with the canvas and the server stubbed: a crop is
 * made even when nothing paid follows it, and a picture too small for the steps after an
 * upscale is enlarged, or padded when enlarging would make it too long to send.
 */

const mocks = vi.hoisted(() => ({ lookAtArt: vi.fn(), cleanUpArt: vi.fn(), cleanUpArtPart: vi.fn() }));

/** A stub picture's size lives in its source: "png:WxH". */
const sizeOf = (src: string) => {
  const match = /(\d+)x(\d+)/.exec(src);
  return match ? { width: Number(match[1]), height: Number(match[2]) } : { width: 1000, height: 1000 };
};
const blank = (width: number, height: number, opaque = false): Pixels => ({
  data: new Uint8ClampedArray(width * height * 4).fill(opaque ? 255 : 0),
  width,
  height,
});

vi.mock("./cleanup-api.ts", () => mocks);
vi.mock("@/lib/images", () => ({ compressDataUrl: async (src: string) => src }));
vi.mock("@/lib/gfx/canvas", () => ({
  naturalSize: async (src: string) => sizeOf(src),
  loadPixels: async (src: string, edge: number) => {
    const { width, height } = sizeOf(src);
    const scale = Math.min(1, edge / Math.max(width, height));
    const out = blank(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)), src.startsWith("opaque"));
    // "margin:": an opaque square in the middle fifth to four-fifths, see-through around it.
    if (src.startsWith("margin")) {
      for (let y = 0; y < out.height; y += 1) {
        for (let x = 0; x < out.width; x += 1) {
          const inside = x >= out.width * 0.2 && x < out.width * 0.8 && y >= out.height * 0.2 && y < out.height * 0.8;
          if (inside) out.data.fill(255, (y * out.width + x) * 4, (y * out.width + x) * 4 + 4);
        }
      }
    }
    return out;
  },
  scalePixels: (pixels: Pixels, scale: number) =>
    blank(Math.round(pixels.width * scale), Math.round(pixels.height * scale), pixels.data[3] === 255),
  fitPng: (pixels: Pixels) => `png:${pixels.width}x${pixels.height}`,
  pixelsToJpeg: (pixels: Pixels) => `jpg:${pixels.width}x${pixels.height}`,
  drawAt: async () => blank(10, 10),
}));

const { cleanUpLayer } = await import("./clean-up.ts");

const plan = (over: Partial<CleanPlan>): CleanPlan => ({ path: "flat", cut: true, say: "", famous: "", by: "claude", ...over });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cleanUpArt.mockImplementation(async ({ data }: { data: { image: string; steps: CleanStep[] } }) => ({
    ok: true,
    image: "png:2000x2000",
    parts: null,
    steps: data.steps,
    microUsd: 1000,
  }));
});

describe("Claude's crop", () => {
  it("is made even when nothing paid follows it", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({ path: "keep", crop: [0.25, 0.25, 0.75, 0.75] }), steps: [] });
    const done = await cleanUpLayer("png:2400x1800");
    expect(done).toMatchObject({ ok: true, src: "png:1200x900", steps: [], microUsd: 0, width: 1200, height: 900 });
    expect(mocks.cleanUpArt).not.toHaveBeenCalled();
  });

  it("decides the steps from the cropped size, so a small part of a big photo is enlarged", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({ path: "photo", cut: false, crop: [0.25, 0.25, 0.75, 0.75] }), steps: [] });
    const done = await cleanUpLayer("png:2400x1800");
    // The stub pictures are see-through, so the enlarged part is cut again after.
    const steps = ["crispUpscale", "removeBackground"];
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "png:707x530", steps } });
    expect(done).toMatchObject({ ok: true, steps });
  });
});

describe("the cut with a crop", () => {
  it("stands for an opaque logo inside a see-through margin", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({ cut: true, crop: [0.2, 0.2, 0.8, 0.8] }), steps: ["vectorize"] });
    const done = await cleanUpLayer("margin:1000x1000");
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "png:600x600", steps: ["removeBackground", "vectorize"] } });
    expect(done).toMatchObject({ ok: true, plan: { cut: true } });
  });

  it("is dropped when the part kept is already see-through all round", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({ cut: true, crop: [0.1, 0.1, 0.9, 0.9] }), steps: ["vectorize"] });
    const done = await cleanUpLayer("margin:1000x1000");
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "png:800x800", steps: ["vectorize"] } });
    expect(done).toMatchObject({ ok: true, plan: { cut: false } });
  });
});

describe("a picture too small for the steps after an upscale", () => {
  const chain: CleanStep[] = ["crispUpscale", "removeBackground", "vectorize"];

  it("is enlarged so the upscale comes back at least 256 pixels on its short side", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({}), steps: chain });
    await cleanUpLayer("png:400x40");
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "png:640x64", steps: chain } });
  });

  it("is padded when enlarging would make it too long to send", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({}), steps: chain });
    await cleanUpLayer("png:2000x20");
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "png:1024x64", steps: chain } });
  });

  it("is not enlarged when it is already big enough, only fitted to the send size", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({ path: "photo", cut: true }), steps: ["crispUpscale", "removeBackground"] });
    await cleanUpLayer("png:900x600");
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "png:750x500", steps: ["crispUpscale", "removeBackground"] } });
  });

  it("sends an opaque photo as JPEG from the prepared pixels, border included", async () => {
    mocks.lookAtArt.mockResolvedValue({ ok: true, plan: plan({ path: "photo", cut: true }), steps: ["removeBackground"] });
    await cleanUpLayer("opaque:2000x100");
    expect(mocks.cleanUpArt).toHaveBeenCalledWith({ data: { image: "jpg:2048x256", steps: ["removeBackground"] } });
  });
});
