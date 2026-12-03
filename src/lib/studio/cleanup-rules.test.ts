import { describe, expect, it } from "vitest";
import type { Pixels } from "../gfx/effects.ts";
import {
  cleanFacts,
  cleanSteps,
  costLabel,
  lookPrompt,
  parsePlan,
  planCost,
  planSteps,
  readFacts,
  rulesPlan,
  sendEdge,
  type PictureFacts,
} from "./cleanup-rules.ts";

/** A picture filled by a function of x and y returning RGBA. */
function picture(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(paint(x, y), (y * width + x) * 4);
  }
  return { data, width, height };
}

const facts = (over: Partial<PictureFacts> = {}): PictureFacts => ({
  width: 800,
  height: 800,
  clearEdge: 0,
  plainEdge: 1,
  colors: 3,
  ...over,
});

describe("measuring a picture", () => {
  it("sees a two-colour logo in a white box", () => {
    const logo = picture(60, 40, (x, y) => (x > 15 && x < 45 && y > 10 && y < 30 ? [200, 20, 40, 255] : [255, 255, 255, 255]));
    expect(readFacts(logo, { width: 1200, height: 800 })).toEqual({
      width: 1200,
      height: 800,
      clearEdge: 0,
      plainEdge: 1,
      colors: 2,
    });
  });

  it("sees a cut-out picture's clear border", () => {
    const cut = picture(20, 20, (x, y) => (x > 4 && x < 15 && y > 4 && y < 15 ? [10, 10, 10, 255] : [0, 0, 0, 0]));
    const read = readFacts(cut);
    expect(read.clearEdge).toBe(1);
    expect(read.colors).toBe(1);
    expect(read.width).toBe(20);
  });

  it("sees a photo's many colours and busy edge", () => {
    const photo = picture(64, 64, (x, y) => [x * 4, y * 4, (x * y) % 256, 255]);
    const read = readFacts(photo);
    expect(read.colors).toBeGreaterThan(10);
    expect(read.plainEdge).toBeLessThan(0.3);
  });

  it("keeps facts from the browser in range and refuses nonsense", () => {
    expect(cleanFacts({ width: "900", height: 600.7, clearEdge: 4, plainEdge: -1, colors: 900 })).toEqual({
      width: 900,
      height: 600,
      clearEdge: 1,
      plainEdge: 0,
      colors: 64,
    });
    expect(cleanFacts({ width: 0, height: 10 })).toBeNull();
    expect(cleanFacts({ width: 50_000, height: 10 })).toBeNull();
    expect(cleanFacts(null)).toBeNull();
    expect(cleanFacts("big")).toBeNull();
  });
});

describe("choosing a path without Claude", () => {
  it("traces a flat logo, cutting its box first", () => {
    expect(rulesPlan(facts())).toMatchObject({ path: "flat", cut: true, by: "rules" });
    expect(rulesPlan(facts({ clearEdge: 1 }))).toMatchObject({ path: "flat", cut: false });
  });

  it("sharpens a photo, and cuts only a plain backdrop", () => {
    expect(rulesPlan(facts({ colors: 30, plainEdge: 0.2 }))).toMatchObject({ path: "photo", cut: false });
    expect(rulesPlan(facts({ colors: 30, plainEdge: 0.95 }))).toMatchObject({ path: "photo", cut: true });
  });

  it("leaves a big cut-out picture alone", () => {
    expect(rulesPlan(facts({ width: 2400, height: 3000, clearEdge: 0.97, colors: 30 }))).toMatchObject({ path: "keep", cut: false });
  });
});

describe("reading Claude's choice", () => {
  it("takes a clean answer, even wrapped in words", () => {
    const plan = parsePlan('Sure: {"path":"photo","cut":true,"famous":"","say":"A dog on a sofa. I will cut the sofa away."}', facts({ colors: 30 }));
    expect(plan).toEqual({ path: "photo", cut: true, famous: "", say: "A dog on a sofa. I will cut the sofa away.", by: "claude" });
  });

  it("passes on a famous mark and drops a 'none'", () => {
    expect(parsePlan('{"path":"flat","cut":true,"famous":"Nike","say":"A swoosh."}', facts())?.famous).toBe("Nike");
    expect(parsePlan('{"path":"flat","cut":true,"famous":"none","say":"x"}', facts())?.famous).toBe("");
  });

  it("won't leave a small picture as it is, or cut one already cut out", () => {
    expect(parsePlan('{"path":"keep","cut":false,"say":"Looks fine."}', facts({ width: 500, height: 500, colors: 3 }))).toMatchObject({
      path: "flat",
      cut: false,
    });
    expect(parsePlan('{"path":"keep","say":"ok"}', facts({ width: 500, height: 500, colors: 40 }))?.path).toBe("photo");
    expect(parsePlan('{"path":"flat","cut":true,"say":"ok"}', facts({ clearEdge: 1 }))?.cut).toBe(false);
    expect(parsePlan('{"path":"keep","cut":true,"say":"ok"}', facts({ width: 3000, height: 3000, clearEdge: 1 }))).toMatchObject({
      path: "keep",
      cut: false,
    });
  });

  it("fills in what Claude left out, and ignores what it can't read", () => {
    expect(parsePlan('{"path":"flat","cut":"yes"}', facts())).toMatchObject({ cut: false, say: rulesPlan(facts()).say });
    expect(parsePlan('{"path":"glow"}', facts())).toBeNull();
    expect(parsePlan("{not json}", facts())).toBeNull();
    expect(parsePlan("no idea", facts())).toBeNull();
  });
});

describe("steps and cost", () => {
  it("lists each path's paid steps in order", () => {
    expect(planSteps({ path: "flat", cut: true })).toEqual(["removeBackground", "vectorize"]);
    expect(planSteps({ path: "flat", cut: false })).toEqual(["vectorize"]);
    expect(planSteps({ path: "photo", cut: true })).toEqual(["crispUpscale", "removeBackground"]);
    expect(planSteps({ path: "photo", cut: false })).toEqual(["crispUpscale"]);
    expect(planSteps({ path: "keep", cut: true })).toEqual([]);
    // A photo already big enough is only cut, never enlarged.
    expect(planSteps({ path: "photo", cut: true }, { width: 2400, height: 1600 })).toEqual(["removeBackground"]);
    expect(planSteps({ path: "photo", cut: false }, { width: 2400, height: 1600 })).toEqual([]);
    expect(planSteps({ path: "photo", cut: false }, { width: 900, height: 600 })).toEqual(["crispUpscale"]);
    // Enlarging turns see-through parts white, so a cut-out photo is cut again after.
    expect(planSteps({ path: "photo", cut: false }, { width: 900, height: 600, clearEdge: 1 })).toEqual(["crispUpscale", "removeBackground"]);
  });

  it("takes only step lists a plan can make", () => {
    expect(cleanSteps(["crispUpscale", "removeBackground"])).toEqual(["crispUpscale", "removeBackground"]);
    expect(cleanSteps(["removeBackground", "crispUpscale"])).toBeNull();
    expect(cleanSteps(["vectorize", "vectorize"])).toBeNull();
    expect(cleanSteps([])).toBeNull();
    expect(cleanSteps("vectorize")).toBeNull();
  });

  it("sends a picture that will be enlarged small enough for the answer to fit", () => {
    expect(sendEdge(["crispUpscale"])).toBe(720);
    expect(sendEdge(["removeBackground", "vectorize"])).toBe(2048);
  });

  it("prices them at Recraft's list price and says it in cents", () => {
    expect(planCost(["removeBackground", "vectorize"])).toBe(20_000);
    expect(costLabel(20_000)).toBe("2¢");
    expect(costLabel(planCost(["crispUpscale", "removeBackground"]))).toBe("1.4¢");
    expect(costLabel(0)).toBe("free");
  });

  it("tells Claude what was measured", () => {
    expect(lookPrompt(facts({ clearEdge: 0.5 }))).toBe(
      "Measured: 800 x 800 pixels, 50% of the border see-through, 100% of the border one plain colour, about 3 main colours.",
    );
  });
});
