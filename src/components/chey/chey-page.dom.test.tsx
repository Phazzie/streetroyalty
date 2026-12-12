import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { CheyHero } from "./chey-page.tsx";

describe("Chey's hero, from her kit", () => {
  it("takes her name and her mark from the kit", () => {
    render(<CheyHero />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("CheySociety");
    const mark = screen.getByRole("img", { name: CHEY_KIT.name });
    expect(mark.getAttribute("src")).toBe(CHEY_KIT.marks.primary);
  });

  it("sets the poster's colours from her kit, with her prices in her decoration red", () => {
    render(<CheyHero />);
    const rule = document.head.querySelector('style[data-href="chey-kit"]')?.textContent ?? "";
    expect(rule).toContain(`--pf-ground:${CHEY_KIT.palette.ground}`);
    expect(rule).toContain(`--pf-ink:${CHEY_KIT.palette.ink}`);
    expect(rule).toContain(`--pf-accent:${CHEY_KIT.palette.accent}`);
    expect(rule).toContain(`--pf-accent-text:${CHEY_KIT.palette.accent}`);
    expect(rule).toContain("--pf-display:var(--font-display)");
  });
});
