import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PLATFORM } from "@/lib/brand/platform";
import { CHEY_KIT } from "@/lib/brand/kits/chey";

/**
 * The like button (CrownButton: the name stays, the word is Cosign) and the maker's mark
 * it wears, with the router, the session and the save swapped for stand-ins.
 */

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  toggleCrown: vi.fn(),
  session: { user: { id: "me" } as { id: string } | null, isPending: false },
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => mocks.navigate }));
vi.mock("@/lib/auth/use-current-user", () => ({ useCurrentUserState: () => mocks.session }));
vi.mock("@/lib/social/api", () => ({ toggleCrown: mocks.toggleCrown }));

const { CrownButton } = await import("./crown-button.tsx");
const { MakerCrown } = await import("../makers/maker-crown.tsx");

/** The pictures inside an element, by where they point. */
function sources(element: Element): string[] {
  return [...element.querySelectorAll("img")].map((image) => image.getAttribute("src") ?? "");
}

beforeEach(() => {
  mocks.navigate.mockReset().mockResolvedValue(undefined);
  mocks.toggleCrown.mockReset();
  mocks.session = { user: { id: "me" }, isPending: false };
});

describe("the like button", () => {
  it("wears a designer's mark, Chey's eye for hers, and the site's mark with no handle", () => {
    const designer = render(
      <CrownButton designId="d1" crowns={2} crowned={false} handle="ada" size="md" />,
    );
    expect(sources(designer.container)).toEqual(["/api/marks/ada"]);
    designer.unmount();

    const chey = render(
      <CrownButton designId="d1" crowns={2} crowned={false} handle={CHEY_KIT.handle} size="md" />,
    );
    expect(sources(chey.container)).toEqual(["/chey/chy-eye.svg"]);
    chey.unmount();

    const none = render(<CrownButton designId="d1" crowns={2} crowned={false} size="md" />);
    expect(sources(none.container)).toEqual([PLATFORM.mark]);
  });

  it("says Cosign beside the count at every size, and only the big one wears a mark", () => {
    const small = render(<CrownButton designId="d1" crowns={1} crowned={false} handle="ada" />);
    const button = screen.getByRole("button", { name: "Cosign 1: 1 cosign. Press to add yours." });
    expect(button.textContent).toContain("Cosign");
    expect(button.textContent).toContain("1");
    expect(sources(small.container)).toEqual([]);
    small.unmount();

    render(<CrownButton designId="d1" crowns={4} crowned size="md" handle="ada" />);
    const pressed = screen.getByRole("button", { name: "Cosigned 4: 4 cosigns, yours included. Press to take yours back." });
    expect(pressed.textContent).toContain("Cosigned");
    expect(pressed.getAttribute("aria-pressed")).toBe("true");
  });

  it("flips at once on a press and keeps what the server saved", async () => {
    let settle: (value: { crowned: boolean; crowns: number }) => void = () => undefined;
    mocks.toggleCrown.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const onChange = vi.fn();
    render(<CrownButton designId="d1" crowns={2} crowned={false} onChange={onChange} />);

    fireEvent.click(screen.getByRole("button"));

    const button = screen.getByRole("button", { name: "Cosign 3: 3 cosigns, yours included. Press to take yours back." });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    // The small button keeps one word, so it never grows over the card's badge.
    expect(button.textContent).toBe("Cosign3");
    expect(button.getAttribute("data-fresh")).toBe("true");
    expect(mocks.toggleCrown).toHaveBeenCalledWith({ data: { designId: "d1", want: true } });
    await act(async () => settle({ crowned: true, crowns: 3 }));
    expect(onChange).toHaveBeenCalledWith({ crowned: true, crowns: 3 });
  });

  it("undoes the press when the save fails, and says so", async () => {
    mocks.toggleCrown.mockRejectedValue(new Error("boom"));
    render(<CrownButton designId="d1" crowns={2} crowned={false} />);

    fireEvent.click(screen.getByRole("button"));

    expect(await screen.findByText("Your cosign did not save. Try again.")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Cosign 2: 2 cosigns. Press to add yours." });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(button.getAttribute("data-fresh")).not.toBe("true");
  });

  it("sends someone signed out to sign in instead of saving", () => {
    mocks.session = { user: null, isPending: false };
    render(<CrownButton designId="d1" crowns={0} crowned={false} />);
    fireEvent.click(screen.getByRole("button"));
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/login" });
    expect(mocks.toggleCrown).not.toHaveBeenCalled();
  });

  it("starts its spoken name with the words shown on it, at every size and state", () => {
    for (const size of ["sm", "md"] as const) {
      for (const crowned of [false, true]) {
        const { unmount } = render(
          <CrownButton designId="d1" crowns={3} crowned={crowned} size={size} />,
        );
        const button = screen.getByRole("button");
        const shown = (button.textContent ?? "").replace(/\s+/g, " ").trim();
        expect(shown).toMatch(/^Cosign(ed)? ?3$/);
        const words = shown.replace(/(\D)(\d)/, "$1 $2");
        expect(button.getAttribute("aria-label")?.startsWith(words)).toBe(true);
        unmount();
      }
    }
  });

  it("draws no crown anywhere", () => {
    const { container } = render(
      <>
        <CrownButton designId="d1" crowns={2} crowned={false} handle="ada" size="md" />
        <CrownButton designId="d2" crowns={2} crowned handle={CHEY_KIT.handle} />
      </>,
    );
    expect(container.querySelector("path, svg")).toBeNull();
    expect(container.innerHTML.toLowerCase()).not.toContain("crown");
  });
});

describe("the maker's mark", () => {
  it("shows a house mark on its own ground without asking the server", () => {
    const { container } = render(<MakerCrown handle={CHEY_KIT.handle} size={40} />);
    const card = container.firstElementChild as HTMLElement;
    expect(sources(container)).toEqual([CHEY_KIT.marks.primary]);
    expect(card.style.background).toMatch(/^(#4a0d1a|rgb\(74, 13, 26\))$/);
    expect(container.innerHTML).not.toContain("/api/marks");
  });

  it("shows the site's mark, without asking the server, when there is no handle", () => {
    const { container } = render(<MakerCrown handle="  " />);
    expect(sources(container)).toEqual([PLATFORM.mark]);
  });

  it("leaves the label's shop to the route, so the label lives in one place", () => {
    const { container } = render(<MakerCrown handle="streetroyalty" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/api/marks/streetroyalty");
  });

  it("asks /api/marks for a designer, at a size fixed before the picture loads", () => {
    const { container } = render(<MakerCrown handle="Ada_1" size={44} />);
    const card = container.firstElementChild as HTMLElement;
    const image = container.querySelector("img") as HTMLImageElement;
    expect(image.getAttribute("src")).toBe("/api/marks/Ada_1");
    expect(card.style.width).toBe("44px");
    expect(card.style.height).toBe("44px");
    expect(image.getAttribute("width")).toBe("40");
    expect(image.getAttribute("height")).toBe("40");
    expect(image.getAttribute("loading")).toBe("lazy");
    expect(image.getAttribute("decoding")).toBe("async");
    expect(image.getAttribute("alt")).toBe("");
    expect(card.getAttribute("aria-hidden")).toBe("true");
  });

  it("swaps to the site's mark when the picture fails", async () => {
    const { container } = render(<MakerCrown handle="ada" size={28} />);
    fireEvent.error(container.querySelector("img") as HTMLImageElement);
    await waitFor(() => expect(sources(container)).toEqual([PLATFORM.mark]));
    const card = container.firstElementChild as HTMLElement;
    expect(card.style.width).toBe("28px");
  });
});
