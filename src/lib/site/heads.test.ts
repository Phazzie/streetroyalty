import { describe, expect, it } from "vitest";
import { makerMeta, pieceMeta } from "./heads.ts";

describe("a piece page's head", () => {
  it("names the piece and its maker, and says what it is and costs", () => {
    expect(
      pieceMeta({
        title: "Night Bus",
        productName: "Heavy Tee",
        colorName: "Black",
        retailCents: 3800,
        makerName: "Ada",
        makerHandle: "ada",
      }),
    ).toEqual([
      { title: "Night Bus by Ada · Chey Society" },
      { name: "description", content: "Heavy Tee in Black, $38. Printed when you order it." },
    ]);
  });

  it("cuts a long piece title at 80 characters with an ellipsis, never inside an emoji", () => {
    const title = `${"a".repeat(79)}🔥🔥 and more`;
    const [first] = pieceMeta({
      title,
      productName: "Heavy Tee",
      colorName: "Black",
      retailCents: 3800,
      makerName: "Ada",
      makerHandle: "ada",
    });
    expect(first).toEqual({ title: `${"a".repeat(79)}🔥… by Ada · Chey Society` });
  });
});

describe("a maker page's head", () => {
  it("cuts the bio on whole characters, so an emoji is never split", () => {
    const bio = `${"b".repeat(149)}😀😀`;
    const content = (makerMeta({ name: "Ada", handle: "ada", bio })[1] as { content: string })
      .content;
    expect(content).toBe(`${"b".repeat(149)}😀`);
    // No lone half of a surrogate pair.
    expect(content).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });

  it("uses the first 150 characters of the bio, on one line", () => {
    const bio = `Made in\nthe Bronx. ${"x".repeat(200)}`;
    const [title, description] = makerMeta({ name: "Ada", handle: "ada", bio });
    expect(title).toEqual({ title: "Ada (@ada) · Chey Society" });
    expect(description).toMatchObject({ name: "description" });
    const content = (description as { content: string }).content;
    expect(content.startsWith("Made in the Bronx. x")).toBe(true);
    expect(content).toHaveLength(150);
  });

  it("says who it is when there is no bio", () => {
    expect(makerMeta({ name: "Bo", handle: "bo", bio: "  " })[1]).toEqual({
      name: "description",
      content: "Pieces by Bo on Chey Society.",
    });
  });
});
