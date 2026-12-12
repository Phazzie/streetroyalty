import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { CheyHero } from "./chey-page.tsx";

const kitRule = () => document.head.querySelector('style[data-href="chey-kit"]')?.textContent ?? "";

describe("Chey's page, from her kit", () => {
  it("takes her name and her mark from the kit", () => {
    render(<CheyHero />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Chey Society");
    const mark = screen.getByRole("img", { name: CHEY_KIT.name });
    expect(mark.getAttribute("src")).toBe(CHEY_KIT.marks.primary);
  });

  it("sets the poster's colours and faces from her kit", () => {
    render(<CheyHero />);
    const rule = kitRule();
    expect(rule).toContain(`--pf-ground:${CHEY_KIT.palette.ground}`);
    expect(rule).toContain(`--pf-ink:${CHEY_KIT.palette.ink}`);
    expect(rule).toContain(`--pf-accent:${CHEY_KIT.palette.accent}`);
    expect(rule).toContain("--pf-display:var(--font-display)");
  });

  it("pins her prices to her decoration red and her button and tape type to bone", () => {
    render(<CheyHero />);
    expect(kitRule()).toContain(`--pf-accent-text:${CHEY_KIT.palette.accent}`);
    expect(kitRule()).toContain(`--pf-on-accent:${CHEY_KIT.palette.ink}`);
  });
});
