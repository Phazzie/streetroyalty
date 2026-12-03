import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { useAiPrompt } from "@/components/ai/use-paid-ai";

/**
 * "Clean it up": the button says what is happening, the result shows before and after,
 * the path, the steps and their cost, and Undo puts the picture back.
 */

const mocks = vi.hoisted(() => ({ cleanUpLayer: vi.fn(), naturalSize: vi.fn() }));

vi.mock("@/lib/studio/clean-up", () => ({ cleanUpLayer: mocks.cleanUpLayer }));
vi.mock("@/lib/gfx/canvas", () => ({ naturalSize: mocks.naturalSize }));
vi.mock("@/components/ai/sign-in-call", () => ({ SignInCall: () => <p>Sign in to use this</p> }));

const { CleanUpCard } = await import("./clean-up-card.tsx");

const ai = (over: Partial<ReturnType<typeof useAiPrompt>> = {}) =>
  ({ blocked: false, signedOut: false, showSignIn: false, refused: () => false, ...over }) as ReturnType<typeof useAiPrompt>;

let renders = 0;

function renderCard(over: Partial<Parameters<typeof CleanUpCard>[0]> = {}) {
  renders += 1;
  const props = {
    layerId: `layer-${renders}`,
    src: "data:image/png;base64,SHOWN",
    original: "data:image/png;base64,ORIG",
    ai: ai(),
    onClean: vi.fn(),
    onRestore: vi.fn(),
    onNote: vi.fn(),
    ...over,
  };
  const view = render(<CleanUpCard {...props} />);
  return Object.assign(props, { unmount: view.unmount });
}

describe("CleanUpCard", () => {
  beforeEach(() => {
    mocks.cleanUpLayer.mockReset();
    mocks.naturalSize.mockReset().mockResolvedValue({ width: 600, height: 300 });
  });

  it("cleans a flat logo, shows what it did and what it cost, and can undo it", async () => {
    let step: (words: string) => void = () => undefined;
    let finish: (value: unknown) => void = () => undefined;
    mocks.cleanUpLayer.mockImplementation((_src: string, onStep: (words: string) => void) => {
      step = onStep;
      return new Promise((resolve) => (finish = resolve));
    });
    const props = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Clean it up" }));
    await waitFor(() => expect(mocks.cleanUpLayer).toHaveBeenCalledWith("data:image/png;base64,ORIG", expect.any(Function)));
    step("Tracing clean lines");
    await screen.findByRole("button", { name: "Tracing clean lines…" });
    finish({
      ok: true,
      src: "data:image/png;base64,CLEAN",
      plan: { path: "flat", cut: true, say: "A red crown on white. I'll cut the white and trace it.", famous: "", by: "claude" },
      steps: ["removeBackground", "vectorize"],
      microUsd: 20_000,
      width: 3000,
      height: 1500,
    });

    expect(await screen.findByText("A red crown on white. I'll cut the white and trace it.")).toBeTruthy();
    expect(props.onClean).toHaveBeenCalledWith("data:image/png;base64,CLEAN");
    expect(screen.getByText("Flat logo")).toBeTruthy();
    expect(screen.getByText("Cutting the backdrop → Tracing clean lines · 2¢")).toBeTruthy();
    expect(screen.getByText('Before · sharp to 4"')).toBeTruthy();
    expect(screen.getByText('After · sharp to 20"')).toBeTruthy();
    expect(screen.getByAltText("After clean-up").getAttribute("src")).toBe("data:image/png;base64,CLEAN");

    fireEvent.click(screen.getByRole("button", { name: "Undo clean-up" }));
    expect(props.onRestore).toHaveBeenCalledWith("data:image/png;base64,SHOWN");
    expect(screen.getByRole("button", { name: "Clean it up" })).toBeTruthy();
  });

  it("leaves a clean picture alone for free and warns about a famous mark", async () => {
    mocks.cleanUpLayer.mockResolvedValue({
      ok: true,
      src: "data:image/png;base64,ORIG",
      plan: { path: "keep", cut: false, say: "Already crisp.", famous: "Nike", by: "claude" },
      steps: [],
      microUsd: 0,
      width: 600,
      height: 300,
    });
    const props = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Clean it up" }));
    expect(await screen.findByText("Already clean")).toBeTruthy();
    expect(props.onClean).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Undo clean-up" })).toBeNull();
    expect(screen.getByText(/This looks like Nike's mark/)).toBeTruthy();
  });

  it("puts a crop on the piece even when nothing paid ran, with a way back", async () => {
    mocks.cleanUpLayer.mockResolvedValue({
      ok: true,
      src: "data:image/png;base64,CROPPED",
      plan: { path: "keep", cut: false, say: "A logo inside a screenshot.", famous: "", by: "claude", crop: [0.1, 0.1, 0.9, 0.9] },
      steps: [],
      microUsd: 0,
      width: 2000,
      height: 1500,
    });
    const props = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Clean it up" }));
    expect(await screen.findByText("Trimmed the edges · free")).toBeTruthy();
    expect(screen.getByText("Trimmed")).toBeTruthy();
    expect(props.onClean).toHaveBeenCalledWith("data:image/png;base64,CROPPED");
    fireEvent.click(screen.getByRole("button", { name: "Undo clean-up" }));
    expect(props.onRestore).toHaveBeenCalledWith("data:image/png;base64,SHOWN");
  });

  it("waits for a clean-up still running when its layer is picked again, instead of paying twice", async () => {
    let finish: (value: unknown) => void = () => undefined;
    mocks.cleanUpLayer.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const first = renderCard({ layerId: "layer-again" });
    fireEvent.click(screen.getByRole("button", { name: "Clean it up" }));
    await waitFor(() => expect(mocks.cleanUpLayer).toHaveBeenCalledTimes(1));
    first.unmount();

    renderCard({ layerId: "layer-again" });
    const button = screen.getByRole("button", { name: /Still working on it/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(mocks.cleanUpLayer).toHaveBeenCalledTimes(1);

    finish({
      ok: true,
      src: "data:image/png;base64,CLEAN",
      plan: { path: "flat", cut: true, say: "A flat logo.", famous: "", by: "claude" },
      steps: ["removeBackground", "vectorize"],
      microUsd: 20_000,
      width: 3000,
      height: 3000,
    });
    expect(await screen.findByRole("button", { name: "Undo clean-up" })).toBeTruthy();
    expect(first.onClean).toHaveBeenCalledTimes(1);
  });

  it("passes on a refusal as a note", async () => {
    mocks.cleanUpLayer.mockResolvedValue({ ok: false, kind: "limit", message: "That's today's clean-ups used up." });
    const props = renderCard();
    fireEvent.click(screen.getByRole("button", { name: "Clean it up" }));
    await waitFor(() => expect(props.onNote).toHaveBeenCalledWith("That's today's clean-ups used up."));
    expect(props.onClean).not.toHaveBeenCalled();
  });

  it("asks a signed-out visitor to sign in and sends nothing", () => {
    renderCard({ ai: ai({ blocked: true, signedOut: true, showSignIn: true }) });
    expect(screen.getByText("Sign in to use this")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Clean it up (sign in)" });
    fireEvent.click(button);
    expect(mocks.cleanUpLayer).not.toHaveBeenCalled();
  });
});
