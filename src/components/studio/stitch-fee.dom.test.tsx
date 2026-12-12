import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Studio } from "@/components/studio/use-studio";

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
const { useStudioStatus } = await import("./use-studio-status.ts");
const { SaveBar } = await import("./save-bar.tsx");
const { KeepPanel } = await import("./studio-panels.tsx");

const WORDS = { id: "w1", type: "text" as const, text: "SR", font: "Archivo Black", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 };
const HAT = [
  { placement: "embroidery_front", layers: [WORDS] },
  { placement: "embroidery_back", layers: [WORDS] },
];
const TEE = [{ placement: "front", layers: [WORDS] }];

/** The Keep it panel and the phone's save bar over the real save and status hooks. */
function Studio({ spots }: { spots: typeof HAT }) {
  const status = useStudioStatus();
  const area = { placement: spots[0]!.placement, widthIn: 4, heightIn: 1.75, dpi: 150 };
  const keep = useSave({
    designId: "",
    design: {
      placement: spots[0]!.placement,
      layers: [WORDS],
      spotLayers: Object.fromEntries(spots.slice(1).map((spot) => [spot.placement, spot.layers])),
      setLayers: vi.fn(),
      setSelected: vi.fn(),
      setSpotLayers: vi.fn(),
      setPlacement: vi.fn(),
    },
    blank: {
      product: { id: "cap-dad", name: "Dad Hat", placements: spots.map((spot) => ({ placement: spot.placement, title: spot.placement })) },
      variant: { id: "7854", color: "Black" },
      chooseProduct: vi.fn(),
      areaFor: () => area,
    },
    status,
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
    verdict: "pass",
    printOverride: false,
    goTo: vi.fn(),
  } as unknown as Parameters<typeof useSave>[0]);
  const studio = {
    keep,
    status,
    photos: { photoReady: false, photoBusy: false, onPhotos: async () => undefined },
  } as unknown as Studio;
  return (
    <>
      <KeepPanel studio={studio} />
      <SaveBar studio={studio} />
    </>
  );
}

const bar = () => within(screen.getByRole("region", { name: "Save and publish" }));
const REFUSAL =
  "This piece is stitched. Printful charges $6.50 for each stitched spot's file, once per file. Tick the box to agree it comes out of what this piece earns, then publish.";

beforeEach(() => {
  api.savePiece.mockClear();
  api.publishPiece.mockClear();
});
afterEach(cleanup);

describe("the stitch file fee notice", () => {
  it("shows on a stitched piece with the rate and its stitched spots, outside the buttons a phone hides", () => {
    const { container } = render(<Studio spots={HAT} />);
    const notice = container.querySelector<HTMLElement>("[data-stitch-fee]")!;
    expect(notice.textContent).toContain("Printful charges $6.50 for each stitched spot's file, once per file. This piece has 2 stitched spots;");
    expect(notice.textContent).not.toMatch(/up to \$/);
    expect(notice.textContent).toContain("It comes out of what you earn from this piece, starting with the first sale, until it is covered.");
    expect(notice.closest(".hidden")).toBeNull();
    const tick = within(notice).getByRole("checkbox", { name: "Take $6.50 per new file from what this piece earns" });
    // The whole line is the tap target, at least 44px tall.
    expect(tick.closest("label")?.className).toMatch(/\bmin-h-11\b/);
  });

  it("isn't there on a printed piece", () => {
    const { container } = render(<Studio spots={TEE} />);
    expect(container.querySelector("[data-stitch-fee]")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("stops the bar's Publish until ticked: the refusal in the bar's note, the notice brought into view", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<Studio spots={HAT} />);
    await act(async () => fireEvent.click(bar().getByRole("button", { name: "Publish" })));
    expect(api.savePiece).not.toHaveBeenCalled();
    expect(screen.getByRole("region", { name: "Save and publish" }).querySelector("[data-save-bar-note]")?.textContent).toBe(REFUSAL);
    const tick = screen.getByRole("checkbox", { name: "Take $6.50 per new file from what this piece earns" });
    await waitFor(() => expect(scroll).toHaveBeenCalledWith({ block: "end", behavior: "smooth" }));
    expect(document.activeElement).toBe(tick);

    fireEvent.click(tick);
    await act(async () => fireEvent.click(bar().getByRole("button", { name: "Publish" })));
    expect(api.savePiece).toHaveBeenCalledTimes(1);
    expect(api.publishPiece).toHaveBeenCalledWith({ data: { designId: "design-1", stitchFeeCents: 1300 } });
  });
});
