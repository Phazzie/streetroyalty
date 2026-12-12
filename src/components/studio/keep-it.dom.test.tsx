import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { createSandboxProvider } from "@/lib/pod/sandbox";
import { localListing } from "@/lib/studio/look-over";

/** Save, publish and cart in the real studio, on the sandbox catalog, with the network stubbed. */
const harness = vi.hoisted(() => ({
  saved: null as null | { id: string; title: string; blurb: string; tags: string[]; productId: string; variantId: string },
  status: "draft" as "draft" | "published",
  previewSize: 10,
  savePiece: null as unknown as Mock<(input: { data: Record<string, unknown> }) => Promise<unknown>>,
  publishPiece: null as unknown as Mock<(input: { data: { designId: string } }) => Promise<unknown>>,
  keepSpotFile: null as unknown as Mock<(input: { data: { printFile: string } }) => Promise<{ id: string }>>,
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => async () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/studio/pieces-api", () => ({ allPieces: async () => ({ shelves: [], count: 0 }) }));
vi.mock("@/lib/ai/api", () => ({ suggestLines: async () => [] }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/components/studio/use-studio-kit", () => ({
  useStudioKit: () => null,
  forgetStudioKits: () => undefined,
}));
// happy-dom has no canvas: the print file and the mockup's preview are stand-ins of a set size.
vi.mock("@/components/studio/print-file", async (original) => ({
  ...(await original<typeof import("@/components/studio/print-file")>()),
  renderPrintFile: async () => "data:image/png;base64,PRINT",
  renderPreview: async () => `data:image/png;base64,${"P".repeat(harness.previewSize)}`,
}));
vi.mock("@/lib/studio/api", async () => {
  const { vi } = await import("vitest");
  const sandbox = createSandboxProvider(new Map(), 2);
  harness.savePiece = vi.fn(async (_input: { data: Record<string, unknown> }) => ({ id: "design-1", status: harness.status, warnings: [] }));
  harness.publishPiece = vi.fn(async (_input: { data: { designId: string } }) => ({ id: "design-1" }));
  harness.keepSpotFile = vi.fn(async (_input: { data: { printFile: string } }) => ({ id: "file-1" }));
  return {
    listCatalog: async () => sandbox.listProducts({ offset: 0, limit: 24 }),
    getCatalogProduct: async ({ data }: { data: { productId: string } }) => sandbox.getProduct(data.productId),
    myCollections: async () => [],
    myDesign: async () => {
      if (!harness.saved) throw new Error("no design");
      const words = { id: "w1", type: "text", text: "HELLO", font: "Archivo Black", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 };
      return { ...harness.saved, placement: "front", layers: [words], spots: [], collectionId: null, mockupUrl: null };
    },
    savePiece: (input: { data: Record<string, unknown> }) => harness.savePiece(input),
    publishPiece: (input: { data: { designId: string } }) => harness.publishPiece(input),
    cartAdd: async () => undefined,
    addCollection: async () => ({ id: "c", name: "Capsules", count: 0 }),
    getStudioConfig: async () => ({ podMode: "sandbox", photoMockups: false }),
    keepSpotFile: (input: { data: { printFile: string } }) => harness.keepSpotFile(input),
    photoMockup: async () => ({ taskId: "1", status: "completed", photos: [] }),
    photoMockupStatus: async () => ({ taskId: "1", status: "completed", photos: [] }),
  };
});

import { Editor } from "./editor";

const bar = () => within(screen.getByRole("region", { name: "Save and publish" }));
const barNote = () => screen.getByRole("region", { name: "Save and publish" }).querySelector("[data-save-bar-note]")?.textContent;
const sent = () => harness.savePiece.mock.calls.at(-1)![0].data;
const bigPicture = (chars: number) => `data:image/png;base64,${"A".repeat(chars)}`;

async function open(designId = "") {
  render(<Editor designId={designId} />);
  expect(await screen.findByRole("heading", { name: "Heavyweight Tee" })).toBeTruthy();
}
async function press(name: string) {
  await act(async () => fireEvent.click(bar().getByRole("button", { name })));
}

beforeEach(() => {
  harness.saved = null;
  harness.status = "draft";
  harness.previewSize = 10;
  harness.savePiece.mockClear();
  harness.publishPiece.mockClear();
  harness.keepSpotFile.mockClear();
  window.sessionStorage.clear();
});
afterEach(() => window.sessionStorage.clear());

describe("saving a piece", () => {
  it("sends a drawn mockup with a plain save, and says the draft is private", async () => {
    await open();
    await press("Save");
    await waitFor(() => expect(harness.savePiece).toHaveBeenCalledTimes(1));
    expect(String(sent().mockupUrl)).toMatch(/^data:image\/svg\+xml/);
    await waitFor(() => expect(barNote()).toBe("Saved as a draft. Only you can see it. Publish to put it on the rack."));
  });

  it("says the rack shows a saved published piece", async () => {
    harness.status = "published";
    await open();
    await press("Save");
    await waitFor(() => expect(barNote()).toBe("Saved. The rack shows this version."));
  });

  it("drops the drawn mockup when that is what makes a save too big", async () => {
    window.sessionStorage.setItem("sr-print-art", bigPicture(4_050_000));
    harness.previewSize = 300_000;
    await open();
    // The designer drew the mockup first, so it's on the piece when Save is pressed.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Mockup" })));
    expect(await screen.findByAltText("Drawn mockup of the piece")).toBeTruthy();
    await press("Save");
    await waitFor(() => expect(harness.savePiece).toHaveBeenCalledTimes(1));
    expect(sent().mockupUrl).toBeNull();
  });

  it("refuses a save that's too big before sending it, and names the picture to shrink", async () => {
    window.sessionStorage.setItem("sr-print-art", bigPicture(4_500_000));
    await open();
    await press("Save");
    await waitFor(() => expect(barNote()).toMatch(/^This piece is too big to save \(about 4\.5 MB; the limit is 4\.2\)\./));
    expect(barNote()).toContain("The heaviest picture is the first picture on the Front.");
    expect(harness.savePiece).not.toHaveBeenCalled();
    // Publish doesn't drop its mockup; it's refused the same way.
    await press("Publish");
    await waitFor(() => expect(barNote()).toMatch(/too big to save/));
    expect(harness.savePiece).not.toHaveBeenCalled();
  });

  it("weighs a never-saved piece before Add to cart saves it", async () => {
    window.sessionStorage.setItem("sr-print-art", bigPicture(4_500_000));
    await open();
    await press("Add to cart");
    await waitFor(() => expect(barNote()).toMatch(/^This piece is too big to save/));
    expect(barNote()).toContain("the first picture on the Front");
    expect(harness.savePiece).not.toHaveBeenCalled();
  });

  it("stores no other spot's print file when the layers alone are already too big", async () => {
    window.sessionStorage.setItem("sr-print-art", bigPicture(4_500_000));
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByRole("button", { name: "Back, has art" })).toBeTruthy();
    await press("Save");
    await waitFor(() => expect(barNote()).toMatch(/^This piece is too big to save/));
    expect(harness.keepSpotFile).not.toHaveBeenCalled();
    expect(harness.savePiece).not.toHaveBeenCalled();
  });

  it("calls a save that comes back with no id a failure, not a draft", async () => {
    harness.savePiece.mockResolvedValueOnce({ error: "FUNCTION_PAYLOAD_TOO_LARGE" });
    await open();
    await press("Save");
    await waitFor(() => expect(barNote()).toBe("That didn't go through. Try again in a moment. Your design is still here."));
    harness.savePiece.mockResolvedValueOnce(undefined);
    await press("Publish");
    await waitFor(() => expect(harness.savePiece).toHaveBeenCalledTimes(2));
    expect(harness.publishPiece).not.toHaveBeenCalled();
    await waitFor(() => expect(barNote()).toBe("That didn't go through. Try again in a moment. Your design is still here."));
  });
});

describe("the listing description", () => {
  it("follows the colour when it was the generated one, and keeps words someone typed", async () => {
    const sandbox = createSandboxProvider(new Map(), 2);
    const tee = await sandbox.getProduct("tee-heavy");
    const black = tee!.variants.find((item) => item.color === "Black")!;
    const plain = localListing({ title: "Night run", piece: tee!.name, color: "Black", words: ["HELLO"], spots: ["Front"] });
    harness.saved = { id: "d1", title: "Night run", blurb: plain.description, tags: plain.tags, productId: tee!.id, variantId: black.id };
    await open("d1");
    const field = () => screen.getByLabelText("Description") as HTMLTextAreaElement;
    await waitFor(() => expect(field().value).toBe(plain.description));
    expect(field().value).toContain("black tee");

    await act(async () => fireEvent.click(within(screen.getByRole("group", { name: "Colour" })).getByRole("button", { name: "White" })));
    await waitFor(() => expect(field().value).toBe(""));
    expect(field().placeholder).toContain("white tee");
    await press("Save");
    await waitFor(() => expect(harness.savePiece).toHaveBeenCalledTimes(1));
    expect(sent().blurb).toContain("white tee");
    expect(sent().tags).toContain("white");

    fireEvent.change(field(), { target: { value: "Mine, in my words." } });
    await act(async () => fireEvent.click(within(screen.getByRole("group", { name: "Colour" })).getByRole("button", { name: "Pepper" })));
    expect(field().value).toBe("Mine, in my words.");
  });
});

describe("a piece Printful can't print", () => {
  it("won't publish over a clash: no tick box, and the bar and the panel both say why", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: /^Back$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Outside label$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findAllByText("Fix this first: Printful can't print both spots.")).not.toHaveLength(0);
    expect(screen.queryByRole("checkbox", { name: /Publish anyway/ })).toBeNull();

    await press("Publish");
    await waitFor(() => expect(barNote()).toMatch(/^Printful prints the Back or the Outside label, not both/));
    // The laptop's Keep it panel says the same.
    const panelPublish = screen.getAllByRole("button", { name: "Publish" }).find((button) => !bar().queryAllByRole("button").includes(button))!;
    await act(async () => fireEvent.click(panelPublish));
    expect(harness.savePiece).not.toHaveBeenCalled();
    expect(harness.publishPiece).not.toHaveBeenCalled();
  });
});
