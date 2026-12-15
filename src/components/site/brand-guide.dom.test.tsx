import { readFileSync } from "node:fs";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeChoices } from "@/lib/brand/brand-choices";
import {
  chipType,
  guideColours,
  guideFace,
  guideGarments,
  markCard,
  type GuideData,
} from "@/lib/brand/guide";
import type { BrandKit } from "@/lib/brand/kit";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { HOUSE_BLANKS } from "@/lib/pod/house-blanks";
import { BrandGuide } from "./brand-guide";

const choices = mergeChoices(HOUSE_BLANKS);

function guideOf(kit: BrandKit, overrides: Partial<GuideData> = {}): GuideData {
  const colours = guideColours(kit, choices);
  return {
    name: kit.name,
    handle: kit.handle,
    mark: "/chey/chy-eye.svg",
    markCard: { name: "Wine", hex: markCard(kit) },
    face: guideFace(kit),
    colours,
    garments: guideGarments(kit.garmentColors, choices),
    tagline: kit.voice.tagline,
    pieces: [],
    pieceCount: 0,
    spots: [],
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the brand guide page", () => {
  it("numbers its sections in order, with no gaps", () => {
    render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    const heads = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(heads).toEqual([
      "01 The mark",
      "02 Colours",
      "03 Type",
      "04 Pieces",
      "05 Where the mark goes",
    ]);
    expect(screen.getByRole("heading", { level: 1, name: "Chey Society" })).toBeTruthy();
    // The foot's job line keeps the name as the brand writes it, for a PDF's search.
    expect(screen.getByText("Chey Society · @cheysociety")).toBeTruthy();
  });

  it("saves as a PDF through the browser's print window, once per press", () => {
    // happy-dom has no print window of its own.
    const print = vi.fn();
    Object.defineProperty(window, "print", { value: print, configurable: true });
    render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    const button = screen.getByRole("button", { name: "Save as PDF" });
    expect(button.getAttribute("type")).toBe("button");
    button.click();
    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Opens your browser's print window. Pick Save as PDF.")).toBeTruthy();
  });

  it("prints every colour's role, name, hex and RGB as text", () => {
    const guide = guideOf(CHEY_KIT);
    render(<BrandGuide guide={guide} />);
    const chips = screen.getAllByRole("listitem").filter((li) => li.className === "gd-chip");
    expect(chips).toHaveLength(guide.colours.length);
    guide.colours.forEach((colour, index) => {
      const chip = within(chips[index]);
      expect(chip.getByText(colour.name)).toBeTruthy();
      expect(chip.getByText(colour.hex)).toBeTruthy();
      expect(chip.getByText(colour.rgb)).toBeTruthy();
      expect(chip.getByText(/^Type on it: |^Not for type$/)).toBeTruthy();
    });
    expect(within(chips[0]).getByText("Type on it: Bone, body text")).toBeTruthy();
  });

  it("draws a label on a chip only where it reads as body text", () => {
    const guide = guideOf(CHEY_KIT);
    const { container } = render(<BrandGuide guide={guide} />);
    const draws = container.querySelectorAll<HTMLElement>(".gd-chip-draw");
    guide.colours.forEach((colour, index) => {
      const tag = draws[index].querySelector<HTMLElement>(".gd-chip-tag");
      const drawn = chipType(colour, guide.face.ground, guide.face.ink);
      if (drawn) expect(tag?.style.color).toBeTruthy();
      else expect(tag).toBeNull();
    });
    // Her house red only takes big type: no label on it, but the big sample.
    const accent = draws[guide.colours.findIndex((c) => c.role === "Accent")];
    expect(accent.querySelector(".gd-chip-tag")).toBeNull();
    expect(accent.querySelector(".gd-chip-aa")).not.toBeNull();
  });

  it("names the mark and never loads its pictures lazily", () => {
    const { container } = render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    expect(screen.getByRole("img", { name: "Chey Society mark" })).toBeTruthy();
    const pictures = [...container.querySelectorAll("img")];
    expect(pictures).toHaveLength(4);
    for (const picture of pictures) expect(picture.getAttribute("loading")).not.toBe("lazy");
    const ladder = screen.getByRole("list", { name: "The mark at three sizes" });
    expect(ladder.textContent).toBe("96 px48 px24 px");
  });

  it("lists the blanks it comes in, or says every colour", () => {
    const { unmount } = render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    expect(screen.getByText("Every colour the pieces come in.")).toBeTruthy();
    unmount();
    const [a, b] = choices.garments;
    render(<BrandGuide guide={guideOf({ ...CHEY_KIT, garmentColors: [a.code, b.code] })} />);
    expect(screen.queryByText("Every colour the pieces come in.")).toBeNull();
    expect(screen.getByText(a.name)).toBeTruthy();
    expect(screen.getByText(b.name)).toBeTruthy();
  });

  it("sets out both faces by their printed names, with a stand-in line for no tagline", () => {
    render(<BrandGuide guide={guideOf(CHEY_KIT, { tagline: "" })} />);
    expect(screen.getByText("Big Shoulders Display, Black 900")).toBeTruthy();
    expect(screen.getByText("Instrument Serif, Italic")).toBeTruthy();
    expect(screen.getAllByText("Made to order. Printed when you buy.")).toHaveLength(3);
  });

  it("wears the kit's colours as variables, never raw colours in its own markup", () => {
    const { container } = render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    const root = container.querySelector<HTMLElement>(".gd")!;
    expect(root.style.getPropertyValue("--g-ground")).toBe("#0a0a0b");
    expect(root.style.getPropertyValue("--g-ink")).toBe("#f2ece4");
  });

  it("lists published pieces with their picture, and says when the rack is empty", () => {
    const { unmount, container } = render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    expect(screen.getByText("Nothing on the rack yet.")).toBeTruthy();
    unmount();
    render(
      <BrandGuide
        guide={guideOf(CHEY_KIT, {
          pieceCount: 2,
          pieces: [
            {
              title: "Night Bus",
              slug: "night-bus",
              picture: "/api/pieces/piece-1/picture?v=1",
              product: "Heavyweight Tee",
              colour: "Black",
              spot: "Front",
            },
            {
              title: "Salt",
              slug: "salt",
              picture: null,
              product: "Heavyweight Tee",
              colour: "Ivory",
              spot: "Left sleeve",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("2 pieces")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Night Bus/ });
    expect(link.getAttribute("href")).toBe("/rack/night-bus");
    expect(screen.getByRole("link", { name: /Salt/ }).getAttribute("href")).toBe("/rack/salt");
    expect(screen.getByText("Heavyweight Tee · Black · Front")).toBeTruthy();
    const picture = link.querySelector("img");
    expect(picture?.getAttribute("src")).toBe("/api/pieces/piece-1/picture?v=1");
    expect(picture?.getAttribute("loading")).not.toBe("lazy");
    expect(picture?.getAttribute("alt")).toBe("");
    void container;
  });

  it("says how many newer pieces the sheet leaves off", () => {
    render(
      <BrandGuide
        guide={guideOf(CHEY_KIT, {
          pieceCount: 50,
          pieces: [
            {
              title: "Night Bus",
              slug: "night-bus",
              picture: null,
              product: "Heavyweight Tee",
              colour: "Black",
              spot: "Front",
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("50 pieces")).toBeTruthy();
    expect(screen.getByText("The newest 1 of 50 on the rack.")).toBeTruthy();
  });

  it("names where the mark may go, out loud and quiet", () => {
    const { unmount } = render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    expect(screen.getByText("No spots set.")).toBeTruthy();
    unmount();
    render(
      <BrandGuide
        guide={guideOf(CHEY_KIT, {
          spots: [
            { title: "Back", loud: true },
            { title: "Left sleeve", loud: false },
          ],
        })}
      />,
    );
    expect(screen.getByText("2 spots")).toBeTruthy();
    const loud = screen.getByRole("group", { name: "Out loud" });
    const quiet = screen.getByRole("group", { name: "Quiet" });
    expect(within(loud).getByText("Back")).toBeTruthy();
    expect(within(quiet).getByText("Left sleeve")).toBeTruthy();
  });

  it("counts its type by family: Loud over Narrow is one face", () => {
    const { unmount } = render(<BrandGuide guide={guideOf(CHEY_KIT)} />);
    expect(screen.getByText("2 faces")).toBeTruthy();
    unmount();
    const one = { ...CHEY_KIT, type: { display: "loud", body: "narrow" } } as const;
    render(<BrandGuide guide={guideOf(one)} />);
    expect(screen.getByText("1 face")).toBeTruthy();
  });
});

describe("the brand guide on paper", () => {
  const css = readFileSync("src/components/site/brand-guide.css", "utf8");
  const print = css.slice(css.indexOf("@media print"));

  it("hides the Save button and its hint", () => {
    expect(print).toMatch(/\.gd-save\s*\{\s*display:\s*none;/);
  });

  it("prints on the site's paper token, never a raw white", () => {
    expect(print).toContain("--g-sheet: var(--color-paper)");
    expect(print).not.toMatch(/#fff\b|#ffffff|\bwhite\b/i);
  });
});
