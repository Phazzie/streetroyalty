import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateArt: vi.fn(),
  loadPixels: vi.fn(),
  knockout: vi.fn(),
  fitPng: vi.fn(),
}));

vi.mock("@/lib/ai/art", () => ({ generateArt: mocks.generateArt }));
vi.mock("@/lib/gfx/canvas", () => ({ loadPixels: mocks.loadPixels, fitPng: mocks.fitPng }));
vi.mock("@/lib/gfx/effects", () => ({ knockout: mocks.knockout }));

import { makePrintArt } from "./print-art";

describe("the studio's one door to AI art", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.loadPixels.mockResolvedValue("pixels");
    mocks.knockout.mockReturnValue("cut pixels");
    mocks.fitPng.mockReturnValue("data:image/png;base64,CUT");
  });

  it("asks once and hands back the picture with its backdrop cut away", async () => {
    mocks.generateArt.mockResolvedValue({ ok: true, image: "data:image/jpeg;base64,RAW", prompt: "p" });
    await expect(makePrintArt({ idea: "a panther in a crown", style: "ink" })).resolves.toEqual({
      ok: true,
      png: "data:image/png;base64,CUT",
    });
    expect(mocks.generateArt).toHaveBeenCalledOnce();
    expect(mocks.generateArt).toHaveBeenCalledWith({ data: { idea: "a panther in a crown", style: "ink" } });
    expect(mocks.loadPixels).toHaveBeenCalledWith("data:image/jpeg;base64,RAW", 1600);
    expect(mocks.knockout).toHaveBeenCalledWith("pixels");
    expect(mocks.fitPng).toHaveBeenCalledWith("cut pixels");
  });

  it("says why when no picture came back, and draws nothing", async () => {
    mocks.generateArt.mockResolvedValue({ ok: false, kind: "limit" });
    await expect(makePrintArt({ idea: "x", style: "ink" })).resolves.toEqual({ ok: false, kind: "limit" });
    expect(mocks.loadPixels).not.toHaveBeenCalled();
  });

  it("lets a refusal from the server through, so the screen can ask the visitor to sign in", async () => {
    mocks.generateArt.mockRejectedValue(new Error("Unauthorized"));
    await expect(makePrintArt({ idea: "x", style: "ink" })).rejects.toThrow("Unauthorized");
  });
});
