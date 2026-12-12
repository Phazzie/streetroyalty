import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignIssue } from "@/lib/studio/design-check";
import { createSingleFlight } from "@/lib/ui/single-flight";

const api = vi.hoisted(() => ({
  savePiece: vi.fn(async () => ({ id: "design-1", status: "draft", warnings: [] })),
  publishPiece: vi.fn(async () => ({ id: "design-1" })),
}));
vi.mock("@/lib/studio/api", () => ({
  myCollections: async () => [],
  myDesign: async () => {
    throw new Error("no design");
  },
  savePiece: api.savePiece,
  publishPiece: api.publishPiece,
  cartAdd: async () => undefined,
  addCollection: async () => ({ id: "c", name: "Capsules", count: 0 }),
  keepSpotFile: async () => ({ id: "file-1" }),
}));
vi.mock("@/components/studio/print-file", () => ({ renderPrintFile: async () => "data:image/png;base64,PRINT" }));

const { useSave } = await import("./use-save.ts");
type SaveArgs = Parameters<typeof useSave>[0];

const CLASH: DesignIssue = {
  id: "clash:back:label_outside",
  kind: "clash",
  level: "fail",
  spot: "label_outside",
  title: "Can't print both",
  say: "Printful prints the Back or the Outside label, not both on one piece.",
  by: "rules",
};
const WORDS = { id: "w1", type: "text" as const, text: "NO SLEEP", font: "Archivo Black", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 };

/** useSave with just enough of the studio around it to publish. */
function saveHook(issues: DesignIssue[], spots: { placement: string; layers: unknown[] }[] = [{ placement: "front", layers: [WORDS] }]) {
  const setNote = vi.fn();
  const area = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };
  const args = {
    designId: "",
    design: { placement: "front", layers: [WORDS], spotLayers: {}, setLayers: vi.fn(), setSelected: vi.fn(), setSpotLayers: vi.fn(), setPlacement: vi.fn() },
    blank: {
      product: { id: "tee-heavy", name: "Heavyweight Tee", placements: [{ placement: "front", title: "Front" }] },
      variant: { id: "15115", color: "Black" },
      chooseProduct: vi.fn(),
      areaFor: () => area,
    },
    status: { setNote, setBusy: vi.fn(), setNeedSignIn: vi.fn(), flight: { current: createSingleFlight() }, failed: vi.fn() },
    photos: {
      setMockupUrl: vi.fn(),
      mockupStamp: { current: "" },
      bestMockup: () => "data:image/svg+xml,drawn",
      photosCurrent: false,
      photoReady: false,
      shootPhotos: vi.fn(),
      drawMockup: vi.fn(async () => "data:image/svg+xml,drawn"),
    },
    spots,
    verdict: "fail" as const,
    printOverride: true,
    issues,
    goTo: vi.fn(),
  } as unknown as SaveArgs;
  const hook = renderHook((props: { spots: typeof spots }) => useSave({ ...args, spots: props.spots } as SaveArgs), {
    initialProps: { spots },
  });
  return { ...hook, setNote };
}

describe("publishing with the tick on", () => {
  beforeEach(() => {
    api.savePiece.mockClear();
    api.publishPiece.mockClear();
  });

  it("still won't publish over a clash, and says why", async () => {
    const { result, setNote } = saveHook([CLASH]);
    await act(async () => result.current.onPublish());
    expect(api.savePiece).not.toHaveBeenCalled();
    expect(api.publishPiece).not.toHaveBeenCalled();
    expect(setNote).toHaveBeenLastCalledWith(`${CLASH.say} Clear one to publish.`);
  });

  it("publishes over a fail the designer may override", async () => {
    const { result } = saveHook([{ ...CLASH, id: "contrast:front:w1", kind: "contrast" }]);
    await act(async () => result.current.onPublish());
    expect(api.savePiece).toHaveBeenCalledTimes(1);
    expect(api.publishPiece).toHaveBeenCalledWith({ data: { designId: "design-1" } });
  });
});

describe("publishing a stitched piece", () => {
  const FRONT = { placement: "embroidery_front", layers: [WORDS] };
  const BACK = { placement: "embroidery_back", layers: [WORDS] };

  beforeEach(() => {
    api.savePiece.mockClear();
    api.publishPiece.mockClear();
  });

  it("quotes $6.50 a stitched spot, and nothing on a printed piece", () => {
    expect(saveHook([]).result.current.stitchFeeCents).toBe(0);
    expect(saveHook([], [FRONT, BACK]).result.current.stitchFeeCents).toBe(1300);
  });

  it("stops before saving until the fee is ticked, and says why", async () => {
    const { result, setNote } = saveHook([], [FRONT]);
    await act(async () => result.current.onPublish());
    expect(api.savePiece).not.toHaveBeenCalled();
    expect(setNote).toHaveBeenLastCalledWith(
      "This piece is stitched. Printful charges a one-time stitch file fee of up to $6.50. Tick the box to agree it comes out of what this piece earns, then publish.",
    );
  });

  it("sends the amount ticked, and asks again once a stitched spot is added", async () => {
    const { result, rerender, setNote } = saveHook([], [FRONT]);
    act(() => result.current.setAgreedFeeCents(650));
    await act(async () => result.current.onPublish());
    expect(api.publishPiece).toHaveBeenCalledWith({ data: { designId: "design-1", stitchFeeCents: 650 } });

    rerender({ spots: [FRONT, BACK] });
    api.savePiece.mockClear();
    await act(async () => result.current.onPublish());
    expect(api.savePiece).not.toHaveBeenCalled();
    expect(setNote).toHaveBeenLastCalledWith(expect.stringContaining("up to $13 ($6.50 for each of its 2 stitched spots)"));
  });
});
