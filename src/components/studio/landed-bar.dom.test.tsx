import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Studio } from "@/components/studio/use-studio";
import { issuesVerdict, type DesignIssue } from "@/lib/studio/design-check";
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

const OFF_CENTRE: DesignIssue = {
  id: "off-centre:front",
  kind: "off-centre",
  level: "warn",
  spot: "front",
  title: "Not centred",
  say: "The design sits 2 inches left of centre, so it will look crooked when it's worn.",
  fix: { label: "Centre it", ops: [{ op: "edit", layer: "t1", x: 0.5 }] },
  by: "rules",
};

/** Just the parts of the studio the landing touches. */
function fakeStudio(ready: boolean, issues: DesignIssue[] = []) {
  const studio = {
    chat: {
      ready,
      applyDesignOps: vi.fn(async () => ({ changed: 1, skipped: [] as string[] })),
      drawArt: vi.fn(async () => null as string | null),
    },
    actions: { addArt: vi.fn() },
    keep: {
      title: "Night shift tee",
      setTitle: vi.fn(),
      onPublish: vi.fn(async () => undefined),
      blurb: "",
      setBlurb: vi.fn(),
      tags: [] as string[],
      setTags: vi.fn(),
      plainListing: { name: "Night shift tee", description: "Plain words.", tags: ["tee"] },
    },
    status: { busy: false, note: "", setNote: vi.fn() },
    check: {
      verdict: issuesVerdict(issues),
      printOverride: false,
      setPrintOverride: vi.fn(),
      issues,
      spotsChecked: [{ placement: "front", title: "Front", layers: [{ id: "t1" }] }],
    },
    lookOver: { issues, level: issuesVerdict(issues), offered: true, verdict: "", looked: false, looking: false, note: "", run: vi.fn(async () => undefined) },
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
    expect(screen.queryByRole("button", { name: /Publish it|Draw the picture|look it over/ })).toBeNull();
  });
  it("lists what will print badly, and one tap puts the fix on as one undo step", async () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const studio = fakeStudio(true, [OFF_CENTRE]);
    render(<LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={() => undefined} />);
    expect(screen.getByText("One thing to look at before it goes up.")).toBeTruthy();
    expect(screen.getByText(/2 inches left of centre/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Centre it →" })));
    expect(studio.chat.applyDesignOps).toHaveBeenCalledTimes(1);
    expect(studio.chat.applyDesignOps).toHaveBeenCalledWith(OFF_CENTRE.fix!.ops);
    expect(studio.status.setNote).toHaveBeenCalledWith("Centre it: done. Undo puts it back.");
  });

  it("lets a failed check be published over right here, without the full studio", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const fail: DesignIssue = { ...OFF_CENTRE, id: "contrast:front:t1", kind: "contrast", level: "fail", title: "Words disappear" };
    const studio = fakeStudio(true, [fail]);
    render(<LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={() => undefined} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Publish anyway/ }));
    expect(studio.check.setPrintOverride).toHaveBeenCalledWith(true);
  });

  it("offers no publish-anyway over a clash, says what to fix, and takes back an earlier tick", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const clash: DesignIssue = {
      id: "clash:back:label_outside",
      kind: "clash",
      level: "fail",
      spot: "label_outside",
      title: "Can't print both",
      say: "Printful prints the Back or the Outside label, not both on one piece.",
      by: "rules",
    };
    const studio = fakeStudio(true, [clash]);
    studio.check.printOverride = true;
    render(<LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={() => undefined} />);
    const look = within(screen.getByRole("region", { name: "Your look" }));
    expect(look.queryByRole("checkbox", { name: /Publish anyway/ })).toBeNull();
    expect(look.getByText("Fix this first: Printful can't print both spots.")).toBeTruthy();
    expect(studio.check.setPrintOverride).toHaveBeenCalledWith(false);
  });

  it("asks for something to print on an empty piece instead of a publish-anyway", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const empty: DesignIssue = { id: "empty", kind: "empty", level: "fail", spot: "front", title: "Nothing to print", say: "Add words or a picture first.", by: "rules" };
    render(<LandedBar studio={fakeStudio(true, [empty])} start={{ kind: "idea", card: card! }} onBack={() => undefined} />);
    const look = within(screen.getByRole("region", { name: "Your look" }));
    expect(look.queryByRole("checkbox")).toBeNull();
    expect(look.getByText("Add something to print first.")).toBeTruthy();
  });

  it("has Claude look it over for a signed-in designer, and keeps the listing a tap away", () => {
    const [card] = houseIdeas([tee], "NO SLEEP");
    const studio = fakeStudio(true);
    render(<LandedBar studio={studio} start={{ kind: "idea", card: card! }} onBack={() => undefined} />);
    expect(screen.getByText("Clean. It prints the way it looks.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Look it over · 1 AI ask/ }));
    expect(studio.lookOver.run).toHaveBeenCalled();
    expect(screen.getByText(/draft ready/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Mine." } });
    expect(studio.keep.setBlurb).toHaveBeenCalledWith("Mine.");
    expect((screen.getByLabelText("Description") as HTMLTextAreaElement).placeholder).toBe("Plain words.");
  });
});
