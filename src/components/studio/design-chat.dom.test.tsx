import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { workedExampleFor, type ChatOp, type LocalDesign } from "@/lib/studio/chat";
import { DesignChat } from "./design-chat";

/** The chat panel signed out, so every answer comes from the no-AI reader. */

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/ai/use-paid-ai", () => ({
  usePaidAiAccess: () => ({ signedOut: true, pending: false, blocked: true }),
}));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: null, isPending: false }),
}));
vi.mock("@/lib/ai/design-chat", () => ({
  aiAllowance: vi.fn(),
  designChat: vi.fn(),
}));

const design = (): LocalDesign => ({
  canvas: {
    placement: "front",
    selected: "tagline",
    spots: {
      front: [
        { id: "tagline", type: "text", text: "YOUR NAME", font: "Archivo Black", color: "#d6ff3c", x: 0.5, y: 0.3, scale: 1, rotation: -8 },
      ],
    },
  },
  blank: { id: "hoodie-pullover", name: "Premium Pullover Hoodie", type: "Hoodie" },
  blanks: [{ id: "hoodie-pullover", name: "Premium Pullover Hoodie", type: "Hoodie" }],
  colors: [{ name: "Black", hex: "#0c0c0c" }],
  color: { name: "Black", hex: "#0c0c0c" },
});

function panel(kit: { id: string; name: string } | null) {
  const run = vi.fn(async (ops: ChatOp[]) => ({ changed: ops.length, skipped: [] }));
  const view = render(
    <DesignChat
      ready
      context={() => null}
      local={design}
      run={run}
      drawArt={async () => null}
      cheyBlankId="hoodie-pullover"
      kit={kit}
    />,
  );
  return { run, view };
}

const chips = () => screen.getAllByRole("button").filter((button) => button.closest('[aria-label="Try saying"]'));

afterEach(() => {
  vi.useRealTimers();
});

describe("the chat panel for a designer with no kit", () => {
  it("shows none of Chicago or Chey Society", async () => {
    const { run, view } = panel(null);
    const banned = /Watch it work|CHEY SOCIETY|Chey Society example|Chicago|skyline/i;
    expect(view.container.textContent).not.toMatch(banned);
    // After a message, and with an ask the reader doesn't get, still nothing.
    fireEvent.change(screen.getByLabelText("Tell the studio what to change"), {
      target: { value: "make it look like a summer in Lisbon" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText(/without the AI/);
    expect(view.container.textContent).not.toMatch(banned);
    expect(run).toHaveBeenCalledWith([]);
  });

  it("makes an edit with every suggestion, with no AI", async () => {
    const { run } = panel(null);
    const lines = chips().map((chip) => chip.textContent ?? "");
    expect(lines).toHaveLength(6);
    for (const [index, line] of lines.entries()) {
      fireEvent.click(screen.getByRole("button", { name: line }));
      await waitFor(() => expect(run).toHaveBeenCalledTimes(index + 1));
      const ops = run.mock.calls[index]![0];
      // More than turning the screen to a spot: a real change to the piece.
      expect(ops.some((op) => op.op !== "show_spot"), line).toBe(true);
      expect(ops.some((op) => op.op === "add_stamp"), line).toBe(false);
      await waitFor(() => expect(screen.getByRole("button", { name: line }).hasAttribute("disabled")).toBe(false));
    }
  });
});

describe("the chat panel for Chey Society's designer", () => {
  const chey = { id: "chey-society", name: "Chey Society" };

  it("keeps the skyline suggestion, and the reader draws it", async () => {
    const { run } = panel(chey);
    fireEvent.click(screen.getByRole("button", { name: "Put the Chicago skyline on the back" }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(run.mock.calls[0]![0]).toContainEqual(expect.objectContaining({ op: "add_stamp", stamp: "chicago-skyline" }));
  });

  it("shows the worked example and plays its four turns", async () => {
    vi.useFakeTimers();
    const { run } = panel(chey);
    expect(screen.getByText("Watch it work")).toBeTruthy();
    expect(screen.getByText("CHEY SOCIETY")).toBeTruthy();
    fireEvent.click(screen.getByText("Watch it work").closest("button")!);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    const turns = workedExampleFor(chey)!.turns("hoodie-pullover");
    expect(run.mock.calls.map(([ops]) => ops)).toEqual(turns.map((turn) => turn.ops));
    expect(screen.getByRole("button", { name: "Chey Society example" })).toBeTruthy();
  });
});
