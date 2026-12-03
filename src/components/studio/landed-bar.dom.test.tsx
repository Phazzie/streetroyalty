import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Studio } from "@/components/studio/use-studio";
import {
  houseIdeas,
  landingOps,
  logoCards,
  type IdeaPiece,
  type StudioStart,
} from "@/lib/studio/ideas";

const mocks = vi.hoisted(() => ({
  session: { user: { id: "u1" } as { id: string } | null, isPending: false },
}));
vi.mock("@/lib/auth/use-current-user", () => ({ useCurrentUserState: () => mocks.session }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    search,
    children,
    className,
    onClick,
  }: {
    to: string;
    search?: { next?: string };
    children: ReactNode;
    className?: string;
    onClick?: () => void;
  }) => (
    <a
      href={search?.next ? `${to}?next=${search.next}` : to}
      className={className}
      onClick={onClick}
    >
      {children}
    </a>
  ),
}));

const { LandedBar } = await import("./landed-bar.tsx");
const { useStartLanding } = await import("./use-start-landing.ts");

const tee: IdeaPiece = {
  id: "house-tee",
  name: "Heavyweight Tee",
  group: "tees",
  shape: "tee",
  house: true,
  colors: [{ name: "Black", hex: "#111111" }],
  spots: [{ placement: "front", title: "Front", extraCents: 0 }],
};

/** Just the parts of the studio the landing touches. */
function fakeStudio(ready: boolean) {
  const studio = {
    chat: {
      ready,
      applyDesignOps: vi.fn(async () => ({ changed: 1, skipped: [] })),
      drawArt: vi.fn(async () => null as string | null),
    },
    actions: { addArt: vi.fn() },
    keep: { title: "Night shift tee", setTitle: vi.fn(), onPublish: vi.fn(async () => undefined) },
    status: { busy: false, note: "" },
  };
  return studio as typeof studio & Studio;
}

beforeEach(() => {
  mocks.session = { user: { id: "u1" }, isPending: false };
});

describe("landing a picked look", () => {
  it("waits for the blank, then puts the look on once and names the piece", async () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const start: StudioStart = { kind: "idea", card: card! };
    const waiting = fakeStudio(false);
    const { rerender } = renderHook(({ studio }) => useStartLanding(studio, start), {
      initialProps: { studio: waiting },
    });
    expect(waiting.chat.applyDesignOps).not.toHaveBeenCalled();
    const open = fakeStudio(true);
    await act(async () => rerender({ studio: open }));
    expect(open.chat.applyDesignOps).toHaveBeenCalledWith(landingOps(start));
    expect(open.keep.setTitle).toHaveBeenCalledWith(card!.title);
    expect(open.actions.addArt).not.toHaveBeenCalled();
    await act(async () => rerender({ studio: fakeStudio(true) }));
    expect(open.chat.applyDesignOps).toHaveBeenCalledTimes(1);
  });

  it("adds a logo as a picture after the colour and spot are set", async () => {
    const [card] = logoCards([tee], "#ff0000", true);
    const start: StudioStart = { kind: "logo", card: card!, src: "data:image/png;base64,LOGO" };
    const studio = fakeStudio(true);
    await act(async () => {
      renderHook(() => useStartLanding(studio, start));
    });
    expect(studio.chat.applyDesignOps).toHaveBeenCalledWith(landingOps(start));
    expect(studio.actions.addArt).toHaveBeenCalledWith(start.src, start.src);
    expect(studio.keep.setTitle).toHaveBeenCalledWith("Logo tee");
  });
});

describe("the bar above a landed look", () => {
  it("holds Publish while the look's picture is drawing, so the piece never goes up without it", async () => {
    const [card] = houseIdeas([tee], "a tiger made of neon for my brother");
    const studio = fakeStudio(true);
    let finish: (value: string | null) => void = () => undefined;
    studio.chat.drawArt.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    render(
      <LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={() => undefined} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Draw the picture/ }));
    const publish = screen.getByRole("button", { name: "Publish it" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    await act(async () => finish(null));
    expect(publish.disabled).toBe(false);
  });

  it("publishes, renames, and goes back to the looks", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const studio = fakeStudio(true);
    const onBack = vi.fn();
    render(<LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish it" }));
    expect(studio.keep.onPublish).toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Mine now" } });
    expect(studio.keep.setTitle).toHaveBeenCalledWith("Mine now");
    fireEvent.click(screen.getByRole("button", { name: /Other looks/ }));
    expect(onBack).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Draw the picture/ })).toBeNull();
  });

  it("draws the look's one picture on a yes, and says why when it can't", async () => {
    const [card] = houseIdeas([tee], "a tiger made of neon for my brother");
    expect(card!.art).not.toBeNull();
    const studio = fakeStudio(true);
    studio.chat.drawArt
      .mockResolvedValueOnce("That's today's AI pictures used up.")
      .mockResolvedValueOnce(null);
    render(
      <LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={() => undefined} />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /Draw the picture/ })),
    );
    expect(studio.chat.drawArt).toHaveBeenCalledWith(card!.art);
    expect(screen.getByRole("status").textContent).toMatch(/used up/);
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /Draw the picture/ })),
    );
    expect(screen.queryByRole("button", { name: /Draw the picture/ })).toBeNull();
  });

  it("asks a signed-out visitor to sign in instead of publishing or drawing", () => {
    mocks.session = { user: null, isPending: false };
    const [card] = houseIdeas([tee], "a tiger made of neon for my brother");
    render(
      <LandedBar
        studio={fakeStudio(true)}
        start={{ kind: "idea", card: card! }}
        onBack={() => undefined}
      />,
    );
    const link = screen.getByRole("link", { name: "Sign in to publish" });
    // Back to the same piece after sign-in, with the look kept for the trip.
    expect(link.getAttribute("href")).toBe("/login?next=/studio?piece=house-tee");
    fireEvent.click(link);
    expect(JSON.parse(window.sessionStorage.getItem("studio:pending-look") ?? "null")).toMatchObject({
      kind: "idea",
      card: { id: card!.id },
    });
    expect(screen.queryByRole("button", { name: /Publish it|Draw the picture/ })).toBeNull();
  });
});
