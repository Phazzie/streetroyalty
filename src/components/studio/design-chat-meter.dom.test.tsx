import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatOp, LocalDesign } from "@/lib/studio/chat";
import { DesignChat } from "./design-chat";

const mocks = vi.hoisted(() => ({
  aiAllowance: vi.fn(),
  designChat: vi.fn(),
  myClaudeDay: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/ai/use-paid-ai", () => ({
  usePaidAiAccess: () => ({ signedOut: false, pending: false, blocked: false }),
}));
vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: { id: "ada" }, isPending: false }),
}));
vi.mock("@/lib/ai/design-chat", () => ({
  aiAllowance: mocks.aiAllowance,
  designChat: mocks.designChat,
}));
vi.mock("@/lib/ai/claude-day", () => ({
  myClaudeDay: mocks.myClaudeDay,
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

function panel() {
  return render(
    <DesignChat
      ready
      context={() => ({
        blank: { id: "hoodie-pullover", name: "Premium Pullover Hoodie", type: "Hoodie" },
        blanks: [{ id: "hoodie-pullover", name: "Premium Pullover Hoodie", type: "Hoodie" }],
        color: "Black",
        colors: ["Black"],
        placement: "front",
        spots: [{ placement: "front", title: "Front" }],
        selected: "tagline",
        layers: {},
      })}
      local={design}
      run={vi.fn(async (ops: ChatOp[]) => ({ changed: ops.length, skipped: [] }))}
      drawArt={async () => null}
      cheyBlankId="hoodie-pullover"
      kit={null}
    />,
  );
}

beforeEach(() => {
  mocks.aiAllowance.mockReset().mockResolvedValue({ live: true, text: 40, image: 7, pictures: true });
  mocks.myClaudeDay.mockReset().mockResolvedValue(null);
  mocks.designChat.mockReset();
});

describe("the design chat header and the Claude meter", () => {
  it("keeps the chats-left line when there is no own day", async () => {
    panel();
    expect(await screen.findByText("40 AI chats left today")).toBeTruthy();
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("shows the meter instead of chats left when the server sends a day", async () => {
    mocks.myClaudeDay.mockResolvedValue({ spentUsd: 3.4, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" });
    panel();
    expect(await screen.findByRole("meter")).toBeTruthy();
    expect(screen.queryByText(/AI chats left today/)).toBeNull();
    expect(await screen.findByText("$3.40 of $15")).toBeTruthy();
  });

  it("updates the meter from the day an answer returns", async () => {
    mocks.myClaudeDay.mockResolvedValue({ spentUsd: 3.4, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" });
    mocks.designChat.mockResolvedValue({
      ok: true,
      reply: "Made the words red.",
      ops: [],
      textLeft: 39,
      claudeDay: { spentUsd: 3.55, ofUsd: 15, resetsAt: "2099-01-01T00:00:00.000Z" },
    });
    panel();
    await screen.findByText("$3.40 of $15");
    fireEvent.change(screen.getByLabelText("Tell the studio what to change"), { target: { value: "make the words red" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByText("$3.55 of $15")).toBeTruthy());
  });
});
