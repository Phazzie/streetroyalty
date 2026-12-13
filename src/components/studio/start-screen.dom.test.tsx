import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PieceShelf } from "@/lib/pod/piece-cards";
import type { IdeaCard, StudioStart } from "@/lib/studio/ideas";

/**
 * The start screen with the network and the canvas mocked: which looks it asks for, what
 * it falls back to, and what it hands the studio when a card is picked.
 */
const mocks = vi.hoisted(() => ({
  session: { user: null as { id: string } | null, isPending: false },
  ideaCards: vi.fn(),
  allPieces: vi.fn(),
  loadPixels: vi.fn(),
}));

vi.mock("@/lib/studio/ideas-api", () => ({ ideaCards: mocks.ideaCards }));
vi.mock("@/lib/studio/pieces-api", () => ({ allPieces: mocks.allPieces }));
vi.mock("@/lib/auth/use-current-user", () => ({ useCurrentUserState: () => mocks.session }));
vi.mock("@/lib/gfx/canvas", () => ({
  fitPng: () => "data:image/png;base64,LOGO",
  loadPixels: mocks.loadPixels,
}));
vi.mock("@/lib/images", () => ({
  readFileAsDataUrl: async () => "data:image/png;base64,RAW",
  compressDataUrl: async () => "data:image/jpeg;base64,LOGO",
}));
vi.mock("@/components/studio/look-preview", () => ({
  LookPreview: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const { StartScreen } = await import("./start-screen.tsx");
const { forgetAllPieces } = await import("@/lib/studio/pieces-cache");

const tee = {
  id: "house-tee",
  printfulId: "586",
  name: "Heavyweight Tee",
  maker: "Comfort",
  group: "tees" as const,
  shape: "tee",
  spots: [{ placement: "front", title: "Front", extraCents: 0 }],
  colors: [
    { name: "Black", hex: "#111111" },
    { name: "White", hex: "#ffffff" },
  ],
  sizes: "S–3XL",
  fromCents: 3500,
  house: true,
};
const hoodie = {
  ...tee,
  id: "house-hoodie",
  name: "Pullover Hoodie",
  group: "hoodies" as const,
  shape: "hoodie",
};
const SHELVES: PieceShelf[] = [
  { key: "tees", title: "Tees", pieces: [tee] },
  { key: "hoodies", title: "Hoodies", pieces: [hoodie] },
];

const claudeCard: IdeaCard = {
  id: "claude-0",
  title: "Neon tiger",
  pitch: "A tiger in tube light.",
  piece: { id: "house-hoodie", name: "Pullover Hoodie", shape: "hoodie" },
  color: { name: "Black", hex: "#111111" },
  placement: "front",
  ops: [{ op: "add_text", spot: "front", text: "TIGER", color: "#ff2d95" }],
  art: null,
  by: "claude",
};

function renderStart() {
  const onPick = vi.fn<(start: StudioStart) => void>();
  const onSkip = vi.fn();
  render(<StartScreen onPick={onPick} onSkip={onSkip} />);
  return { onPick, onSkip };
}

beforeEach(() => {
  window.sessionStorage.clear();
  forgetAllPieces();
  mocks.session = { user: null, isPending: false };
  mocks.allPieces.mockReset();
  mocks.allPieces.mockResolvedValue({ shelves: SHELVES, count: 2 });
  mocks.ideaCards.mockReset();
  mocks.loadPixels.mockReset();
});

afterEach(() => {
  // Leave no deck behind for the next test.
  const over = screen.queryByRole("button", { name: /Start over/ });
  if (over) fireEvent.click(over);
});

describe("the start screen", () => {
  it("reads the catalog once for two mounts in a tab, and again after a failed read", async () => {
    mocks.allPieces.mockReset();
    mocks.allPieces
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ shelves: SHELVES, count: 2 });
    renderStart();
    await waitFor(() => expect(mocks.allPieces).toHaveBeenCalledTimes(1));
    cleanup();
    renderStart();
    await waitFor(() => expect(mocks.allPieces).toHaveBeenCalledTimes(2));
    cleanup();
    renderStart();
    cleanup();
    renderStart();
    await act(async () => {});
    expect(mocks.allPieces).toHaveBeenCalledTimes(2);
  });

  it("offers the three ways in and a way past it", async () => {
    const { onSkip } = renderStart();
    expect(screen.getByRole("heading", { name: /Start with what you/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /I have a logo/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /I have an idea/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Surprise me/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open the full studio/ }));
    expect(onSkip).toHaveBeenCalled();
    await screen.findByRole("option", { name: "Pullover Hoodie" });
  });

  it("gives a signed-out visitor the house looks without asking the AI, and hands a picked one on", async () => {
    const { onPick } = renderStart();
    fireEvent.click(screen.getByRole("button", { name: /Surprise me/ }));
    const use = await screen.findAllByRole("button", { name: "Use this look" });
    expect(use).toHaveLength(6);
    expect(mocks.ideaCards).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/Sign in and Claude/);
    fireEvent.click(use[1]!);
    const start = onPick.mock.calls[0]![0];
    expect(start.kind).toBe("idea");
    expect(["house-tee", "house-hoodie"]).toContain(start.card.piece.id);
  });

  it("asks Claude with the designer's words when signed in, and asks again for more", async () => {
    mocks.session = { user: { id: "u1" }, isPending: false };
    mocks.ideaCards.mockResolvedValue({ ok: true, cards: [claudeCard], textLeft: 40 });
    const { onPick } = renderStart();
    fireEvent.click(screen.getByRole("button", { name: /I have an idea/ }));
    fireEvent.change(screen.getByLabelText(/the idea/), { target: { value: "  a neon tiger  " } });
    fireEvent.click(screen.getByRole("button", { name: "Show me looks" }));
    await screen.findByRole("heading", { name: "Neon tiger" });
    expect(mocks.ideaCards).toHaveBeenCalledWith({
      data: { idea: "a neon tiger", pieceId: "", seed: 0 },
    });
    expect(screen.queryByRole("status")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Show me 6 more/ }));
    await waitFor(() =>
      expect(mocks.ideaCards).toHaveBeenLastCalledWith({
        data: { idea: "a neon tiger", pieceId: "", seed: 1 },
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use this look" }));
    expect(onPick).toHaveBeenCalledWith({ kind: "idea", card: claudeCard });
  });

  it("locks the looks to the piece picked below", async () => {
    mocks.session = { user: { id: "u1" }, isPending: false };
    mocks.ideaCards.mockResolvedValue({ ok: false, kind: "limit" });
    renderStart();
    await screen.findByRole("option", { name: "Pullover Hoodie" });
    fireEvent.change(screen.getByLabelText("Which piece the looks go on"), {
      target: { value: "house-hoodie" },
    });
    expect(screen.getByText(/Every look goes on the Pullover Hoodie/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Surprise me/ }));
    await screen.findAllByRole("button", { name: "Use this look" });
    expect(mocks.ideaCards).toHaveBeenCalledWith({
      data: { idea: "", pieceId: "house-hoodie", seed: 0 },
    });
    // Out of AI asks: the house looks, all on the locked piece, and a line saying why.
    expect(screen.getByRole("status").textContent).toMatch(/used up/);
    for (const preview of screen.getAllByRole("img"))
      expect(preview.getAttribute("aria-label")).toMatch(/Pullover Hoodie/);
  });

  it("falls back to the house looks when the call fails", async () => {
    mocks.session = { user: { id: "u1" }, isPending: false };
    mocks.ideaCards.mockRejectedValue(new Error("Network down"));
    renderStart();
    fireEvent.click(screen.getByRole("button", { name: /Surprise me/ }));
    expect(await screen.findAllByRole("button", { name: "Use this look" })).toHaveLength(6);
    expect(screen.getByRole("status").textContent).toMatch(/house looks/);
  });

  it("puts an uploaded logo on each piece and hands the picked one on with the picture", async () => {
    // A red mark on a see-through backdrop.
    const data = new Uint8ClampedArray(4 * 4 * 4);
    for (let at = 0; at < data.length; at += 4) data.set([200, 20, 20, 255], at);
    for (const corner of [0, 3, 12, 15]) data.set([0, 0, 0, 0], corner * 4);
    for (const edge of [1, 2, 4, 7, 8, 11, 13, 14]) data.set([0, 0, 0, 0], edge * 4);
    mocks.loadPixels.mockResolvedValue({ data, width: 4, height: 4 });
    const { onPick } = renderStart();
    const file = new File(["png"], "logo.png", { type: "image/png" });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Your logo"), { target: { files: [file] } });
    });
    const put = await screen.findAllByRole("button", { name: "Put it on this" });
    expect(put).toHaveLength(2);
    expect(screen.getByRole("heading", { name: /Where's it going/ })).toBeTruthy();
    fireEvent.click(put[0]!);
    const start = onPick.mock.calls[0]![0];
    expect(start).toMatchObject({
      kind: "logo",
      src: "data:image/png;base64,LOGO",
      card: { piece: { id: "house-tee" } },
    });
    // Red ink stands out most on white.
    expect(start.card.color.name).toBe("White");
  });

  it("brings the deck back after a full page load, such as signing in", async () => {
    const { onPick } = renderStart();
    fireEvent.click(screen.getByRole("button", { name: /Surprise me/ }));
    const titles = (await screen.findAllByRole("heading", { level: 3 })).map(
      (node) => node.textContent,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Use this look" })[0]!);
    expect(onPick).toHaveBeenCalled();
    // What the tab kept. This page's own memory is then wiped, as a reload would.
    const kept = window.sessionStorage.getItem("studio:last-deck");
    expect(kept).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Start over/ }));
    window.sessionStorage.setItem("studio:last-deck", kept!);
    cleanup();
    // A fresh page: no memory but the tab's.
    vi.resetModules();
    const fresh = await import("./start-screen.tsx");
    render(<fresh.StartScreen onPick={() => undefined} onSkip={() => undefined} />);
    await screen.findByRole("heading", { name: "Looks to start from" });
    expect(
      (await screen.findAllByRole("heading", { level: 3 })).map((node) => node.textContent),
    ).toEqual(titles);
  });

  it("keeps the asks-left line when an idea answer has no day", async () => {
    mocks.session = { user: { id: "u1" }, isPending: false };
    mocks.ideaCards.mockResolvedValue({ ok: true, cards: [claudeCard], textLeft: 2 });
    renderStart();
    fireEvent.click(screen.getByRole("button", { name: /I have an idea/ }));
    fireEvent.change(screen.getByLabelText(/the idea/), { target: { value: "a neon tiger" } });
    fireEvent.click(screen.getByRole("button", { name: "Show me looks" }));
    await screen.findByRole("heading", { name: "Neon tiger" });
    expect(screen.getByRole("status").textContent).toMatch(/2 more AI asks left today/);
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("shows the Claude meter after an idea answer that carries a day, and not the asks-left line", async () => {
    mocks.session = { user: { id: "u1" }, isPending: false };
    mocks.ideaCards.mockResolvedValue({
      ok: true,
      cards: [claudeCard],
      textLeft: 2,
      claudeDay: { spentUsd: 3.4, ofUsd: 15, resetsAt: "2026-12-14T00:00:00.000Z" },
    });
    renderStart();
    fireEvent.click(screen.getByRole("button", { name: /I have an idea/ }));
    fireEvent.change(screen.getByLabelText(/the idea/), { target: { value: "a neon tiger" } });
    fireEvent.click(screen.getByRole("button", { name: "Show me looks" }));
    await screen.findByRole("heading", { name: "Neon tiger" });
    expect(await screen.findByRole("meter")).toBeTruthy();
    expect(screen.queryByText(/more AI asks left today/)).toBeNull();
  });

  it("turns away a file that isn't a picture", async () => {
    renderStart();
    const file = new File(["%PDF"], "logo.pdf", { type: "application/pdf" });
    await act(async () => {
      fireEvent.change(screen.getByLabelText("Your logo"), { target: { files: [file] } });
    });
    expect(screen.getByRole("status").textContent).toMatch(/not a picture/);
    expect(screen.queryByRole("button", { name: "Put it on this" })).toBeNull();
  });
});
