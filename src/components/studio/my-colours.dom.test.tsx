import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Swatches } from "@/components/studio/layer-inspector";
import { MyColoursProvider } from "@/components/studio/my-colours";
import { INKS } from "@/lib/studio/inks";
import type { KitColours } from "@/lib/studio/studio-kit";

const CHEY: KitColours = {
  inks: [
    { name: "Brand ground", hex: "#0a0a0b" },
    { name: "Brand ink", hex: "#f2ece4" },
    { name: "Brand accent", hex: "#e0182d" },
    { name: "Fill red", hex: "#d01229" },
    { name: "Red on paper", hex: "#c40f27" },
    { name: "Wine", hex: "#4a0d1a" },
  ],
  garments: [],
};

/** A picker that keeps what it's given, like the text inspector. */
function Picker({ start, free }: { start?: string; free?: boolean }) {
  const [value, setValue] = useState(start);
  return <Swatches value={value} onPick={setValue} label="Ink" free={free} />;
}

const group = () => screen.getByRole("group", { name: "Ink" });
const swatchNames = () =>
  within(group())
    .queryAllByRole("button")
    .filter((button) => button.textContent !== "All colours")
    .map((button) => button.getAttribute("aria-label"));
const chip = () => within(group()).queryByRole("button", { name: "All colours" });
const anyColour = () => within(group()).queryByText("Any colour");

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the ink picker with no brand colours", () => {
  it("is today's twelve inks and Any colour, with no switch", () => {
    render(<Picker start="#d6ff3c" />);
    expect(swatchNames()).toEqual(INKS.map((item) => item.name));
    expect(anyColour()).toBeTruthy();
    expect(chip()).toBeNull();
  });

  it("is the same for a brand that picked garments but no inks", () => {
    render(
      <MyColoursProvider colours={{ inks: [], garments: ["black"] }} designId="d1">
        <Picker start="#d6ff3c" />
      </MyColoursProvider>,
    );
    expect(swatchNames()).toEqual(INKS.map((item) => item.name));
    expect(chip()).toBeNull();
  });
});

describe("the ink picker with Chey Society's colours", () => {
  it("opens on her six, then shows every ink once when All colours is on", () => {
    render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(swatchNames()).toEqual(CHEY.inks.map((item) => item.name));
    expect(anyColour()).toBeTruthy();
    expect(chip()?.getAttribute("aria-pressed")).toBe("false");
    // Her accent lights its own swatch, not Any colour.
    expect(within(group()).getByRole("button", { name: "Brand accent" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(chip()!);
    const names = swatchNames();
    expect(names).toHaveLength(6 + 12);
    expect(new Set(names).size).toBe(names.length);
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a colour from off her list as one extra pressed swatch", () => {
    render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#D6FF3C" />
      </MyColoursProvider>,
    );
    expect(swatchNames()).toEqual([...CHEY.inks.map((item) => item.name), "Lime"]);
    expect(within(group()).getByRole("button", { name: "Lime" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("calls an off-list colour that isn't a studio ink the current colour", () => {
    render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#123456" />
      </MyColoursProvider>,
    );
    expect(swatchNames().at(-1)).toBe("Current colour");
  });

  it("shows no Any colour in either mode when the picker isn't free", () => {
    render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" free={false} />
      </MyColoursProvider>,
    );
    expect(anyColour()).toBeNull();
    fireEvent.click(chip()!);
    expect(anyColour()).toBeNull();
  });
});

describe("remembering All colours", () => {
  it("keeps the choice per piece on this device and reads it back", () => {
    const first = render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    fireEvent.click(chip()!);
    expect(window.localStorage.getItem("sr-colours:d1")).toBe("all");
    first.unmount();

    render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
    expect(swatchNames()).toHaveLength(18);
  });

  it("keeps a new piece's choice in memory, and stores it once the piece is saved", () => {
    const view = render(
      <MyColoursProvider colours={CHEY} designId="">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    fireEvent.click(chip()!);
    expect(window.localStorage.length).toBe(0);
    view.rerender(
      <MyColoursProvider colours={CHEY} designId="d2">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(window.localStorage.getItem("sr-colours:d2")).toBe("all");
    expect(chip()?.getAttribute("aria-pressed")).toBe("true");
  });

  it("starts a new piece in the same studio on the brand's colours, and stores that on its first save", () => {
    const view = render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    fireEvent.click(chip()!);
    expect(window.localStorage.getItem("sr-colours:d1")).toBe("all");
    view.rerender(
      <MyColoursProvider colours={CHEY} designId="">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(chip()?.getAttribute("aria-pressed")).toBe("false");
    view.rerender(
      <MyColoursProvider colours={CHEY} designId="d3">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(window.localStorage.getItem("sr-colours:d3")).toBe("brand");
    expect(swatchNames()).toHaveLength(6);
  });

  it("opens on the brand's colours once they arrive after the picker shows", () => {
    const view = render(
      <MyColoursProvider colours={undefined} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(swatchNames()).toHaveLength(12);
    view.rerender(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(swatchNames()).toEqual(CHEY.inks.map((item) => item.name));
  });

  it("still works when the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    render(
      <MyColoursProvider colours={CHEY} designId="d1">
        <Picker start="#e0182d" />
      </MyColoursProvider>,
    );
    expect(swatchNames()).toHaveLength(6);
    act(() => {
      fireEvent.click(chip()!);
    });
    expect(swatchNames()).toHaveLength(18);
  });
});
