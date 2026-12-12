import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Studio } from "@/components/studio/use-studio";
import { SaveBar } from "./save-bar.tsx";
import { KeepPanel } from "./studio-panels.tsx";

/** Just the parts of the studio the bar and the Keep it panel touch. */
function fakeStudio({ busy = false, note = "" } = {}) {
  const studio = {
    keep: {
      onSave: vi.fn(async () => undefined),
      onPublish: vi.fn(async () => undefined),
      onCart: vi.fn(async () => undefined),
      collectionId: "",
      setCollectionId: vi.fn(),
      collections: [] as { id: string; name: string }[],
      newCollection: vi.fn(),
    },
    photos: { photoReady: false, photoBusy: false, onPhotos: vi.fn(async () => undefined) },
    status: { busy, note },
  };
  return studio as typeof studio & Studio;
}

const bar = () => within(screen.getByRole("region", { name: "Save and publish" }));

describe("the save bar on a phone", () => {
  it("sits at the bottom of a phone only, with three buttons a thumb can hit", () => {
    render(<SaveBar studio={fakeStudio()} />);
    const region = screen.getByRole("region", { name: "Save and publish" });
    expect(region.className).toMatch(/\bsticky\b/);
    expect(region.className).toMatch(/\bbottom-0\b/);
    expect(region.className).toMatch(/\blg:hidden\b/);
    const buttons = bar().getAllByRole("button", { name: /^(Save|Publish|Add to cart)$/ });
    expect(buttons.map((button) => button.textContent)).toEqual(["Save", "Publish", "Add to cart"]);
    // 44px or taller: the md button is h-12 (48px) and the bar never lets it under min-h-11.
    for (const button of buttons) expect(button.className).toMatch(/\bmin-h-11\b/);
  });

  it("runs the studio's own save, publish and cart", () => {
    const studio = fakeStudio();
    render(<SaveBar studio={studio} />);
    fireEvent.click(bar().getByRole("button", { name: "Save" }));
    fireEvent.click(bar().getByRole("button", { name: "Publish" }));
    fireEvent.click(bar().getByRole("button", { name: "Add to cart" }));
    expect(studio.keep.onSave).toHaveBeenCalledTimes(1);
    expect(studio.keep.onPublish).toHaveBeenCalledTimes(1);
    expect(studio.keep.onCart).toHaveBeenCalledTimes(1);
  });

  it("shows the latest note in one line, and More opens a long one in full", () => {
    const long = "This piece is too big to save (about 4.5 MB; the limit is 4.2). The heaviest picture is the first picture on the Back. Shrink it with Clean it up or use a smaller file.";
    // happy-dom lays nothing out: make the note's line overflow as it does on a phone.
    const widths = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(900);
    render(<SaveBar studio={fakeStudio({ note: long })} />);
    const region = screen.getByRole("region", { name: "Save and publish" });
    const note = region.querySelector<HTMLElement>("[data-save-bar-note]")!;
    expect(note.textContent).toBe(long);
    expect(note.getAttribute("title")).toBe(long);
    expect(note.className).toMatch(/\btruncate\b/);
    const more = bar().getByRole("button", { name: "More" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(more.getAttribute("aria-controls")).toBe(note.id);
    fireEvent.click(more);
    expect(note.className).not.toMatch(/\btruncate\b/);
    expect(bar().getByRole("button", { name: "Less" }).getAttribute("aria-expanded")).toBe("true");
    widths.mockRestore();
  });

  it("keeps quiet for screen readers, which hear the stage's note, and names its buttons by their words", () => {
    render(<SaveBar studio={fakeStudio({ note: "Saved as a draft. Only you can see it. Publish to put it on the rack." })} />);
    const region = screen.getByRole("region", { name: "Save and publish" });
    expect(within(region).queryByRole("status")).toBeNull();
    expect(region.querySelector("[aria-live]:not([aria-live='off'])")).toBeNull();
    // A note that fits one line offers no More.
    expect(bar().queryByRole("button", { name: /More|Less/ })).toBeNull();
    expect(bar().getAllByRole("button").map((button) => button.textContent)).toEqual(["Save", "Publish", "Add to cart"]);
  });

  it("forgets which button it pressed once that action is done", async () => {
    const studio = fakeStudio();
    const { rerender } = render(<SaveBar studio={studio} />);
    await act(async () => fireEvent.click(bar().getByRole("button", { name: "Save" })));
    // Later something else runs, such as the landed look's own Publish it.
    const working = { ...studio, status: { busy: true, note: "Putting it on the rack." } };
    rerender(<SaveBar studio={working as typeof working & Studio} />);
    expect(bar().getByRole("button", { name: "Save" })).toBeTruthy();
    expect(bar().queryByRole("button", { name: "Saving…" })).toBeNull();
  });

  it("says what's working on the button pressed and holds all three while it does", async () => {
    const studio = fakeStudio();
    // The publish is still running.
    studio.keep.onPublish.mockReturnValueOnce(new Promise<undefined>(() => undefined));
    const { rerender } = render(<SaveBar studio={studio} />);
    await act(async () => fireEvent.click(bar().getByRole("button", { name: "Publish" })));
    const working = { ...studio, status: { busy: true, note: "Putting it on the rack." } };
    rerender(<SaveBar studio={working as typeof working & Studio} />);
    expect(bar().getByRole("button", { name: "Publishing…" })).toBeTruthy();
    for (const name of ["Save", "Publishing…", "Add to cart"])
      expect((bar().getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("leaves Publish to the landed look's own button", () => {
    render(<SaveBar studio={fakeStudio()} landed />);
    expect(bar().queryByRole("button", { name: "Publish" })).toBeNull();
    expect(bar().getByRole("button", { name: "Save" })).toBeTruthy();
    expect(bar().getByRole("button", { name: "Add to cart" })).toBeTruthy();
  });
});

describe("the Keep it panel", () => {
  it("hands Save, Publish and Add to cart to the bar below a laptop, and keeps Mockup on every size", () => {
    render(<KeepPanel studio={fakeStudio()} />);
    const save = screen.getByRole("button", { name: "Save" });
    const group = save.parentElement!;
    expect(group.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(group.className).toMatch(/\blg:grid\b/);
    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(["Save", "Publish", "Add to cart"]);
    const mockup = screen.getByRole("button", { name: "Mockup" });
    expect(group.contains(mockup)).toBe(false);
    expect(mockup.parentElement!.className).not.toMatch(/(^|\s)hidden(\s|$)/);
  });
});
