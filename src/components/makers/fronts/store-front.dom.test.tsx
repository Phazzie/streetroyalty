import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_KIT } from "@/lib/brand/kit";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { storeFace, type StoreFace } from "@/lib/social/store-face";
import type { MakerProfile, RackPiece } from "@/lib/social/types";
import { DEFAULT_LOOK, type StoreLook } from "@/lib/stores/look";
import { drawnFront, FRONT_VIEWS, StoreFront } from "./store-front.tsx";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    params,
    children,
    className,
  }: {
    params?: { slug?: string };
    children: ReactNode;
    className?: string;
  }) => (
    <a href={params?.slug ? `/rack/${params.slug}` : "/"} className={className}>
      {children}
    </a>
  ),
  useNavigate: () => () => undefined,
}));

vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUserState: () => ({ user: { id: "viewer" }, isPending: false }),
}));

vi.mock("@/lib/social/api", () => ({
  toggleCrown: () => Promise.resolve({ crowned: true, crowns: 4 }),
}));

const maker: MakerProfile = {
  id: "u1",
  handle: "bigmike",
  name: "Big Mike Customs",
  bio: "Hand-cut letters since 2019.",
  joinedAt: "2026-01-02T00:00:00.000Z",
  pieces: 2,
  followers: 7,
  following: 1,
  crowns: 3,
  followedByMe: false,
  isMe: false,
} as MakerProfile;

function piece(id: string, title: string): RackPiece {
  return {
    id,
    slug: `slug-${id}`,
    title,
    productName: "Heavy tee",
    colorName: "Black",
    mockupUrl: `/mock-${id}.png`,
    retailCents: 3200,
    currency: "usd",
    maker: { id: "u1", handle: "bigmike", name: "Big Mike Customs" },
    crowns: 3,
    crownedByMe: false,
    palette: ["#111111"],
  } as unknown as RackPiece;
}

const pieces = [piece("p1", "Cut Loose Tee"), piece("p2", "Paper Crown Tee")];

function draw(
  overrides: Partial<{
    face: StoreFace;
    look: StoreLook;
    pieces: RackPiece[];
    maker: MakerProfile;
    onCrown: (id: string, next: { crowned: boolean; crowns: number }) => void;
    ownerLink: ReactNode;
    footer: ReactNode;
    more: ReactNode;
    compact: boolean;
  }> = {},
) {
  return render(
    <StoreFront
      face={overrides.face ?? storeFace(DEFAULT_KIT)}
      look={overrides.look ?? DEFAULT_LOOK}
      maker={overrides.maker ?? maker}
      pieces={overrides.pieces ?? pieces}
      action={<button type="button">Follow</button>}
      onCrown={overrides.onCrown}
      ownerLink={overrides.ownerLink}
      footer={overrides.footer}
      more={overrides.more}
      compact={overrides.compact}
    />,
  );
}

const withFront = (front: StoreFace["front"]) => ({ ...storeFace(DEFAULT_KIT), front });

describe("the store fronts", () => {
  it("draws each front by its own view: the poster, the wheatpaste wall", () => {
    for (const front of ["poster", "wheatpaste"] as const) {
      const { container, unmount } = draw({ face: withFront(front) });
      expect(container.querySelector(`[data-front="${front}"]`)).not.toBeNull();
      expect(container.querySelectorAll("[data-front]")).toHaveLength(1);
      expect(container.querySelector(".mkw-awning")).toBeNull();
      unmount();
    }
    expect(drawnFront("poster")).toBe("poster");
    expect(drawnFront("wheatpaste")).toBe("wheatpaste");
    expect(drawnFront("corner")).toBe("corner");
    expect(Object.keys(FRONT_VIEWS)).toEqual(["poster", "wheatpaste", "corner"]);
  });

  it("draws the corner store as today's page: the awning and its section headings", () => {
    const { container } = draw({
      face: withFront("corner"),
      look: { ...DEFAULT_LOOK, lead: ["p2"] },
    });
    expect(container.querySelector(".mkw-awning")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "In the window" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 2, name: "Everything else" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Big Mike Customs");
  });

  it("names the store in the poster's one h1, and keeps the tape from screen readers", () => {
    const face = { ...storeFace(DEFAULT_KIT), extras: [{ name: "Gold", hex: "#d4a017" }] };
    const { container } = draw({ face });
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Big Mike Customs");
    expect(h1.querySelector(".pf-hush")?.textContent).toBe("Customs");
    const tape = container.querySelector(".pf-marquee")?.parentElement;
    expect(tape?.getAttribute("aria-hidden")).toBe("true");
    expect(tape?.textContent).toContain("Made to order");
    // Colour names stay off the tape until the kit has tape words of its own.
    expect(tape?.textContent).not.toContain("Gold");
    // Each half carries its server size and a span per word for the fit pass.
    const halves = h1.querySelectorAll("[data-name-size]");
    expect(halves).toHaveLength(2);
    expect(h1.querySelectorAll("[data-name-word]")).toHaveLength(3);
  });

  it("puts lead pieces in the window first, the rest on the rack, each with a crown", async () => {
    const onCrown = vi.fn();
    draw({ look: { ...DEFAULT_LOOK, lead: ["p2"] }, onCrown });
    const lead = screen.getByRole("region", { name: "In the window" });
    expect(within(lead).getByText("Paper Crown Tee")).toBeTruthy();
    const rest = screen.getByRole("region", { name: "Everything else" });
    expect(within(rest).getByText("Cut Loose Tee")).toBeTruthy();
    const crowns = screen.getAllByRole("button", { name: /^Cosign/ });
    expect(crowns).toHaveLength(2);
    // No button inside a link.
    for (const crown of crowns) expect(crown.closest("a")).toBeNull();
    fireEvent.click(within(rest).getByRole("button", { name: /^Cosign/ }));
    await waitFor(() => expect(onCrown).toHaveBeenCalledWith("p1", { crowned: true, crowns: 4 }));
  });

  it("calls an empty store's rack by its plain name and says so", () => {
    draw({ pieces: [], maker: { ...maker, pieces: 0 } });
    expect(screen.getByRole("heading", { level: 2, name: "On the rack" })).toBeTruthy();
    expect(screen.getByText("Nothing in the window yet.")).toBeTruthy();
  });

  it("shows the owner's link and the footer only where given", () => {
    draw();
    expect(screen.queryByText("Style your store")).toBeNull();
    draw({ ownerLink: <a href="/store">Style your store</a>, footer: <p>Report this maker</p> });
    expect(screen.getByText("Style your store")).toBeTruthy();
    expect(screen.getByText("Report this maker")).toBeTruthy();
  });

  it("hangs Load more under the rack's own grid on every front", () => {
    for (const front of ["poster", "wheatpaste", "corner"] as const) {
      const { unmount } = draw({
        face: withFront(front),
        look: { ...DEFAULT_LOOK, lead: ["p2"] },
        more: <button type="button">Load more</button>,
      });
      const rest = screen.getByRole("region", { name: "Everything else" });
      expect(within(rest).getByRole("button", { name: "Load more" })).toBeTruthy();
      const lead = screen.getByRole("region", { name: "In the window" });
      expect(within(lead).queryByRole("button", { name: "Load more" })).toBeNull();
      unmount();
    }
  });

  it("puts the banner over the name, the tagline under it, and the bio once", () => {
    const face = { ...storeFace(DEFAULT_KIT), tagline: "Loud colours, louder words." };
    draw({ face, look: { ...DEFAULT_LOOK, banner: "Cut by hand in Leeds" } });
    expect(screen.getByText("Cut by hand in Leeds")).toBeTruthy();
    expect(screen.queryByText("Made to order · Printed when you buy")).toBeNull();
    expect(screen.getByText("Loud colours, louder words.")).toBeTruthy();
    expect(screen.getByText("Hand-cut letters since 2019.")).toBeTruthy();
    draw({ face: { ...face, tagline: maker.bio } });
    expect(screen.getAllByText("Hand-cut letters since 2019.")).toHaveLength(2);
  });

  it("frames the first lead piece in the hero with the mark over it; no pieces, the mark alone", () => {
    const { container, unmount } = draw({
      face: storeFace(CHEY_KIT),
      look: { ...DEFAULT_LOOK, lead: ["p2"] },
    });
    const art = container.querySelector("[data-hero-art]");
    expect(art?.querySelector("img[src='/mock-p2.png']")).not.toBeNull();
    expect(art?.querySelector("img[src='/chey/chy-eye.svg']")).not.toBeNull();
    unmount();
    const empty = draw({ face: storeFace(CHEY_KIT), pieces: [] });
    const alone = empty.container.querySelector("[data-hero-art]");
    expect(alone?.querySelectorAll("img")).toHaveLength(1);
  });

  it("drops the full-height hero and the entrance motion when compact", () => {
    const { container } = draw({ compact: true });
    expect(container.querySelector("section")?.className).not.toContain("min-h-");
    expect(container.querySelector(".pf-rise")).toBeNull();
  });

  it("never shows a brand's blank list, hidden spots or banned words", () => {
    const face = storeFace({
      ...DEFAULT_KIT,
      garmentColors: ["navy_blank"],
      voice: { tagline: "Hi.", avoidWords: ["cheapwords"] },
      rules: { markSpots: ["inside_label"] },
    });
    const { container } = draw({ face });
    for (const word of ["navy_blank", "cheapwords", "inside_label", "garmentColors", "markSpots"]) {
      expect(container.innerHTML).not.toContain(word);
    }
  });
});
