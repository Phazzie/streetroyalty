import "@fontsource/big-shoulders-display/latin-900";
import "@fontsource/big-shoulders-display/latin-700";
import "@fontsource/instrument-serif/latin-400-italic";
import "./poster.css";
import { beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_KIT } from "@/lib/brand/kit";
import { nameFit, posterVars, splitName, storeFace } from "@/lib/social/store-face";
import type { Font } from "@/lib/stores/look";
import { fitName } from "./name-fit.ts";

/**
 * A store's name in real fonts, in a real browser: no word may be wider than its line or
 * break onto a second one, in every face, on a phone (358px line) and a laptop (642px).
 * Built the way PosterHero builds it: an inline-size container, a span per half, a span per word.
 */

const FACES: Font[] = ["loud", "serif", "narrow", "mono"];
const LINES = { phone: 358, laptop: 642 };
const NAMES = ["Wildflower Mammoth", "Momentumwear", "MMMMWWWWMMWW", "Supercalifragilistic"];

function headline(name: string, face: Font, width: number): HTMLElement {
  const [first, last] = splitName(name);
  const fit = nameFit([first, last], face, face);
  const h1 = document.createElement("h1");
  h1.className = "pf pf-fit";
  h1.style.width = `${width}px`;
  for (const [key, value] of Object.entries(
    posterVars({ ...storeFace(DEFAULT_KIT), display: face, body: face }),
  ))
    h1.style.setProperty(key, value);
  for (const [text, size, kind] of [
    [first, fit.first, "pf-shout"],
    [last, fit.last, "pf-hush"],
  ] as const) {
    if (!text) continue;
    const half = document.createElement("span");
    half.className = kind;
    half.style.display = "block";
    half.style.fontSize = size;
    half.dataset.nameSize = size;
    text.split(" ").forEach((word, index) => {
      if (index > 0) half.append(" ");
      const span = document.createElement("span");
      span.dataset.nameWord = "";
      span.textContent = word;
      half.append(span);
    });
    h1.append(half);
  }
  document.body.append(h1);
  return h1;
}

beforeAll(async () => {
  const root = document.documentElement.style;
  root.setProperty("--font-display", '"Big Shoulders Display", "Archivo Black", sans-serif');
  root.setProperty("--font-cond", '"Big Shoulders Display", "Arial Narrow", sans-serif');
  await Promise.all([
    document.fonts.load('900 100px "Big Shoulders Display"'),
    document.fonts.load('700 100px "Big Shoulders Display"'),
    document.fonts.load('italic 400 100px "Instrument Serif"'),
  ]);
});

describe("a store's name on the poster", () => {
  for (const face of FACES) {
    for (const [device, width] of Object.entries(LINES)) {
      it(`never breaks inside a word in the ${face} face on a ${device}`, () => {
        for (const name of NAMES) {
          const h1 = headline(name, face, width);
          fitName(h1);
          for (const word of h1.querySelectorAll<HTMLElement>("[data-name-word]")) {
            const label = `${name} / ${word.textContent} (${face}, ${width}px)`;
            expect(word.getClientRects(), label).toHaveLength(1);
            expect(word.getBoundingClientRect().width, label).toBeLessThanOrEqual(width + 0.5);
          }
          h1.remove();
        }
      });
    }
  }

  it("leaves a name that already fits at the server's size", () => {
    for (const face of FACES) {
      const h1 = headline("Big Mike Customs", face, LINES.laptop);
      const before = [...h1.querySelectorAll<HTMLElement>("[data-name-size]")].map(
        (half) => getComputedStyle(half).fontSize,
      );
      fitName(h1);
      const after = [...h1.querySelectorAll<HTMLElement>("[data-name-size]")].map(
        (half) => getComputedStyle(half).fontSize,
      );
      expect(after, face).toEqual(before);
      h1.remove();
    }
  });
});
