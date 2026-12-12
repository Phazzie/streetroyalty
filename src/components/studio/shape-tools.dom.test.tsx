import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignLayer, PrintArea } from "@/lib/pod/types";
import { createSandboxProvider } from "@/lib/pod/sandbox";
import { SETTLE_MS } from "@/lib/studio/history";

/** The shape tool: the sticker sheet that adds shapes, the shape inspector, and shapes in the layer list. */

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => async () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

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
    savePiece: async () => ({ id: "design-1" }),
    publishPiece: async () => ({ id: "design-1" }),
    cartAdd: async () => undefined,
    addCollection: async () => ({ id: "c", name: "Capsules", count: 0 }),
    getStudioConfig: async () => ({ podMode: "sandbox", photoMockups: false }),
    keepSpotFile: async () => ({ id: "file-1" }),
    photoMockup: async () => ({ taskId: "1", status: "completed", photos: [] }),
    photoMockupStatus: async () => ({ taskId: "1", status: "completed", photos: [] }),
  };
});

import { Editor } from "./editor";
import { LayerInspector } from "./layer-inspector";
import { ShapeInspector } from "./shape-tools";

const AREA: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };
const STAR = { id: "s", type: "shape", shape: "star", color: "#ff2d95", x: 0.5, y: 0.5, scale: 1, rotation: 0 } as const;

/** happy-dom has no layout or canvas: give every box a size and a canvas that takes any call. */
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  const ctx = new Proxy({}, { get: (_target, key) => (key === "measureText" ? () => ({ width: 60 }) : () => undefined), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
});

const sheet = () => screen.getByRole("group", { name: "Add a shape" });
const list = () => screen.getByRole("list", { name: "Layers, top first" });
const rows = () => within(list()).getAllByRole("listitem").map((row) => row.textContent?.replace("Aa", "").trim());
const undo = () => fireEvent.click(screen.getByRole("button", { name: "Undo" }));
const settle = () => act(() => new Promise((done) => setTimeout(done, SETTLE_MS + 50)));
const pressed = (name: string, group: string) =>
  within(screen.getByRole("group", { name: group })).getByRole("button", { name }).getAttribute("aria-pressed");

async function openStudio() {
  render(<Editor designId="" />);
  expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
}

/** Opens the studio and sticks a star on, settled into its own undo step. */
async function withStar() {
  await openStudio();
  fireEvent.click(within(sheet()).getByRole("button", { name: "Star" }));
  await screen.findByRole("button", { name: "Hide Star" });
  await settle();
}

describe("the sticker sheet", () => {
  it("adds each shape on top and picked, and undo takes it off", async () => {
    await openStudio();
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("button", { name: "Hide NEW" });
    await settle();
    const before = rows();
    expect(before[0]).toBe("NEW");
    for (const name of ["Rectangle", "Circle", "Line", "Star", "Badge"]) {
      fireEvent.click(within(sheet()).getByRole("button", { name }));
      await vi.waitFor(() => expect(rows()[0]).toBe(name));
      // Picked: its row is pressed and the shape inspector shows its kind.
      expect(within(list()).getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true");
      const kinds = screen.getByRole("group", { name: "Shape" });
      expect(within(kinds).getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true");
      // The words under it are pink, so the shape comes in lime to stand apart.
      expect(pressed("Lime", "Ink")).toBe("true");
      undo();
      await vi.waitFor(() => expect(rows()).toEqual(before));
    }
  });

  it("comes in pink, or lime when the top layer is already pink", async () => {
    await withStar();
    expect(pressed("Hot pink", "Ink")).toBe("true");
    fireEvent.click(within(sheet()).getByRole("button", { name: "Circle" }));
    await screen.findByRole("button", { name: "Hide Circle" });
    expect(pressed("Lime", "Ink")).toBe("true");
  });

  it("is a row of named stickers, 44px taps, and every one is disabled at eight layers", async () => {
    await openStudio();
    const tiles = within(sheet()).getAllByRole("button");
    expect(tiles.map((tile) => tile.textContent)).toEqual(["Rectangle", "Circle", "Line", "Star", "Badge"]);
    for (const tile of tiles) expect(tile.className).toContain("min-h-11");
    // The studio may open with the house line already on the piece.
    const start = screen.queryByRole("list", { name: "Layers, top first" }) ? rows().length : 0;
    for (let count = start + 1; count <= 8; count += 1) {
      fireEvent.click(within(sheet()).getByRole("button", { name: "Badge" }));
      await vi.waitFor(() => expect(within(list()).getAllByRole("listitem")).toHaveLength(count));
    }
    for (const tile of within(sheet()).getAllByRole("button")) expect((tile as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add text" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the shape inspector in the studio", () => {
  it("changes ink, fill, border, stretch and kind, and undo puts each back", async () => {
    await withStar();
    const kinds = () => screen.getByRole("group", { name: "Shape" });
    const stretch = () => screen.getByRole("slider", { name: "Stretch" }) as HTMLInputElement;

    fireEvent.click(within(screen.getByRole("group", { name: "Ink" })).getByRole("button", { name: "Royal" }));
    expect(pressed("Royal", "Ink")).toBe("true");
    undo();
    await vi.waitFor(() => expect(pressed("Hot pink", "Ink")).toBe("true"));

    fireEvent.click(within(screen.getByRole("group", { name: "Fill" })).getByRole("button", { name: "Outline" }));
    expect(pressed("Outline", "Fill")).toBe("true");
    undo();
    await vi.waitFor(() => expect(pressed("Solid", "Fill")).toBe("true"));

    fireEvent.click(within(screen.getByRole("group", { name: "Sticker border" })).getByRole("button", { name: "White" }));
    expect(pressed("White", "Sticker border")).toBe("true");
    expect(pressed("No border", "Sticker border")).toBe("false");
    undo();
    await vi.waitFor(() => expect(pressed("No border", "Sticker border")).toBe("true"));

    // A star is always square, so it has no stretch until it becomes a rectangle.
    expect(screen.queryByRole("slider", { name: "Stretch" })).toBeNull();
    fireEvent.click(within(kinds()).getByRole("button", { name: "Rectangle" }));
    expect(within(kinds()).getByRole("button", { name: "Rectangle" }).getAttribute("aria-pressed")).toBe("true");
    expect(rows()[0]).toBe("Rectangle");
    expect(stretch().value).toBe("1.6");
    await settle();
    fireEvent.change(stretch(), { target: { value: "3" } });
    expect(stretch().value).toBe("3");
    undo();
    await vi.waitFor(() => expect(stretch().value).toBe("1.6"));
    undo();
    await vi.waitFor(() => expect(rows()[0]).toBe("Star"));
    expect(within(kinds()).getByRole("button", { name: "Star" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("works the 3.1b look controls on a shape: lock, hide, opacity and flips", async () => {
    await withStar();
    const toggles = ["Mirror", "Upside down", "Lock", "Hide"];
    for (const name of toggles) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(screen.getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true");
    }
    expect(screen.getByRole("button", { name: "Lock Star" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide Star" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(screen.getByLabelText("Opacity"), { target: { value: "0.5" } });
    expect((screen.getByLabelText("Opacity") as HTMLInputElement).value).toBe("0.5");
    undo();
    await vi.waitFor(() => expect((screen.getByLabelText("Opacity") as HTMLInputElement).value).toBe("1"));
    for (const name of toggles) expect(screen.getByRole("button", { name }).getAttribute("aria-pressed")).toBe("false");
  });

  it("leaves a locked shape where it is when dragged on the stage", async () => {
    await withStar();
    fireEvent.click(screen.getByRole("button", { name: "Lock Star" }));
    const onStage = () => screen.getByRole("button", { name: "Shape: Star, locked" }) as HTMLElement;
    const before = [onStage().style.left, onStage().style.top];
    fireEvent.pointerDown(onStage(), { pointerId: 1, clientX: 100, clientY: 100 });
    act(() => {
      window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 160, clientY: 140 }));
      window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 160, clientY: 140 }));
    });
    expect([onStage().style.left, onStage().style.top]).toEqual(before);
  });
});

describe("a shape in the layer list", () => {
  it("shows its glyph, not a picture, and names its row buttons for the shape", async () => {
    await withStar();
    const row = within(list()).getAllByRole("listitem")[0]!;
    expect(row.querySelector("img")).toBeNull();
    const glyph = row.querySelector("svg path.stroke-paper");
    expect(glyph).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Hide Star" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Lock Star" })).toBeTruthy();
  });
});

describe("the inspector's swatches", () => {
  function shapeInspector(layer: DesignLayer) {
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
        shapeTools={layer.type === "shape" ? <ShapeInspector layer={layer} onPatch={onPatch} /> : undefined}
      />,
    );
    return onPatch;
  }

  it("gives a shape the studio's inks only, a 'No border' choice, and 40px swatches", () => {
    shapeInspector(STAR);
    const inks = screen.getByRole("group", { name: "Ink" });
    expect(within(inks).queryByText("Any colour")).toBeNull();
    expect(within(inks).getAllByRole("button")).toHaveLength(12);
    const border = screen.getByRole("group", { name: "Sticker border" });
    expect(within(border).getByRole("button", { name: "No border" })).toBeTruthy();
    expect(within(border).queryByRole("button", { name: "No outline" })).toBeNull();
    expect(within(border).queryByText("Any colour")).toBeNull();
    for (const swatch of within(inks).getAllByRole("button")) expect(swatch.className).toContain("size-10");
  });

  it("keeps the text inspector's 'Any colour' picker and its 'No outline' button", () => {
    shapeInspector({ id: "t", type: "text", text: "HI", font: "Archivo Black", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 });
    expect(within(screen.getByRole("group", { name: "Ink" })).getByText("Any colour")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Sticker outline" })).getByRole("button", { name: "No outline" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Shape" })).toBeNull();
  });

  it("drops stretch on a kind swap and outline on a swap to a line; an outline drops the border", () => {
    const onPatch = shapeInspector({ ...STAR, shape: "rect", stretch: 3, outline: true });
    fireEvent.click(within(screen.getByRole("group", { name: "Shape" })).getByRole("button", { name: "Circle" }));
    expect(onPatch).toHaveBeenLastCalledWith({ shape: "circle", stretch: undefined });
    fireEvent.click(within(screen.getByRole("group", { name: "Shape" })).getByRole("button", { name: "Line" }));
    expect(onPatch).toHaveBeenLastCalledWith({ shape: "line", stretch: undefined, outline: undefined });
    fireEvent.click(within(screen.getByRole("group", { name: "Shape" })).getByRole("button", { name: "Rectangle" }));
    expect(onPatch).toHaveBeenCalledTimes(2);
    fireEvent.click(within(screen.getByRole("group", { name: "Sticker border" })).getByRole("button", { name: "Black" }));
    expect(onPatch).toHaveBeenLastCalledWith({ stroke: "#111111", outline: undefined });
    fireEvent.change(screen.getByRole("slider", { name: "Stretch" }), { target: { value: "1.6" } });
    expect(onPatch).toHaveBeenLastCalledWith({ stretch: undefined });
  });

  it("gives a line no fill choice and a stretch from 4 to 120", () => {
    shapeInspector({ ...STAR, shape: "line" });
    expect(screen.queryByRole("group", { name: "Fill" })).toBeNull();
    const stretch = screen.getByRole("slider", { name: "Stretch" }) as HTMLInputElement;
    expect([stretch.min, stretch.max, stretch.value]).toEqual(["4", "120", "12"]);
  });

  it("gives a badge a fill choice and no stretch", () => {
    shapeInspector({ ...STAR, shape: "badge" });
    expect(screen.getByRole("group", { name: "Fill" })).toBeTruthy();
    expect(screen.queryByRole("slider", { name: "Stretch" })).toBeNull();
  });
});
