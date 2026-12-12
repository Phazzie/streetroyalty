import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DesignLayer } from "@/lib/pod/types";
import { createSandboxProvider } from "@/lib/pod/sandbox";
import { SETTLE_MS } from "@/lib/studio/history";

/** The text tools: the words field over several lines, the line controls and the Bend section. */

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
import { BendTools, LineTools, TypeShelf, WordsField } from "./text-tools";
import { FONTS, SHELVES, shelfFonts } from "@/lib/studio/fonts";

/** Every line of words the stage paints, in order, since the last clear. */
let painted: string[] = [];

/** happy-dom has no layout or canvas: give every box a size and a canvas that takes any call. */
beforeEach(() => {
  painted = [];
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
  const ctx = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (key === "measureText") return () => ({ width: 60 });
        if (key === "clearRect") return () => (painted = []);
        if (key === "fillText") return (text: string) => painted.push(text);
        return () => undefined;
      },
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
});

const word = (extra: Partial<Extract<DesignLayer, { type: "text" }>> = {}) =>
  ({ id: "w", type: "text", text: "NO DAYS", font: "Anton", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0, ...extra }) as Extract<
    DesignLayer,
    { type: "text" }
  >;

const field = () => screen.getByRole("textbox", { name: "Layer text" }) as HTMLTextAreaElement;
const list = () => screen.getByRole("list", { name: "Layers, top first" });
const settle = () => act(() => new Promise((done) => setTimeout(done, SETTLE_MS + 50)));

async function withNewWords() {
  render(<Editor designId="" />);
  expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Add text" }));
  await screen.findByRole("button", { name: "Hide NEW" });
  await settle();
}

describe("the words field in the studio", () => {
  it("starts a new line on Enter, and the stage paints two lines", async () => {
    await withNewWords();
    const user = userEvent.setup();
    await user.click(field());
    await user.keyboard("{End}{Enter}");
    expect(field().value).toBe("NEW\n");
    await user.keyboard("X");
    expect(field().value).toBe("NEW\nX");
    await vi.waitFor(() => expect(painted.slice(-2)).toEqual(["NEW", "X"]));
    expect(within(list()).getByText("NEW / X")).toBeTruthy();
    // Line controls show up for two lines, and the Bend note with them.
    expect(screen.getByRole("group", { name: "Line align" })).toBeTruthy();
    expect(screen.getByText("Bend works on one line.")).toBeTruthy();
  }, 15_000);

  it("stops at six lines: a seventh Enter does nothing", async () => {
    await withNewWords();
    const user = userEvent.setup();
    await user.click(field());
    await user.keyboard("{End}{Enter}2{Enter}3{Enter}4{Enter}5{Enter}6");
    expect(field().value.split("\n")).toHaveLength(6);
    await user.keyboard("{Enter}7");
    expect(field().value).toBe("NEW\n2\n3\n4\n5\n67");
    expect(field().getAttribute("rows")).toBe("6");
  }, 15_000);

  it("edits the words with Delete, arrows and undo keys, never the layer", async () => {
    await withNewWords();
    const user = userEvent.setup();
    await user.click(field());
    await user.keyboard("{End}{ArrowLeft}{Delete}{ArrowUp}{ArrowDown}");
    expect(field().value).toBe("NE");
    await user.keyboard("{Backspace}");
    expect(field().value).toBe("N");
    // The layer is still there and has not moved.
    expect(screen.getByRole("button", { name: "Hide N" })).toBeTruthy();
    const stage = screen.getByRole("button", { name: /^Text: N/ }) as HTMLElement;
    const at = [stage.style.left, stage.style.top];
    // The studio's own undo would take the words back to NEW or the layer off. (The test
    // keyboard types the z; a real browser undoes inside the field.)
    const count = within(list()).getAllByRole("listitem").length;
    await user.keyboard("{Meta>}z{/Meta}{Control>}z{/Control}");
    expect(field().value).toMatch(/^N(?!EW)/);
    expect(within(list()).getAllByRole("listitem")).toHaveLength(count);
    expect([stage.style.left, stage.style.top]).toEqual(at);
  }, 15_000);

  it("tidies spaces and empty lines when it is left", async () => {
    await withNewWords();
    const user = userEvent.setup();
    await user.click(field());
    await user.keyboard("{End}  {Enter}{Enter}  OFF ");
    expect(field().value).toBe("NEW  \n\n  OFF ");
    await user.tab();
    expect(field().value).toBe("NEW\nOFF");
  }, 15_000);
});

describe("the text tools on their own", () => {
  it("shows a quiet letter count past 150", () => {
    const { rerender } = render(<WordsField layer={word({ text: "x".repeat(150) })} onPatch={() => undefined} />);
    expect(screen.queryByText(/\/200$/)).toBeNull();
    rerender(<WordsField layer={word({ text: `${"x".repeat(100)}\n${"y".repeat(42)}\n${"z".repeat(9)}` })} onPatch={() => undefined} />);
    expect(screen.getByText("151/200")).toBeTruthy();
    // The 200 letters are counted by the field's own handler, by code point, not by the browser.
    expect(field().hasAttribute("maxlength")).toBe(false);
  });

  it("refuses a letter past 200 instead of cutting one off the end", () => {
    const onPatch = vi.fn();
    const full = `${"a".repeat(100)}\n${"b".repeat(100)}`;
    render(<WordsField layer={word({ text: full })} onPatch={onPatch} />);
    fireEvent.change(field(), { target: { value: `X${full}` } });
    expect(onPatch).not.toHaveBeenCalled();
    fireEvent.change(field(), { target: { value: full.slice(1) } });
    expect(onPatch).toHaveBeenLastCalledWith({ text: full.slice(1) });
  });

  it("counts letters by code point, so a line of crowns gets all 200", () => {
    const onPatch = vi.fn();
    const crowns = "👑".repeat(150);
    render(<WordsField layer={word({ text: crowns })} onPatch={onPatch} />);
    fireEvent.change(field(), { target: { value: `${crowns}👑` } });
    expect(onPatch).toHaveBeenLastCalledWith({ text: `${crowns}👑` });
    onPatch.mockClear();
    fireEvent.change(field(), { target: { value: "👑".repeat(201) } });
    expect(onPatch).not.toHaveBeenCalled();
  });

  it("hides align and line spacing for one line", () => {
    render(<LineTools layer={word()} onPatch={() => undefined} />);
    expect(screen.queryByRole("group", { name: "Line align" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "Line spacing" })).toBeNull();
  });

  it("aligns two lines with pressed buttons and sets their spacing", () => {
    const onPatch = vi.fn();
    const { rerender } = render(<LineTools layer={word({ text: "NO DAYS\nOFF" })} onPatch={onPatch} />);
    const group = screen.getByRole("group", { name: "Line align" });
    const button = (name: string) => within(group).getByRole("button", { name });
    expect(button("Align lines centre").getAttribute("aria-pressed")).toBe("true");
    for (const name of ["Align lines left", "Align lines centre", "Align lines right"]) {
      expect(button(name).className).toContain("h-11");
    }
    fireEvent.click(button("Align lines left"));
    expect(onPatch).toHaveBeenLastCalledWith({ align: "left" });
    fireEvent.click(button("Align lines right"));
    expect(onPatch).toHaveBeenLastCalledWith({ align: "right" });
    fireEvent.click(button("Align lines centre"));
    expect(onPatch).toHaveBeenLastCalledWith({ align: undefined });
    rerender(<LineTools layer={word({ text: "NO DAYS\nOFF", align: "right" })} onPatch={onPatch} />);
    expect(button("Align lines right").getAttribute("aria-pressed")).toBe("true");
    const spacing = screen.getByRole("slider", { name: "Line spacing" }) as HTMLInputElement;
    expect([spacing.min, spacing.max, spacing.value]).toEqual(["0.8", "1.6", "1.05"]);
    fireEvent.change(spacing, { target: { value: "1.4" } });
    expect(onPatch).toHaveBeenLastCalledWith({ leading: 1.4 });
    rerender(<LineTools layer={word({ text: "NO DAYS\nOFF", leading: 1.4 })} onPatch={onPatch} />);
    fireEvent.change(screen.getByRole("slider", { name: "Line spacing" }), { target: { value: "1.05" } });
    expect(onPatch).toHaveBeenLastCalledWith({ leading: undefined });
  });

  it("calls the section Bend, and holds the bend while the words run to two lines", () => {
    const onPatch = vi.fn();
    const { rerender } = render(<BendTools layer={word({ arc: -30 })} onPatch={onPatch} />);
    expect(screen.getByText("Bend")).toBeTruthy();
    expect(screen.queryByText("Shape")).toBeNull();
    expect(screen.queryByText("Bend works on one line.")).toBeNull();
    expect((screen.getByRole("button", { name: "Archbishop" }) as HTMLButtonElement).disabled).toBe(false);

    rerender(<BendTools layer={word({ text: "NO DAYS\nOFF", arc: -30 })} onPatch={onPatch} />);
    expect(screen.getByText("Bend works on one line.")).toBeTruthy();
    for (const name of ["Archbishop", "Undertow", "Hollow crown"]) {
      expect((screen.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect((screen.getByRole("slider", { name: "Arc" }) as HTMLInputElement).disabled).toBe(true);
    // Letter spacing and outline still work, and a flat preset keeps the stored bend.
    fireEvent.change(screen.getByRole("slider", { name: "Letter spacing" }), { target: { value: "0.2" } });
    expect(onPatch).toHaveBeenLastCalledWith({ tracking: 0.2 });
    fireEvent.click(screen.getByRole("checkbox", { name: "Outline only (no fill)" }));
    expect(onPatch).toHaveBeenLastCalledWith({ outline: true, stroke: undefined });
    fireEvent.click(screen.getByRole("button", { name: "Marquee" }));
    expect(onPatch).toHaveBeenLastCalledWith({ outline: true, tracking: 0.22 });
  });
});

describe("the type shelf", () => {
  const shelf = () => screen.getByRole("group", { name: "Font shelf" });
  const tiles = () => screen.getAllByRole("button", { name: /^Font: / });

  it("opens on the shelf that holds the layer's font, and shows only that shelf", () => {
    render(<TypeShelf layer={word({ font: "Rock Salt", text: "NO DAYS\nOFF" })} onPatch={() => undefined} />);
    expect(within(shelf()).getByRole("button", { name: "Hand" }).getAttribute("aria-pressed")).toBe("true");
    expect(tiles().map((tile) => tile.getAttribute("aria-label"))).toEqual(
      shelfFonts("Hand").map((font) => `Font: ${font.name}, ${font.vibe}`),
    );
    expect(screen.getByRole("button", { name: "Font: Rock Salt, Scrawl" }).getAttribute("aria-pressed")).toBe("true");
    // No dropdown and no search: every choice is a tile.
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("sets the designer's first line in each tile's own face, or the face's name with no words", () => {
    const { rerender } = render(<TypeShelf layer={word({ text: "NO DAYS\nOFF" })} onPatch={() => undefined} />);
    for (const tile of tiles()) {
      const sample = tile.firstElementChild as HTMLElement;
      expect(sample.textContent).toBe("NO DAYS");
      const name = tile.getAttribute("aria-label")!.replace(/^Font: (.*), .*$/, "$1");
      expect(sample.getAttribute("style")).toContain(name);
    }
    rerender(<TypeShelf layer={word({ text: "" })} onPatch={() => undefined} />);
    expect(tiles()[0]!.firstElementChild!.textContent).toBe("Archivo Black");
  });

  it("switches shelves, drawing only the open shelf's faces, and every face is on one shelf", () => {
    render(<TypeShelf layer={word()} onPatch={() => undefined} />);
    const seen: string[] = [];
    for (const name of SHELVES) {
      fireEvent.click(within(shelf()).getByRole("button", { name }));
      expect(within(shelf()).getByRole("button", { name }).getAttribute("aria-pressed")).toBe("true");
      expect(tiles()).toHaveLength(shelfFonts(name).length);
      seen.push(...tiles().map((tile) => tile.getAttribute("aria-label")!));
    }
    expect(seen.sort()).toEqual(FONTS.map((font) => `Font: ${font.name}, ${font.vibe}`).sort());
  });

  it("sets the font from a tile in the studio and marks that tile pressed", async () => {
    await withNewWords();
    fireEvent.click(within(shelf()).getByRole("button", { name: "Loud" }));
    fireEvent.click(screen.getByRole("button", { name: "Font: Press Start 2P, Pixel" }));
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "Font: Press Start 2P, Pixel" }).getAttribute("aria-pressed")).toBe("true"),
    );
    expect(screen.getAllByRole("button", { name: /^Font: / }).filter((tile) => tile.getAttribute("aria-pressed") === "true")).toHaveLength(1);
  }, 15_000);
});
