import { describe, expect, it } from "vitest";
import { areaSeams } from "../gfx/garments/seams.ts";
import { HOUSE_BLANKS } from "../pod/house-blanks.ts";
import type { DesignLayer, PrintArea } from "../pod/types.ts";
import { applyOps, stampKey, stampsNeeded, type ChatOp } from "./chat.ts";
import {
  blocksPublish,
  designIssues,
  issuesVerdict,
  SMALL_LETTER_IN,
  THIN_LINE_IN,
  verdictLine,
  type CheckInput,
  type DesignIssue,
  type SpotToCheck,
} from "./design-check.ts";
import { houseIdeas, landingOps, type IdeaPiece } from "./ideas.ts";
import { layerReach, textFit, type ImageFacts } from "./preflight.ts";

const TEE: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };
/** The long-sleeve's sleeve: tall and narrow. */
const SLEEVE: PrintArea = { placement: "sleeve_right", widthIn: 3, heightIn: 12, dpi: 150 };
const BLACK = "#080808";

const words = (patch: Partial<Extract<DesignLayer, { type: "text" }>> = {}): DesignLayer => ({
  id: "w1",
  type: "text",
  text: "NIGHT SHIFT",
  font: "Anton",
  color: "#ffffff",
  x: 0.5,
  y: 0.35,
  scale: 1,
  rotation: 0,
  ...patch,
});

const picture = (patch: Partial<Extract<DesignLayer, { type: "image" }>> = {}): DesignLayer => ({
  id: "p1",
  type: "image",
  src: "data:image/png;base64,AAAA",
  x: 0.5,
  y: 0.4,
  scale: 1,
  rotation: 0,
  ...patch,
});

function spot(layers: DesignLayer[], area: PrintArea = TEE, shape = "tee"): SpotToCheck {
  return {
    placement: area.placement,
    title: "Front",
    layers,
    area,
    seams: areaSeams({ shape, placement: area.placement, printArea: area }),
  };
}

function check(layers: DesignLayer[], options: { garment?: string; area?: PrintArea; shape?: string; images?: ImageFacts[] } = {}) {
  const shape = options.shape ?? "tee";
  const input: CheckInput = {
    spots: [spot(layers, options.area, shape)],
    garmentHex: options.garment ?? BLACK,
    images: options.images ?? [],
    shape,
  };
  return { input, issues: designIssues(input) };
}

/** Puts an issue's fix on the design the way the studio does, then checks again. */
function afterFix(input: CheckInput, issue: DesignIssue): { layers: DesignLayer[]; issues: DesignIssue[] } {
  const first = input.spots[0]!;
  const { canvas, skipped } = applyOps(
    { placement: first.placement, spots: { [first.placement]: first.layers }, selected: "" },
    issue.fix!.ops,
    { placements: [first.placement], stamps: {}, newId: (kind) => `${kind}-new` },
  );
  expect(skipped).toEqual([]);
  const layers = canvas.spots[first.placement] ?? [];
  return { layers, issues: designIssues({ ...input, spots: [{ ...first, layers }] }) };
}

describe("the design check catches each planted problem, and its one tap fixes it", () => {
  it("1. words that vanish on the garment", () => {
    const { input, issues } = check([words({ color: "#1c1c1c" })]);
    const found = issues.find((issue) => issue.kind === "contrast");
    expect(found).toMatchObject({ level: "fail", layer: "w1", title: "Words disappear", fix: { label: "Make it white" } });
    expect(issuesVerdict(issues)).toBe("fail");
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "contrast")).toEqual([]);
    expect(issuesVerdict(fixed.issues)).toBe("pass");
  });

  it("2. a design off to one side", () => {
    const { input, issues } = check([words({ x: 0.33, text: "NO DAYS OFF" })]);
    const found = issues.find((issue) => issue.kind === "off-centre");
    expect(found?.say).toMatch(/inches left of centre/);
    expect(found?.fix?.label).toBe("Centre it");
    const fixed = afterFix(input, found!);
    expect(fixed.issues).toEqual([]);
  });

  it("2b. leaves a small chest hit alone, since it is off to the side on purpose", () => {
    const { issues } = check([words({ x: 0.25, y: 0.15, scale: 0.4, text: "SR" })]);
    expect(issues.filter((issue) => issue.kind === "off-centre")).toEqual([]);
  });

  it("3. words too small to read", () => {
    const { input, issues } = check([words({ text: "est. 2026", scale: 0.15 })]);
    const found = issues.find((issue) => issue.kind === "tiny-words");
    expect(found?.say).toMatch(/prints only 0\.3 inches tall|prints only 0\.2 inches tall/);
    expect(found?.fix?.label).toMatch(/^Make it .* tall$/);
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "tiny-words")).toEqual([]);
    const grown = fixed.layers[0] as Extract<DesignLayer, { type: "text" }>;
    expect(textFit(grown, TEE).letterIn).toBeGreaterThanOrEqual(SMALL_LETTER_IN);
  });

  it("3b. a long line held small by a narrow sleeve breaks onto two lines in one edit", () => {
    const long = words({ text: "STREET ROYALTY WORLD TOUR", y: 0.5 });
    const { input, issues } = check([long], { area: SLEEVE });
    const found = issues.find((issue) => issue.kind === "tiny-words");
    expect(found?.title).toBe("Words too small");
    expect(found?.fix?.label).toBe("Break it onto two lines");
    expect(found?.fix?.ops).toHaveLength(1);
    const [op] = found!.fix!.ops;
    expect(op).toMatchObject({ op: "edit", layer: "w1", text: "STREET ROYALTY\nWORLD TOUR" });
    const fixed = afterFix(input, found!);
    expect(fixed.layers).toHaveLength(1);
    const block = fixed.layers[0] as Extract<DesignLayer, { type: "text" }>;
    expect(block.text.split("\n")).toHaveLength(2);
    expect(textFit(block, SLEEVE).letterIn).toBeGreaterThan(textFit(long as Extract<DesignLayer, { type: "text" }>, SLEEVE).letterIn * 1.15);
    expect(fixed.issues.filter((issue) => issue.kind === "tiny-words")).toEqual([]);
  });

  it("3b2. never breaks a curved line, which would lose its bend", () => {
    const arched = words({ text: "STREET ROYALTY WORLD TOUR", y: 0.5, arc: -40 });
    const found = check([arched], { area: SLEEVE }).issues.find((issue) => issue.kind === "tiny-words");
    expect(found?.title).toBe("Words too small");
    expect(found?.fix?.label).not.toBe("Break it onto two lines");
  });

  it("3c. leaves lines the designer broke alone, and only offers bigger letters", () => {
    const two = words({ text: "ROYALTY\nSTREET ROYALTY WORLD TOUR" });
    const found = check([two], { area: SLEEVE }).issues.find((issue) => issue.kind === "tiny-words");
    expect(found?.title).toBe("Words too small");
    expect(found?.fix?.label).not.toBe("Break it onto two lines");
    expect(found?.say).toMatch(/^"ROYALTY \/ STREET ROYALT…" prints only/);
  });

  it("4. a picture that prints blurry, and never a soft print without a word", () => {
    const images = [{ layerId: "p1", widthPx: 400, heightPx: 400 }];
    const { input, issues } = check([picture()], { images });
    const found = issues.find((issue) => issue.kind === "blurry");
    expect(found).toMatchObject({ level: "fail", fix: { label: "Shrink to 2.7 inches wide" } });
    expect(found?.say).toMatch(/64 dots an inch; the printer wants 150/);
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "blurry")).toEqual([]);
    // Anything under 150 at its size warns, however close.
    const close = check([picture()], { images: [{ layerId: "p1", widthPx: 920, heightPx: 920 }] });
    expect(close.issues.find((issue) => issue.kind === "blurry")?.level).toBe("warn");
    const sharp = check([picture()], { images: [{ layerId: "p1", widthPx: 940, heightPx: 940 }] });
    expect(sharp.issues.find((issue) => issue.kind === "blurry")).toBeUndefined();
  });

  it("5. art over the hoodie's pocket seam", () => {
    const hoodie: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };
    const images = [{ layerId: "p1", widthPx: 2000, heightPx: 2000 }];
    const { input, issues } = check([picture({ y: 0.72, scale: 1 })], { area: hoodie, shape: "hoodie", images });
    const found = issues.find((issue) => issue.kind === "seam");
    expect(found).toMatchObject({ title: "Art runs over a seam", fix: { label: "Move it above the pocket" } });
    expect(found?.say).toMatch(/crosses the pocket seam/);
    const fixed = afterFix(input, found!);
    expect(fixed.issues).toEqual([]);
  });
});

describe("the design check's fixes never half-apply or pass what it didn't check", () => {
  it("breaks a long line onto two lines on a spot already at the layer limit, since nothing is added", () => {
    const long = words({ text: "STREET ROYALTY WORLD TOUR", y: 0.5 });
    const others = Array.from({ length: 7 }, (_, index) =>
      words({ id: `w${index + 2}`, text: "X", x: 0.5, y: 0.08 + index * 0.12, scale: 0.6 }),
    );
    const { input, issues } = check([long, ...others], { area: SLEEVE });
    const found = issues.find((issue) => issue.kind === "tiny-words" && issue.layer === "w1");
    expect(found?.fix?.label).toBe("Break it onto two lines");
    const fixed = afterFix(input, found!);
    expect(fixed.layers).toHaveLength(8);
    expect(fixed.layers.find((layer) => layer.id === "w1")).toMatchObject({ text: "STREET ROYALTY\nWORLD TOUR" });
  });

  it("keeps a broken block inside the area when the words sit at the bottom edge", () => {
    const low = words({ text: "STREET ROYALTY WORLD TOUR", y: 0.97 });
    const { input, issues } = check([low], { area: SLEEVE });
    const found = issues.find((issue) => issue.kind === "tiny-words");
    expect(found?.fix?.label).toBe("Break it onto two lines");
    const fixed = afterFix(input, found!);
    const block = fixed.layers[0] as Extract<DesignLayer, { type: "text" }>;
    const reach = layerReach(block, SLEEVE);
    expect(block.y + reach.y).toBeLessThanOrEqual(1);
    expect(block.y - reach.y).toBeGreaterThanOrEqual(0);
    expect(fixed.issues).toEqual([]);
  });

  it("breaks turned words onto two lines too, the block turning as one", () => {
    const turned = words({ text: "STREET ROYALTY WORLD TOUR", y: 0.5, rotation: 30 });
    const { input, issues } = check([turned], { area: SLEEVE });
    const found = issues.find((issue) => issue.kind === "tiny-words");
    expect(found?.fix?.label).toBe("Break it onto two lines");
    const fixed = afterFix(input, found!);
    expect(fixed.layers[0]).toMatchObject({ rotation: 30, text: "STREET ROYALTY\nWORLD TOUR" });
    expect(fixed.issues.filter((issue) => issue.kind === "tiny-words" || issue.kind === "clip")).toEqual([]);
  });

  it("pulls shrunk, turned words fully inside a narrow sleeve", () => {
    const sleeve: PrintArea = { placement: "sleeve_right", widthIn: 3.5, heightIn: 12, dpi: 150 };
    // Shrunk to the width, it no longer runs past both sides; off centre it still does.
    const wide = words({ text: "NO DAYS OFF", scale: 3, rotation: 30, x: 0.75, y: 0.5 });
    const { input, issues } = check([wide], { area: sleeve });
    const found = issues.find((issue) => issue.kind === "clip");
    expect(found?.fix?.label).toBe("Pull it inside");
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "clip")).toEqual([]);
  });

  it("never calls words squeezed thin: long lines shrink instead", () => {
    const longs = ["THEY SAID I WOULD NEVER MAKE IT OUT", "STREET ROYALTY WORLD TOUR", "ROYALTY"].map((text) => words({ text, scale: 3 }));
    for (const area of [TEE, SLEEVE]) {
      for (const layer of longs) {
        for (const issue of check([layer], { area }).issues) expect(issue.title).not.toBe("Words squeezed thin");
      }
    }
  });

  it("pulls a shape past the edge back inside, and names it", () => {
    const badge: DesignLayer = { id: "b1", type: "shape", shape: "badge", color: "#d4a017", x: 0.9, y: 0.5, scale: 1.4, rotation: 0, stroke: "#ffffff" };
    const { input, issues } = check([badge]);
    const found = issues.find((issue) => issue.kind === "clip");
    expect(found?.say).toMatch(/^The badge runs past the edge/);
    expect(found?.fix?.label).toBe("Pull it inside");
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "clip")).toEqual([]);
  });

  it("never calls a picture clean before its size is known", () => {
    const { issues } = check([picture()]);
    expect(issues.find((issue) => issue.kind === "blurry")).toMatchObject({ level: "warn", title: "Sharpness not checked" });
    expect(issuesVerdict(issues)).not.toBe("pass");
  });
});

describe("the design check stays quiet when nothing is wrong", () => {
  it("passes a clean centred line", () => {
    const { issues } = check([words()]);
    expect(issues).toEqual([]);
    expect(issuesVerdict(issues)).toBe("pass");
    expect(verdictLine("pass", 0)).toMatch(/Clean/);
  });

  it("says there is nothing to print on an empty piece", () => {
    const { issues } = check([]);
    expect(issues).toMatchObject([{ kind: "empty", level: "fail" }]);
  });

  it("counts hidden layers as nothing: no problems from them, and all hidden is empty", () => {
    const dark = words({ id: "dark", color: "#111111", hidden: true });
    expect(check([words(), dark, picture({ hidden: true })]).issues).toEqual([]);
    expect(check([dark]).issues).toMatchObject([{ kind: "empty", level: "fail" }]);
  });

  it("finds no seam in a tee front, and the pocket only on a tall hoodie front", () => {
    expect(areaSeams({ shape: "tee", placement: "front", printArea: TEE })).toEqual([]);
    expect(areaSeams({ shape: "hoodie", placement: "front", printArea: { widthIn: 12, heightIn: 12 } })).toEqual([]);
    const pocket = areaSeams({ shape: "hoodie", placement: "front", printArea: TEE });
    expect(pocket.length).toBeGreaterThan(0);
    for (const seam of pocket) for (const [, y] of seam.points) expect(y).toBeCloseTo(0.83, 1);
    // A cap is stitched across its front seam on purpose.
    expect(areaSeams({ shape: "hat", placement: "front" })).toEqual([]);
  });

  it("checks every printed spot and names the spot", () => {
    const back: PrintArea = { placement: "back", widthIn: 12, heightIn: 16, dpi: 150 };
    const issues = designIssues({
      spots: [spot([words()]), { ...spot([words({ id: "w2", color: "#111111" })], back), title: "Back" }],
      garmentHex: BLACK,
      images: [],
      shape: "tee",
    });
    expect(issues.map((issue) => `${issue.kind}:${issue.spot}`)).toEqual(["contrast:back"]);
  });

  it("raises no failure on any of the shop's own house looks", () => {
    let serial = 0;
    for (const blank of HOUSE_BLANKS) {
      const piece: IdeaPiece = {
        id: blank.id,
        name: blank.name,
        group: "tees",
        shape: blank.shape,
        house: true,
        colors: blank.colors.map((color) => ({ name: color.name, hex: color.hex })),
        spots: blank.placements.map((item) => ({
          placement: item.placement,
          title: item.title,
          extraCents: 0,
          widthIn: item.widthIn,
          heightIn: item.heightIn,
        })),
      };
      for (const seed of [0, 1, 2]) {
        for (const card of houseIdeas([piece], seed === 1 ? "NO SLEEP" : "", seed)) {
          const ops: ChatOp[] = landingOps({ kind: "idea", card });
          const stamps: Record<string, string> = {};
          for (const need of stampsNeeded(ops)) stamps[stampKey(need.stamp, need.color)] = "data:image/png;base64,AAAA";
          const { canvas } = applyOps({ placement: card.placement, spots: {}, selected: "" }, ops, {
            placements: blank.placements.map((item) => item.placement),
            stamps,
            newId: (kind) => `${kind}-${(serial += 1)}`,
          });
          const spots = Object.entries(canvas.spots)
            .filter(([, layers]) => layers.length > 0)
            .map(([placement, layers]) => {
              const where = blank.placements.find((item) => item.placement === placement)!;
              const area = { placement, widthIn: where.widthIn, heightIn: where.heightIn, dpi: 150 };
              return { ...spot(layers, area, blank.shape), title: where.title };
            });
          const issues = designIssues({ spots, garmentHex: card.color.hex, images: [], shape: blank.shape });
          // Words on the house looks always read; stamps are measured in the studio, not here.
          expect(issues.filter((issue) => issue.level === "fail" || issue.kind === "tiny-words")).toEqual([]);
        }
      }
    }
  });
});

describe("the design check names spots Printful won't print together", () => {
  const BACK: PrintArea = { placement: "back", widthIn: 12, heightIn: 16, dpi: 150 };
  const OUTSIDE: PrintArea = { placement: "label_outside", widthIn: 3, heightIn: 3, dpi: 150 };
  const INSIDE: PrintArea = { placement: "label_inside", widthIn: 2.5, heightIn: 0.94, dpi: 150 };
  const at = (area: PrintArea, title: string, conflicts: string[], layers: DesignLayer[] = [words({ id: `w-${area.placement}`, text: "SR", scale: 3 })]): SpotToCheck => ({
    ...spot(layers, area, "hoodie"),
    title,
    conflicts,
  });

  it("fails once on the later spot of the pair, with one tap that clears it", () => {
    const input: CheckInput = {
      spots: [at(BACK, "Back", ["label_outside"]), at(OUTSIDE, "Outside label", ["back"])],
      garmentHex: BLACK,
      images: [],
      shape: "hoodie",
    };
    const clashes = designIssues(input).filter((issue) => issue.kind === "clash");
    expect(clashes).toHaveLength(1);
    expect(clashes[0]).toMatchObject({
      level: "fail",
      spot: "label_outside",
      title: "Can't print both",
      fix: { label: "Clear Outside label", ops: [{ op: "clear", spot: "label_outside" }] },
    });
    expect(clashes[0]?.say).toContain("Back");
    expect(clashes[0]?.say).toContain("Outside label");
    // It sorts right after an empty piece, ahead of every other failure.
    expect(designIssues(input)[0]?.kind).toBe("clash");
    expect(issuesVerdict(designIssues(input))).toBe("fail");
  });

  it("gives one issue per pair when all three hoodie spots have art", () => {
    const issues = designIssues({
      spots: [
        at(BACK, "Back", ["label_outside"]),
        at(INSIDE, "Inside label", ["label_outside"]),
        at(OUTSIDE, "Outside label", ["back", "label_inside"]),
      ],
      garmentHex: BLACK,
      images: [],
      shape: "hoodie",
    }).filter((issue) => issue.kind === "clash");
    expect(issues.map((issue) => issue.spot)).toEqual(["label_outside", "label_outside"]);
    expect(new Set(issues.map((issue) => issue.id)).size).toBe(2);
  });

  it("says nothing when the spots don't conflict, or one of them is empty", () => {
    const clean = (spots: SpotToCheck[]) =>
      designIssues({ spots, garmentHex: BLACK, images: [], shape: "hoodie" }).filter((issue) => issue.kind === "clash");
    expect(clean([at(BACK, "Back", []), at(OUTSIDE, "Outside label", [])])).toEqual([]);
    expect(clean([{ ...spot([words()], BACK, "hoodie"), title: "Back" }, { ...spot([words({ id: "w9" })], OUTSIDE, "hoodie"), title: "Outside label" }])).toEqual([]);
    expect(clean([at(BACK, "Back", ["label_outside"], []), at(OUTSIDE, "Outside label", ["back"])])).toEqual([]);
    expect(clean([at(BACK, "Back", ["label_outside"]), at(INSIDE, "Inside label", [])])).toEqual([]);
  });

  it("can't be published over, and neither can an empty piece; other fails can", () => {
    const issues = designIssues({
      spots: [at(BACK, "Back", ["label_outside"]), at(OUTSIDE, "Outside label", ["back"])],
      garmentHex: BLACK,
      images: [],
      shape: "hoodie",
    });
    const clash = issues.find((issue) => issue.kind === "clash")!;
    expect(blocksPublish(clash)).toBe(true);
    const [empty] = designIssues({ spots: [at(BACK, "Back", [], [])], garmentHex: BLACK, images: [], shape: "hoodie" });
    expect(empty?.kind).toBe("empty");
    expect(blocksPublish(empty!)).toBe(true);
    expect(blocksPublish({ ...clash, kind: "contrast" })).toBe(false);
    expect(blocksPublish({ ...clash, kind: "seam" })).toBe(false);
  });
});

describe("the thin-line check", () => {
  const SLEEVE: PrintArea = { placement: "sleeve_right", widthIn: 3.5, heightIn: 12, dpi: 150 };
  const shape = (patch: Partial<Extract<DesignLayer, { type: "shape" }>> = {}): DesignLayer => ({
    id: "s1",
    type: "shape",
    shape: "line",
    color: "#ffffff",
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    ...patch,
  });
  const thin = (layers: DesignLayer[], area: PrintArea = TEE) =>
    check(layers, { area }).issues.filter((issue) => issue.kind === "thin-line");

  it("uses Printful's floor: 5 pixels at 150 DPI", () => {
    expect(THIN_LINE_IN).toBe(5 / 150);
  });

  it("warns on a line at the smallest size on a sleeve, and its fix clears the rule", () => {
    const { input, issues } = check([shape({ scale: 0.15 })], { area: SLEEVE });
    const found = issues.find((issue) => issue.kind === "thin-line");
    expect(found).toMatchObject({ level: "warn", title: "Line too thin to print", layer: "s1", spot: "sleeve_right" });
    expect(found?.say).toBe("The line prints only 0.02 inches thick. Lines that thin break up on the press.");
    expect(found?.fix?.label).toBe("Make it thicker");
    expect(found?.fix?.ops).toHaveLength(1);
    expect(found?.fix?.ops[0]).toMatchObject({ op: "edit", layer: "s1" });
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "thin-line")).toEqual([]);
    // It asks for no more than it needs: a quarter over the floor.
    const scale = (found!.fix!.ops[0] as { scale: number }).scale;
    expect(scale).toBeGreaterThan(0.15);
    expect(scale).toBeLessThan(0.4);
  });

  it("nudges a thin line near the edge inside as it thickens it, so the fix never cuts it off", () => {
    const { input, issues } = check([shape({ scale: 0.15, x: 0.95 })], { area: SLEEVE });
    const found = issues.find((issue) => issue.kind === "thin-line");
    const op = found!.fix!.ops[0] as { scale: number; x?: number };
    expect(op.x).toBeLessThan(0.95);
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "thin-line" || issue.kind === "clip")).toEqual([]);
    // A line already well inside keeps its place.
    const [centred] = thin([shape({ scale: 0.15 })], SLEEVE);
    expect(centred!.fix!.ops[0]).not.toHaveProperty("x");
  });

  it("never warns on a solid star, or on a hidden thin line", () => {
    expect(thin([shape({ shape: "star", scale: 0.15 })], SLEEVE)).toEqual([]);
    expect(thin([shape({ scale: 0.15, hidden: true })], SLEEVE)).toEqual([]);
    expect(thin([shape()])).toEqual([]);
  });

  it("warns for the visible half of a small circle's sticker border", () => {
    const [found] = thin([shape({ shape: "circle", scale: 0.15, stroke: "#111111" })], SLEEVE);
    expect(found?.say).toMatch(/^The circle's sticker border shows only 0\.0\d inches\. Lines that thin break up on the press\.$/);
    expect(thin([shape({ shape: "circle", scale: 0.15 })], SLEEVE)).toEqual([]);
  });

  it("warns for a thin outline, and gives no fix when even the biggest size is too thin", () => {
    const [outline] = thin([shape({ shape: "rect", outline: true, stretch: 4, scale: 0.15 })], SLEEVE);
    expect(outline?.say).toMatch(/^The rectangle's outline prints only 0\.0\d inches thick\./);
    expect(outline?.fix).toBeDefined();
    // Stretch 120 on a sleeve: even at size 3 the line is about 0.035 inches, under a quarter over the floor.
    const [hopeless] = thin([shape({ stretch: 120, scale: 1 })], SLEEVE);
    expect(hopeless?.say).not.toContain(" 0 inches");
    expect(hopeless?.fix).toBeUndefined();
    // Size 3 would do on a long line, but it would run off the sleeve, and the clip fix would shrink it back.
    const [tooLong] = thin([shape({ stretch: 100, scale: 1 })], SLEEVE);
    expect(tooLong).toBeDefined();
    expect(tooLong?.fix).toBeUndefined();
  });

  it("never fails a piece, and sorts after tiny words", () => {
    const { issues } = check([shape({ scale: 0.15 }), words({ id: "w2", text: "hi", scale: 0.15, y: 0.2 })], { area: SLEEVE });
    expect(issues.filter((issue) => issue.kind === "thin-line").every((issue) => issue.level === "warn")).toBe(true);
    const kinds = issues.filter((issue) => issue.level === "warn").map((issue) => issue.kind);
    expect(kinds).toContain("tiny-words");
    expect(kinds.indexOf("tiny-words")).toBeLessThan(kinds.indexOf("thin-line"));
  });
});

describe("the full-zip hoodie's own spots", () => {
  const zip = HOUSE_BLANKS.find((blank) => blank.id === "hoodie-zip")!;
  const area = (placement: string): PrintArea => {
    const found = zip.placements.find((place) => place.placement === placement)!;
    return { placement, widthIn: found.widthIn, heightIn: found.heightIn, dpi: 150 };
  };

  it("fails a centred word on the front, and its one tap moves it clear of the zip", () => {
    const { input, issues } = check([words({ x: 0.5, y: 0.4 })], { area: area("front"), shape: zip.shape });
    const found = issues.find((issue) => issue.kind === "seam");
    expect(found).toMatchObject({ level: "fail", title: "Art runs over the zip", fix: { label: "Move it clear of the zip" } });
    const fixed = afterFix(input, found!);
    expect(fixed.issues.filter((issue) => issue.kind === "seam")).toEqual([]);
  });

  it("passes a word on the left chest, which no zip or seam crosses", () => {
    const { issues } = check([words({ text: "CHEY", x: 0.5, y: 0.5 })], { area: area("embroidery_chest_left"), shape: zip.shape });
    expect(issues.filter((issue) => issue.kind === "seam")).toEqual([]);
  });
});
