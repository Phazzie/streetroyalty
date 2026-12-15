import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatOp, LocalDesign } from "@/lib/studio/chat";
import { DesignChat } from "./design-chat";

const mocks = vi.hoisted(() => ({
  aiAllowance: vi.fn(),
  designChat: vi.fn(),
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

async function askForArt() {
  panel();
  await screen.findByText(/AI chats left today/);
  fireEvent.change(screen.getByLabelText("Tell the studio what to change"), {
    target: { value: "draw a moth" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Draw it" });
}

beforeEach(() => {
  mocks.aiAllowance.mockReset();
  mocks.designChat.mockReset().mockResolvedValue({
    ok: true,
    reply: "I can draw that.",
    textLeft: 39,
    ops: [{ op: "make_art", spot: "front", idea: "a moth", style: "ink" }],
  });
});

describe("the design chat picture offer", () => {
  it("says pictures are off, not used up, when there is no picture key", async () => {
    mocks.aiAllowance.mockResolvedValue({ live: true, text: 40, image: 0, pictures: false });
    await askForArt();
    expect(await screen.findByText(/AI pictures are off right now/)).toBeTruthy();
    expect(screen.queryByText(/AI pictures left today/)).toBeNull();
    expect((screen.getByRole("button", { name: "Draw it" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("still counts the pictures left when pictures are on", async () => {
    mocks.aiAllowance.mockResolvedValue({ live: true, text: 40, image: 7, pictures: true });
    await askForArt();
    expect(await screen.findByText(/7 AI pictures left today/)).toBeTruthy();
    expect(screen.queryByText(/AI pictures are off right now/)).toBeNull();
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "Draw it" }) as HTMLButtonElement).disabled).toBe(false);
    });
  });
});
