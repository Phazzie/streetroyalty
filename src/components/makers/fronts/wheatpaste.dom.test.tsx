import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_KIT } from "@/lib/brand/kit";
import { faceWithLook, storeFace, type StoreFace } from "@/lib/social/store-face";
import type { MakerProfile, RackPiece } from "@/lib/social/types";
import { ink } from "@/lib/studio/inks";
import { DEFAULT_LOOK, type StoreLook } from "@/lib/stores/look";
import { billFor, paperColours, WALL_SHAPES } from "./paste-up.ts";
import { StoreFront } from "./store-front.tsx";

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

const maker = {
  id: "u1",
  handle: "cy",
  name: "Cy Paste Up",
  bio: "Placeholder maker. Clash on purpose.",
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
    maker: { id: "u1", handle: "cy", name: "Cy Paste Up" },
    crowns: 3,
    crownedByMe: false,
    palette: ["#111111"],
  } as unknown as RackPiece;
}

const pieces = [piece("p1", "Cut Loose Tee"), piece("p2", "Paper Crown Tee")];
const wheatpaste: StoreFace = { ...storeFace(DEFAULT_KIT), front: "wheatpaste" };

type Overrides = Partial<{
  face: StoreFace;
  look: StoreLook;
  pieces: RackPiece[];
  maker: MakerProfile;
  onCrown: (id: string, next: { crowned: boolean; crowns: number }) => void;
  ownerLink: ReactNode;
  footer: ReactNode;
  compact: boolean;
}>;

function front(overrides: Overrides = {}) {
  return (
    <StoreFront
      face={overrides.face ?? wheatpaste}
      look={overrides.look ?? DEFAULT_LOOK}
      maker={overrides.maker ?? maker}
      pieces={overrides.pieces ?? pieces}
      action={<button type="button">Follow</button>}
      onCrown={overrides.onCrown ?? (() => undefined)}
      ownerLink={overrides.ownerLink}
      footer={overrides.footer}
      compact={overrides.compact}
    />
  );
}

const draw = (overrides: Overrides = {}) => render(front(overrides));

const bills = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>(".wp-bill")];

afterEach(() => vi.restoreAllMocks());

describe("the Wheatpaste front", () => {
  it("draws the wall, with the store's name as its one h1, a strip per word", () => {
    const { container } = draw();
    expect(container.querySelector('[data-front="wheatpaste"]')).not.toBeNull();
    expect(container.querySelector('[data-front="poster"]')).toBeNull();
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe("Cy Paste Up");
    const strips = [...h1.querySelectorAll(".wp-strip")];
    expect(strips.map((strip) => strip.textContent)).toEqual(["Cy", "Paste", "Up"]);
    // Each strip turned the other way from the last.
    const turns = strips.map((strip) =>
      Number.parseFloat((strip as HTMLElement).style.getPropertyValue("--wp-turn")),
    );
    expect(Math.sign(turns[0])).toBe(-Math.sign(turns[1]));
    expect(h1.querySelectorAll("[data-name-word]")).toHaveLength(3);
  });

  it("hangs a piece the same way on every render, and different pieces differently", () => {
    const hang = () => {
      const { container, unmount } = draw();
      const found = bills(container).map((bill) => [bill.dataset.turn, bill.dataset.edge]);
      unmount();
      return found;
    };
    const first = hang();
    expect(hang()).toEqual(first);
    expect(first[0]).toEqual([String(billFor("p1").turn), String(billFor("p1").edge)]);
    // Two pieces that the hash sets apart are drawn apart.
    const many = Array.from({ length: 12 }, (_, index) => piece(`id-${index}`, `Tee ${index}`));
    const { container } = draw({ pieces: many });
    const shapes = new Set(
      bills(container).map((bill) => `${bill.dataset.turn}/${bill.dataset.edge}`),
    );
    expect(shapes.size).toBeGreaterThan(1);
  });

  it("renders on the server and hydrates without a warning", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const recoverable = vi.fn();
    const many = Array.from({ length: 10 }, (_, index) => piece(`id-${index}`, `Tee ${index}`));
    const element = front({ pieces: many, look: { ...DEFAULT_LOOK, lead: ["id-3"] } });
    const html = renderToString(element);
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.append(host);
    const before = bills(host).map((bill) => bill.getAttribute("style"));
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(host, element, { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    expect(bills(host).map((bill) => bill.getAttribute("style"))).toEqual(before);
    act(() => root?.unmount());
    host.remove();
  });

  it("gives each poster a cosign beside its link, never inside it", async () => {
    const onCrown = vi.fn();
    const { container } = draw({ onCrown });
    const crowns = screen.getAllByRole("button", { name: /^Cosign/ });
    expect(crowns).toHaveLength(2);
    for (const bill of bills(container)) {
      const crown = within(bill).getByRole("button", { name: /^Cosign/ });
      expect(crown.closest("a")).toBeNull();
    }
    fireEvent.click(crowns[0]);
    await waitFor(() => expect(onCrown).toHaveBeenCalledWith("p1", { crowned: true, crowns: 4 }));
  });

  it("keeps the stencil and the tape from screen readers", () => {
    const { container } = draw();
    const stencil = container.querySelector(".wp-stencil");
    expect(stencil?.getAttribute("aria-hidden")).toBe("true");
    expect(stencil?.textContent).toContain("Cy Paste Up");
    const tape = [...container.querySelectorAll(".wp-tape")];
    // Two on each bill, two on the mark.
    expect(tape).toHaveLength(pieces.length * 2 + 2);
    for (const strip of tape) expect(strip.getAttribute("aria-hidden")).toBe("true");
    for (const bill of bills(container)) expect(bill.querySelectorAll(".wp-tape")).toHaveLength(2);
  });

  it("pastes up the first eight posters on arrival, and nothing when compact", () => {
    const many = Array.from({ length: 11 }, (_, index) => piece(`id-${index}`, `Tee ${index}`));
    const { container, unmount } = draw({ pieces: many });
    const pasted = bills(container).map((bill) => bill.classList.contains("wp-paste"));
    expect(pasted).toEqual([...Array(8).fill(true), ...Array(3).fill(false)]);
    unmount();
    const compact = draw({ pieces: many, compact: true });
    expect(compact.container.querySelector(".wp-paste")).toBeNull();
  });

  it("puts lead pieces in the window first as bigger posters, the rest on the rack", () => {
    draw({ look: { ...DEFAULT_LOOK, lead: ["p2"] } });
    const lead = screen.getByRole("region", { name: "In the window" });
    expect(within(lead).getByText("Paper Crown Tee").closest(".wp-big")).not.toBeNull();
    const rest = screen.getByRole("region", { name: "Everything else" });
    expect(within(rest).getByText("Cut Loose Tee").closest(".wp-big")).toBeNull();
    expect(within(rest).getByText("$32")).toBeTruthy();
  });

  it("says when the rack is empty, and when everything is in the window", () => {
    const { unmount } = draw({ pieces: [], maker: { ...maker, pieces: 0 } });
    expect(screen.getByRole("heading", { level: 2, name: "On the rack" })).toBeTruthy();
    expect(screen.getByText("Nothing in the window yet.")).toBeTruthy();
    expect(screen.queryByText(/Shop the pieces/)).toBeNull();
    unmount();
    draw({ look: { ...DEFAULT_LOOK, lead: ["p1", "p2"] } });
    expect(screen.getByText("Everything is in the window.")).toBeTruthy();
  });

  it("shows the follow button, the counts, the owner's link and the footer where given", () => {
    const { unmount } = draw();
    expect(screen.getByRole("button", { name: "Follow" })).toBeTruthy();
    expect(screen.getByText("Followers")).toBeTruthy();
    expect(screen.queryByText("Style your store")).toBeNull();
    unmount();
    draw({ ownerLink: <a href="/store">Style your store</a>, footer: <p>Report this maker</p> });
    expect(screen.getByText("Style your store")).toBeTruthy();
    expect(screen.getByText("Report this maker")).toBeTruthy();
  });

  it("puts the banner over the name and the tagline on its strip, the bio once", () => {
    const face = { ...wheatpaste, tagline: "Clash on purpose." };
    draw({ face, look: { ...DEFAULT_LOOK, banner: "Pasted in Leeds" } });
    expect(screen.getByText("Pasted in Leeds")).toBeTruthy();
    expect(screen.getByText("Clash on purpose.").className).toContain("wp-tagline");
    expect(screen.getByText("Placeholder maker. Clash on purpose.")).toBeTruthy();
  });

  it("shows the bio only when it says something the tagline doesn't", () => {
    draw({ face: { ...wheatpaste, tagline: maker.bio } });
    expect(screen.getAllByText(maker.bio)).toHaveLength(1);
    expect(screen.getByText(maker.bio).className).toContain("wp-tagline");
  });

  it("gives the editor's preview a short header", () => {
    const header = (container: HTMLElement) =>
      container.querySelector(".wp-room > div:not(.wp-stencil)")?.className ?? "";
    const { container, unmount } = draw();
    expect(header(container)).toContain("md:pt-14");
    unmount();
    const compact = draw({ compact: true });
    expect(header(compact.container)).toContain("pt-6 pb-8");
    expect(header(compact.container)).not.toContain("md:pt-14");
  });

  it("staggers the paste-up down the wall: the window first, then the rack after it", () => {
    const many = Array.from({ length: 5 }, (_, index) => piece(`id-${index}`, `Tee ${index}`));
    const { container } = draw({ pieces: many, look: { ...DEFAULT_LOOK, lead: ["id-3", "id-1"] } });
    const order = bills(container).map((bill) => bill.style.getPropertyValue("--wp-i"));
    expect(order).toEqual(["0", "1", "2", "3", "4"]);
    const titles = bills(container).map((bill) => bill.querySelector("h3")?.textContent);
    expect(titles).toEqual(["Tee 3", "Tee 1", "Tee 0", "Tee 2", "Tee 4"]);
  });

  it("packs a long name onto a few smaller strips, every word kept", () => {
    const name = "The Very Long Name Of A Store That Somebody Typed In Full";
    draw({ maker: { ...maker, name } });
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.textContent).toBe(name);
    const strips = h1.querySelectorAll(".wp-strip");
    expect(strips.length).toBeLessThanOrEqual(6);
    expect(h1.querySelector("[data-name-size]")?.getAttribute("data-name-size")).toMatch(/^calc\(/);
  });

  it("prints a pale accent on night in the ground colour, on the paper", () => {
    for (const name of ["Cream", "Lime"] as const) {
      const face = {
        ...faceWithLook(storeFace(DEFAULT_KIT), {
          ...DEFAULT_LOOK,
          ground: "night",
          accent: ink(name),
        }),
        front: "wheatpaste" as const,
      };
      const { container, unmount } = draw({ face });
      const root = container.querySelector<HTMLElement>('[data-front="wheatpaste"]')!;
      expect(root.style.getPropertyValue("--wp-price")).toBe(face.ground);
      expect(root.style.getPropertyValue("--wp-strip")).toBe(face.ground);
      expect(root.style.getPropertyValue("--wp-on-strip")).toBe(face.ink);
      expect(root.style.getPropertyValue("--wp-paper")).toBe(paperColours(face).paper);
      expect(root.style.getPropertyValue("--wp-edge-2")).toBe(WALL_SHAPES["--wp-edge-2"]);
      unmount();
    }
  });

  it("never shows a brand's blank list, hidden spots or banned words", () => {
    const face = {
      ...storeFace({
        ...DEFAULT_KIT,
        garmentColors: ["navy_blank"],
        voice: { tagline: "Hi.", avoidWords: ["cheapwords"] },
        rules: { markSpots: ["inside_label"] },
      }),
      front: "wheatpaste" as const,
    };
    const { container } = draw({ face });
    for (const word of ["navy_blank", "cheapwords", "inside_label"]) {
      expect(container.innerHTML).not.toContain(word);
    }
  });
});
