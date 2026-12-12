import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignLayer, PrintArea } from "@/lib/pod/types";
import { createSandboxProvider } from "@/lib/pod/sandbox";
import { SETTLE_MS } from "@/lib/studio/history";

/** The layer controls: the inspector's look toggles, the list's lock, hide and Alt-arrow reorder, and the stage's lock. */

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => async () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

const sent = vi.hoisted(() => ({ saves: [] as unknown[], files: 0 }));

// Print files are drawn by the browser suite; here each one is a stand-in.
vi.mock("@/components/studio/print-file", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./print-file")>()),
  renderPrintFile: async () => "data:image/png;base64,AAAA",
}));

vi.mock("@/lib/studio/pieces-api", () => ({ allPieces: async () => ({ shelves: [], count: 0 }) }));

vi.mock("@/lib/ai/api", () => ({ suggestLines: async () => [] }));

vi.mock("@/lib/studio/api", () => {
  const sandbox = createSandboxProvider(new Map(), 2);
  return {
    listCatalog: async () => sandbox.listProducts({ offset: 0, limit: 24 }),
    getCatalogProduct: async ({ data }: { data: { productId: string } }) => sandbox.getProduct(data.productId),
    myCollections: async () => [],
    myDesign: async () => {
      throw new Error("no design");
    },
    savePiece: async ({ data }: { data: unknown }) => {
      sent.saves.push(data);
      return { id: "design-1" };
    },
    publishPiece: async () => ({ id: "design-1" }),
    cartAdd: async () => undefined,
    addCollection: async () => ({ id: "c", name: "Capsules", count: 0 }),
    getStudioConfig: async () => ({ podMode: "sandbox", photoMockups: false }),
    keepSpotFile: async () => {
      sent.files += 1;
      return { id: "file-1" };
    },
    photoMockup: async () => ({ taskId: "1", status: "completed", photos: [] }),
    photoMockupStatus: async () => ({ taskId: "1", status: "completed", photos: [] }),
  };
});

import { DesignStage } from "./design-stage";
import { Editor } from "./editor";
import { LayerInspector } from "./layer-inspector";

const AREA: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };

const word = (id: string, extra: Partial<DesignLayer> = {}): DesignLayer =>
  ({
    id,
    type: "text",
    text: id.toUpperCase(),
    font: "Archivo Black",
    color: "#ffffff",
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    ...extra,
  }) as DesignLayer;

function inspector(layer: DesignLayer) {
  const onPatch = vi.fn();
  render(
    <LayerInspector
      layer={layer}
      area={AREA}
      onPatch={onPatch}
      onAlign={() => undefined}
      onDuplicate={() => undefined}
      onDrop={() => undefined}
      full={false}
    />,
  );
  return onPatch;
}

describe("the inspector's look controls", () => {
  it("sets opacity from the slider and its number, and full comes off the layer", () => {
    const onPatch = inspector(word("a", { opacity: 0.6 }));
    const slider = screen.getByLabelText("Opacity") as HTMLInputElement;
    expect(slider.min).toBe("0.25");
    expect(slider.value).toBe("0.6");
    fireEvent.change(slider, { target: { value: "0.4" } });
    expect(onPatch).toHaveBeenLastCalledWith({ opacity: 0.4 });
    const number = screen.getByLabelText("Opacity value") as HTMLInputElement;
    expect(number.value).toBe("60");
    fireEvent.change(number, { target: { value: "100" } });
    expect(onPatch).toHaveBeenLastCalledWith({ opacity: undefined });
    fireEvent.change(number, { target: { value: "5" } });
    expect(onPatch).toHaveBeenLastCalledWith({ opacity: 0.25 });
  });

  it("flips, locks and hides, each a toggle that shows its state", () => {
    const onPatch = inspector(word("a"));
    for (const [name, key] of [
      ["Mirror", "flipX"],
      ["Upside down", "flipY"],
      ["Lock", "locked"],
      ["Hide", "hidden"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      expect(button.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(button);
      expect(onPatch).toHaveBeenLastCalledWith({ [key]: true });
    }
  });

  it("keeps placing, sizing and turning still on a locked layer", () => {
    const onPatch = inspector(word("a", { locked: true }));
    fireEvent.click(screen.getByRole("button", { name: "Align left" }));
    fireEvent.click(screen.getByRole("button", { name: "90°" }));
    expect(onPatch).not.toHaveBeenCalled();
    expect((screen.getByRole("slider", { name: "Size" }) as HTMLInputElement).matches(":disabled")).toBe(true);
    expect((screen.getByRole("slider", { name: "Turn" }) as HTMLInputElement).matches(":disabled")).toBe(true);
  });

  it("turns each one off again on a layer that has it", () => {
    const onPatch = inspector(word("a", { flipX: true, flipY: true, locked: true, hidden: true }));
    expect(screen.getByText(/Locked: it stays put/)).toBeTruthy();
    expect(screen.getByText(/Hidden: it stays in the design/)).toBeTruthy();
    for (const [name, key] of [
      ["Mirror", "flipX"],
      ["Upside down", "flipY"],
      ["Lock", "locked"],
      ["Hide", "hidden"],
    ] as const) {
      const button = screen.getByRole("button", { name });
      expect(button.getAttribute("aria-pressed")).toBe("true");
      fireEvent.click(button);
      expect(onPatch).toHaveBeenLastCalledWith({ [key]: undefined });
    }
  });
});

/** happy-dom has no layout or canvas: give every box a size and a canvas that measures, so the stage draws its layers. */
function fakeLayout() {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  const ctx = new Proxy(
    {},
    {
      get: (_target, key) => (key === "measureText" ? () => ({ width: 60 }) : () => undefined),
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
}

describe("the stage", () => {
  beforeEach(fakeLayout);

  function stage(layers: DesignLayer[], selected = "") {
    const onPatch = vi.fn();
    const onSelect = vi.fn();
    render(
      <DesignStage
        layers={layers}
        selected={selected}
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

  it("moves an unlocked layer when dragged", () => {
    const { onPatch } = stage([word("free")]);
    drag(screen.getByRole("button", { name: "Text: FREE" }));
    expect(onPatch).toHaveBeenCalledWith("free", expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
  });

  it("picks a locked layer but ignores the drag, and shows no resize or turn handles", () => {
    const { onPatch, onSelect } = stage([word("pinned", { locked: true })], "pinned");
    const layer = screen.getByRole("button", { name: "Text: PINNED, locked" });
    drag(layer);
    expect(onSelect).toHaveBeenCalledWith("pinned");
    expect(onPatch).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Resize" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Turn" })).toBeNull();
  });

  it("leaves a hidden layer off the stage, so it cannot be picked or boxed", () => {
    stage([word("gone", { hidden: true }), word("here")], "gone");
    expect(screen.queryByRole("button", { name: /GONE/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Text: HERE" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Resize" })).toBeNull();
  });
});

describe("the layer list in the studio", () => {
  beforeEach(fakeLayout);

  const list = () => screen.getByRole("list", { name: "Layers, top first" });
  const rows = () => within(list()).getAllByRole("listitem").map((row) => row.textContent?.replace("Aa", "").trim());

  async function openStudio() {
    render(<Editor designId="" />);
    expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("button", { name: "Hide NEW" });
    // Let the new line settle into its own undo step, so undo below takes back only the change under test.
    await act(() => new Promise((done) => setTimeout(done, SETTLE_MS + 50)));
  }

  it("hides and shows a layer from its row, dims it, and undo brings it back", async () => {
    await openStudio();
    const hide = () => screen.getByRole("button", { name: "Hide NEW" });
    expect(hide().getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(hide());
    await vi.waitFor(() => expect(hide().getAttribute("aria-pressed")).toBe("true"));
    expect(within(list()).getByText(", hidden")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(hide().getAttribute("aria-pressed")).toBe("false"));
    expect(within(list()).queryByText(", hidden")).toBeNull();
  });

  it("locks from its row, which stops placing, sizing and turning in the inspector, and undo unlocks", async () => {
    await openStudio();
    const lockRow = () => screen.getByRole("button", { name: "Lock NEW" });
    const placing = () => [
      screen.getByRole("button", { name: "Align left" }),
      screen.getByRole("slider", { name: "Size" }),
      screen.getByRole("slider", { name: "Turn" }),
      screen.getByRole("button", { name: "90°" }),
    ];
    for (const control of placing()) expect((control as HTMLButtonElement).matches(":disabled")).toBe(false);
    fireEvent.click(lockRow());
    await vi.waitFor(() => expect(lockRow().getAttribute("aria-pressed")).toBe("true"));
    // The new line is picked, so its inspector shows the lock too, and placing waits.
    expect(screen.getByRole("button", { name: "Lock" }).getAttribute("aria-pressed")).toBe("true");
    for (const control of placing()) expect((control as HTMLButtonElement).matches(":disabled")).toBe(true);
    // Delete stays.
    expect((screen.getByRole("button", { name: "Delete layer" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(lockRow().getAttribute("aria-pressed")).toBe("false"));
    expect(screen.getByRole("button", { name: "Lock" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("sets see-through and flips from the inspector, and undo puts them back", async () => {
    await openStudio();
    fireEvent.click(screen.getByRole("button", { name: "Mirror" }));
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "0.5" } });
    expect(screen.getByRole("button", { name: "Mirror" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByLabelText("Opacity") as HTMLInputElement).value).toBe("0.5");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(screen.getByRole("button", { name: "Mirror" }).getAttribute("aria-pressed")).toBe("false"));
    expect((screen.getByLabelText("Opacity") as HTMLInputElement).value).toBe("1");
  });

  it("moves a layer with Alt and the arrows, without nudging it, and undo puts it back", async () => {
    await openStudio();
    expect(rows()[0]).toBe("NEW");
    const onStage = () => (screen.getByRole("button", { name: "Text: NEW" }) as HTMLElement).style.top;
    const top = onStage();
    const row = within(list()).getByRole("button", { name: "NEW" });
    row.focus();
    fireEvent.keyDown(row, { key: "ArrowDown", altKey: true });
    expect(rows()[1]).toBe("NEW");
    // At the bottom already: Alt and down again changes nothing.
    fireEvent.keyDown(within(list()).getByRole("button", { name: "NEW" }), { key: "ArrowDown", altKey: true });
    expect(rows()[1]).toBe("NEW");
    fireEvent.keyDown(within(list()).getByRole("button", { name: "NEW" }), { key: "ArrowUp", altKey: true });
    expect(rows()[0]).toBe("NEW");
    fireEvent.keyDown(within(list()).getByRole("button", { name: "NEW" }), { key: "ArrowDown", altKey: true });
    expect(rows()[1]).toBe("NEW");
    expect(onStage()).toBe(top);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await vi.waitFor(() => expect(rows()[0]).toBe("NEW"));
  });

  it("saves a back whose layers are all hidden, with no print file, and keeps the front as the main spot", async () => {
    render(<Editor designId="" />);
    expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    fireEvent.click(await screen.findByRole("button", { name: "Hide NEW" }));
    // The back prints nothing now, so it is not a printed spot.
    await screen.findByRole("button", { name: /^Back$/ });
    fireEvent.click(screen.getByRole("button", { name: /^Front, has art$/ }));
    sent.saves = [];
    sent.files = 0;
    // The phone's save bar; the laptop's Keep it panel runs the same save.
    fireEvent.click(within(screen.getByRole("region", { name: "Save and publish" })).getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(sent.saves).toHaveLength(1));
    expect(sent.saves[0]).toMatchObject({
      placement: "front",
      spots: [{ placement: "back", layers: [{ text: "NEW", hidden: true }], printFileId: null }],
    });
    expect(sent.files).toBe(0);
  });
});
