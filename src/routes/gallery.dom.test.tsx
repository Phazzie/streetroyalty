import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saved pieces: each card takes its own piece off the rack or deletes its own draft, after
 * one question asked inside the card. Refusals are said in the card.
 */

const mocks = vi.hoisted(() => ({
  myDesigns: vi.fn(),
  myCollections: vi.fn(),
  unpublishPiece: vi.fn(),
  deletePiece: vi.fn(),
}));

vi.mock("@tanstack/react-router", async () => {
  const { createElement } = await import("react");
  return {
    createFileRoute: () => (options: Record<string, unknown>) => ({ options }),
    Link: ({ children, to, className }: { children?: unknown; to: string; className?: string }) =>
      createElement("a", { href: to, className }, children as never),
  };
});
vi.mock("@/components/studio/shell", () => ({
  StudioShell: ({ children }: { children: unknown }) => children,
}));
vi.mock("@/lib/studio/api", () => mocks);

const { Route } = await import("@/routes/gallery.tsx");
const GalleryPage = (Route as unknown as { options: { component: () => React.ReactNode } }).options
  .component;

const piece = (id: string, title: string, status: "published" | "draft", mockupUrl: string | null) => ({
  id,
  title,
  slug: `${id}-slug`,
  status,
  collectionId: null,
  productName: "Heavyweight Tee",
  colorName: "Lime",
  colorHex: "#c8ff3d",
  mockupUrl,
  retailCents: 4400,
});

function card(title: string): HTMLElement {
  return screen.getByText(title).closest("article") as HTMLElement;
}

beforeEach(async () => {
  mocks.myDesigns.mockReset().mockResolvedValue([
    piece("p1", "Night Bus", "published", "data:image/svg+xml,%3Csvg%2F%3E"),
    piece("p2", "Lime Draft", "draft", null),
  ]);
  mocks.myCollections.mockReset().mockResolvedValue([]);
  mocks.unpublishPiece.mockReset();
  mocks.deletePiece.mockReset();
  render(<GalleryPage />);
  await screen.findByText("Night Bus");
});

describe("saved pieces", () => {
  it("is called Saved pieces", () => {
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Saved pieces");
  });

  it("asks once before taking a piece down, and Keep it up asks nothing of the server", () => {
    const night = card("Night Bus");
    expect(within(night).getByText("On the rack")).toBeTruthy();
    expect(within(night).getByRole("link", { name: "See it on the rack" }).getAttribute("href")).toBe(
      "/rack/$slug",
    );
    fireEvent.click(within(night).getByRole("button", { name: "Take it off the rack: Night Bus" }));
    expect(within(night).getByText(/Off the rack\? It goes back to your drafts/)).toBeTruthy();
    fireEvent.click(within(night).getByRole("button", { name: "Keep it up" }));
    expect(mocks.unpublishPiece).not.toHaveBeenCalled();
    expect(within(night).getByRole("button", { name: "Take it off the rack: Night Bus" })).toBeTruthy();
  });

  it("takes it down in place: the card turns Draft and offers Delete draft", async () => {
    mocks.unpublishPiece.mockResolvedValue({ id: "p1", status: "draft" });
    const night = card("Night Bus");
    fireEvent.click(within(night).getByRole("button", { name: "Take it off the rack: Night Bus" }));
    fireEvent.click(within(night).getByRole("button", { name: "Take it down" }));
    await waitFor(() => expect(within(night).getByText("Draft")).toBeTruthy());
    expect(mocks.unpublishPiece).toHaveBeenCalledTimes(1);
    expect(mocks.unpublishPiece).toHaveBeenCalledWith({ data: { designId: "p1" } });
    expect(within(night).getByRole("button", { name: "Delete draft: Night Bus" })).toBeTruthy();
    expect(within(night).queryByRole("link", { name: "See it on the rack" })).toBeNull();
  });

  it("says a refusal inside the card", async () => {
    mocks.deletePiece.mockRejectedValue(
      new Error("Someone has ordered this piece, so it stays with your saved pieces. It's off the rack."),
    );
    const draft = card("Lime Draft");
    fireEvent.click(within(draft).getByRole("button", { name: "Delete draft: Lime Draft" }));
    expect(within(draft).getByText("Delete this draft for good?")).toBeTruthy();
    fireEvent.click(within(draft).getByRole("button", { name: "Delete" }));
    const said = await within(draft).findByRole("status");
    expect(said.textContent).toMatch(/Someone has ordered this piece/);
    expect(card("Lime Draft")).toBeTruthy();
  });

  it("shows Take it off the rack again when the draft went back up in another tab", async () => {
    mocks.deletePiece.mockRejectedValue(new Error("Take it off the rack first, then delete it."));
    const draft = card("Lime Draft");
    fireEvent.click(within(draft).getByRole("button", { name: "Delete draft: Lime Draft" }));
    fireEvent.click(within(draft).getByRole("button", { name: "Delete" }));
    expect((await within(draft).findByRole("status")).textContent).toMatch(/Take it off the rack first/);
    expect(within(draft).getByText("On the rack")).toBeTruthy();
    expect(within(draft).getByRole("button", { name: "Take it off the rack: Lime Draft" })).toBeTruthy();
  });

  it("removes a deleted draft from the grid", async () => {
    mocks.deletePiece.mockResolvedValue({ deleted: true });
    const draft = card("Lime Draft");
    fireEvent.click(within(draft).getByRole("button", { name: "Delete draft: Lime Draft" }));
    fireEvent.click(within(draft).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Lime Draft")).toBeNull());
    expect(mocks.deletePiece).toHaveBeenCalledWith({ data: { designId: "p2" } });
  });

  it("shows a draft with no picture as its garment colour, not an empty box", () => {
    const draft = card("Lime Draft");
    const swatch = within(draft).getByTestId("colour-square");
    expect(swatch.style.backgroundColor).toBeTruthy();
    expect(swatch.textContent).toBe("Heavyweight Tee");
    expect(within(draft).queryByRole("img")).toBeNull();
  });
});
