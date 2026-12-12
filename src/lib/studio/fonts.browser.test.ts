import { beforeAll, describe, expect, it } from "vitest";
import "@/styles.css";
import "@/components/studio/studio-fonts.css";
import { FONTS, fontShorthand } from "@/lib/studio/fonts.ts";

/**
 * Every face the studio offers has to arrive from this site, and the `width` each one
 * carries has to be close to what the browser really sets, because the print check and
 * the mockups guess line widths from it. All 14 older widths pass as recorded.
 */

const SAMPLES = ["STREET ROYALTY", "No Days Off", "WORLD TOUR 2026", "chicago"];
const WORDS = SAMPLES.join(" ");

function lineWidth(ctx: CanvasRenderingContext2D, name: string): number {
  ctx.font = fontShorthand(name, 100);
  return SAMPLES.reduce((sum, line) => sum + ctx.measureText(line).width, 0);
}

let ctx: CanvasRenderingContext2D;

beforeAll(async () => {
  await Promise.all(FONTS.map((font) => document.fonts.load(fontShorthand(font.name, 100), WORDS)));
  const context = document.createElement("canvas").getContext("2d");
  if (!context) throw new Error("no canvas");
  ctx = context;
});

describe("the type shelf in a real browser", () => {
  it.each(FONTS.map((font) => [font.name]))("serves %s from this site", (name) => {
    // check() is also true when no face of that name exists, so ask for a loaded face by name.
    const faces = [...document.fonts].filter((face) => face.family.replace(/["']/g, "") === name);
    expect(faces.some((face) => face.status === "loaded")).toBe(true);
    expect(document.fonts.check(fontShorthand(name, 40), WORDS)).toBe(true);
  });

  it.each(FONTS.map((font) => [font.name, font.width]))("sets %s within 12% of its recorded width", (name, width) => {
    const measured = lineWidth(ctx, name) / lineWidth(ctx, "Archivo Black");
    expect(Math.abs(measured - width) / width).toBeLessThanOrEqual(0.12);
  });
});
