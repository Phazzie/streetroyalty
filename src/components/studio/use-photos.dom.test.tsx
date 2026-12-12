import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BlankState } from "@/components/studio/use-blank";
import type { DesignState } from "@/components/studio/use-design";
import type { StudioStatus } from "@/components/studio/use-studio-status";

/** Printful's photo jobs answer only the person who asked, so every check carries the job's ticket. */

const api = vi.hoisted(() => ({
  getStudioConfig: vi.fn(async () => ({ photoMockups: true })),
  keepSpotFile: vi.fn(async () => ({ id: "file-1" })),
  photoMockup: vi.fn(),
  photoMockupStatus: vi.fn(),
}));

vi.mock("@/lib/studio/api", () => api);
vi.mock("@/components/studio/print-file", () => ({
  renderPrintFile: vi.fn(async () => "data:image/png;base64,AAAA"),
  renderPreview: vi.fn(async () => "data:image/png;base64,AAAA"),
}));

const { usePhotos } = await import("@/components/studio/use-photos");

afterEach(() => {
  vi.useRealTimers();
});

describe("checking on Printful's photos", () => {
  it("sends the job's ticket with every check, five seconds apart", async () => {
    vi.useFakeTimers();
    const pending = { taskId: "77", ticket: "t-77", status: "pending", photos: [] };
    api.photoMockup.mockResolvedValue(pending);
    api.photoMockupStatus
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ ...pending, status: "completed", photos: [{ placement: "front", url: "https://x/f.jpg" }] });
    const layers = [{ id: "t1", type: "text", text: "CROWN", x: 0.5, y: 0.5, scale: 1, rotation: 0 }];
    const { result } = renderHook(() =>
      usePhotos({
        design: { placement: "front", layers } as unknown as DesignState,
        blank: {
          product: { id: "tee-heavy", type: "tee" },
          variant: { id: "tee-heavy-black-m", colorHex: "#111" },
          variantId: "tee-heavy-black-m",
          area: undefined,
          areaFor: () => undefined,
        } as unknown as BlankState,
        status: { setNote: vi.fn(), flight: { current: vi.fn() }, failed: vi.fn() } as unknown as StudioStatus,
        spots: [{ placement: "front", layers }] as never,
        onShowPhoto: vi.fn(),
      }),
    );
    let shot: Promise<unknown> = Promise.resolve();
    act(() => {
      shot = result.current.shootPhotos();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4999);
    });
    expect(api.photoMockupStatus).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5001);
      await shot;
    });
    expect(api.photoMockupStatus.mock.calls).toEqual([
      [{ data: { taskId: "77", ticket: "t-77" } }],
      [{ data: { taskId: "77", ticket: "t-77" } }],
    ]);
    await expect(shot).resolves.toEqual([{ placement: "front", url: "https://x/f.jpg" }]);
  });
});
