import { describe, expect, it } from "vitest";
import { cardHtml, MARK_LEFT, MARK_WIDTH } from "./share-card.mjs";

describe("the share card", () => {
  const html = cardHtml();

  it("draws from the repo's own mark and fonts, loading nothing from outside", () => {
    expect(html).toContain("data:image/svg+xml;base64,");
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  it("keeps to the brand's reds: fill red under bone, the brighter red for text on night", () => {
    expect(html).toContain("#d01229");
    expect(html).toContain("#ff3b4f");
    expect(html).toContain("#f2ece4");
    expect(html).not.toMatch(/STREET ROYALTY|OUTFIT LAB/i);
  });

  it("keeps the whole drawn mark inside the centre square that square previews show", () => {
    const left = MARK_LEFT + 0.038 * MARK_WIDTH;
    const right = MARK_LEFT + 0.977 * MARK_WIDTH;
    expect(left).toBeGreaterThanOrEqual(285 + 24);
    expect(right).toBeLessThanOrEqual(915 - 24);
  });

  it("names the shop and says how it works", () => {
    expect(html).toContain("Society");
    expect(html).toContain("Made when you order it.");
  });
});
