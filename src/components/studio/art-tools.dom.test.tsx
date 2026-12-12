import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Make-art is a paid call. A signed-out visitor sees a sign-in prompt and the
 * request is never sent. A signed-in visitor's refusal from the server is the
 * same prompt, not the raw Unauthorized error.
 */

const mocks = vi.hoisted(() => ({
  generateArt: vi.fn(),
  generateLook: vi.fn(),
  aiAllowance: vi.fn(),
  session: { user: null as { id: string } | null, isPending: false },
}));

vi.mock("@/lib/ai/art", () => ({ generateArt: mocks.generateArt }));
vi.mock("@/lib/lab-api", () => ({ generateLook: mocks.generateLook }));
vi.mock("@/lib/ai/design-chat", () => ({ aiAllowance: mocks.aiAllowance }));
vi.mock("@/lib/store", () => ({
  hydrate: vi.fn(),
  useLab: (pick: (state: { refs: never[] }) => unknown) => pick({ refs: [] }),
}));
vi.mock("@/lib/gfx/canvas", () => ({
  fitPng: (pixels: unknown) => pixels,
  garmentPreview: async () => "data:image/png;base64,AAAA",
  loadPixels: vi.fn(),
  urlToDataUrl: vi.fn(),
}));
vi.mock("@/lib/gfx/effects", () => ({
  halftone: vi.fn(),
  hexToRgb: vi.fn(),
  inkLightMarks: vi.fn(),
  knockout: (pixels: unknown) => pixels,
  oneColor: vi.fn(),
}));
vi.mock("@/lib/tryon/garment", () => ({ placementWords: () => "a front print" }));
vi.mock("@/lib/tryon/reference", () => ({ mockupReference: vi.fn() }));
vi.mock("@/lib/tryon/faces", () => ({ tryOnFaces: async () => ({ images: [], yours: false }) }));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => mocks.session,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}));

const { ArtMaker, WornPreview } = await import("./art-tools.tsx");

const FRONT = { placement: "front", title: "Front" };

function renderMaker(
  onNote: (text: string) => void = () => undefined,
  onArt: (src: string, original: string, spot: string) => "here" | "away" | "moved" | "full" = () => "here",
) {
  return render(<ArtMaker full={false} spot={FRONT} onArt={onArt} onNote={onNote} />);
}

function submitIdea() {
  const input = screen.getByLabelText("Make art");
  fireEvent.change(input, { target: { value: "a crown" } });
  const form = input.closest("form");
  if (!form) throw new Error("missing form");
  fireEvent.submit(form);
}

beforeEach(() => {
  mocks.generateArt.mockReset();
  mocks.generateLook.mockReset();
  mocks.aiAllowance.mockReset().mockResolvedValue({ live: true, text: 40, image: 7, pictures: true });
  mocks.session = { user: null, isPending: false };
});

describe("make art while signed out", () => {
  it("shows a sign-in prompt and does not call the picture maker", () => {
    renderMaker();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(screen.getByText(/Sign in to draw/)).toBeTruthy();
    submitIdea();
    expect(mocks.generateArt).not.toHaveBeenCalled();
  });

  it("waits out a session that is still loading", () => {
    mocks.session = { user: null, isPending: true };
    renderMaker();
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
  });

  it("draws for a signed-in account", async () => {
    mocks.session = { user: { id: "ada" }, isPending: false };
    mocks.generateArt.mockResolvedValue({ ok: false, kind: "limit" });
    const notes: string[] = [];
    renderMaker((text) => notes.push(text));
    submitIdea();
    await waitFor(() =>
      expect(mocks.generateArt).toHaveBeenCalledWith({ data: { idea: "a crown", style: "ink" } }),
    );
    expect(notes.join(" ")).not.toMatch(/Unauthorized/);
  });

  it("turns a signed-out refusal into the sign-in prompt", async () => {
    mocks.session = { user: { id: "ada" }, isPending: false };
    mocks.generateArt.mockRejectedValue(
      Object.assign(new Error("Unauthorized"), { status: 401, name: "UnauthorizedError" }),
    );
    const notes: string[] = [];
    renderMaker((text) => notes.push(text));
    submitIdea();
    await waitFor(() => expect(notes.join(" ")).toMatch(/Sign in to draw/));
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(notes.join(" ")).not.toMatch(/Unauthorized/);
  });
});

describe("art that arrives after the designer moved to another spot", () => {
  it("lands on the spot it was asked for, and says where", async () => {
    mocks.session = { user: { id: "ada" }, isPending: false };
    let finish: (value: unknown) => void = () => undefined;
    mocks.generateArt.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const notes: string[] = [];
    const onArt = vi.fn((_src: string, _original: string, _spot: string) => "away" as const);
    const view = renderMaker((text) => notes.push(text), onArt);
    submitIdea();
    // The designer moves to the back while the art draws.
    view.rerender(
      <ArtMaker full={false} spot={{ placement: "back", title: "Back" }} onArt={onArt} onNote={(text) => notes.push(text)} />,
    );
    finish({ ok: true, image: "data:image/png;base64,AAAA" });
    await waitFor(() => expect(onArt).toHaveBeenCalled());
    expect(onArt.mock.calls[0]?.[2]).toBe("front");
    await waitFor(() => expect(notes.at(-1)).toMatch(/on the front, where you asked for it/));
  });
});

describe("see it worn", () => {
  function renderWorn() {
    return render(
      <WornPreview
        ready
        exportPrint={async () => "data:image/png;base64,AAAA"}
        colorHex="#111111"
        colorName="Black"
        productType="tee"
        placement="front"
        onNote={() => undefined}
      />,
    );
  }

  beforeEach(() => {
    mocks.session = { user: { id: "ada" }, isPending: false };
  });

  it("says what it costs and spends nothing until Make it", async () => {
    mocks.generateLook.mockResolvedValue({ ok: true, image: "data:image/jpeg;base64,BBBB" });
    renderWorn();
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "See it worn" }));
    expect(await screen.findByText("It uses 1 of your 7 AI pictures left today.")).toBeTruthy();
    expect(mocks.generateLook).not.toHaveBeenCalled();
    expect(screen.getByText("It uses 1 of your 7 AI pictures left today.").getAttribute("aria-live")).toBe("polite");
    fireEvent.click(screen.getByRole("button", { name: "Make it" }));
    await waitFor(() => expect(mocks.generateLook).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/AI pictures left today/)).toBeNull();
    // The count is read again once the picture is back.
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalledTimes(2));
    const again = await screen.findByRole("button", { name: "Try again" });
    // Focus comes back to the button once the picture is done.
    await waitFor(() => expect(document.activeElement).toBe(again));
  });

  it("spends nothing if the design empties while the question is open", async () => {
    const props = {
      exportPrint: async () => "data:image/png;base64,AAAA",
      colorHex: "#111111",
      colorName: "Black",
      productType: "tee",
      placement: "front",
      onNote: () => undefined,
    };
    const view = render(<WornPreview ready {...props} />);
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "See it worn" }));
    await screen.findByRole("button", { name: "Make it" });
    // The last layer is deleted in the Layers panel, which is still showing.
    view.rerender(<WornPreview ready={false} {...props} />);
    expect(screen.getByText("Add something to wear first.")).toBeTruthy();
    const make = screen.getByRole("button", { name: "Make it" }) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    fireEvent.click(make);
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("closes the question on Not now without a call", async () => {
    renderWorn();
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "See it worn" }));
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByText(/AI pictures left today/)).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "See it worn" }));
    expect(screen.queryByRole("button", { name: "Make it" })).toBeNull();
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("can't be made with no pictures left today", async () => {
    mocks.aiAllowance.mockResolvedValue({ live: true, text: 40, image: 0, pictures: true });
    renderWorn();
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "See it worn" }));
    expect(await screen.findByText("No AI pictures left today. They come back tomorrow.")).toBeTruthy();
    const make = screen.getByRole("button", { name: "Make it" }) as HTMLButtonElement;
    expect(make.disabled).toBe(true);
    fireEvent.click(make);
    expect(mocks.generateLook).not.toHaveBeenCalled();
  });

  it("says pictures are off, not used up, when the picture key is missing", async () => {
    mocks.aiAllowance.mockResolvedValue({ live: true, text: 40, image: 0, pictures: false });
    renderWorn();
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalled());
    fireEvent.click(screen.getByRole("button", { name: "See it worn" }));
    expect(await screen.findByText("AI pictures are off right now.")).toBeTruthy();
    expect(screen.queryByText(/come back tomorrow/)).toBeNull();
    expect((screen.getByRole("button", { name: "Make it" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("goes straight to the server when no AI is set up, which answers unavailable", async () => {
    mocks.aiAllowance.mockResolvedValue({ live: false, text: 0, image: 0, pictures: false });
    mocks.generateLook.mockResolvedValue({ ok: false, kind: "unavailable" });
    renderWorn();
    await waitFor(() => expect(mocks.aiAllowance).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole("button", { name: "See it worn" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "See it worn" }));
    await waitFor(() => expect(mocks.generateLook).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("button", { name: "Make it" })).toBeNull();
  });

  it("asks nothing for a signed-out visitor and makes no call", () => {
    mocks.session = { user: null, isPending: false };
    renderWorn();
    expect(screen.getByText(/Sign in to see this piece worn/)).toBeTruthy();
    expect(mocks.aiAllowance).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "See it worn" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
