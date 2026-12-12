import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { DesignLayer, PrintArea } from "../pod/types.ts";
import {
  canPublish,
  effectiveDpi,
  layerReach,
  layerWidthFraction,
  preflightVerdict,
  runPrintChecks,
  textFit,
} from "./preflight.ts";
import { shapeBorderWidth, shapeBox } from "./shapes.ts";

const AREA: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };

const WORD: DesignLayer = {
  id: "t",
  type: "text",
  text: "CROWN",
  font: "Archivo Black",
  color: "#d6ff3c",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
};

describe("the print check", () => {
  it("passes a centered line of light ink", () => {
    const checks = runPrintChecks({ layers: [WORD], area: AREA, garmentHex: "#141414" });
    assert.equal(preflightVerdict(checks), "pass");
    assert.equal(canPublish("pass", false), true);
  });

  it("fails ink that matches the garment, and an override is the only way through", () => {
    const checks = runPrintChecks({
      layers: [{ ...WORD, color: "#141414" }],
      area: AREA,
      garmentHex: "#141414",
    });
    const contrast = checks.find((check) => check.key === "contrast");
    assert.equal(contrast?.level, "fail");
    assert.equal(preflightVerdict(checks), "fail");
    assert.equal(canPublish("fail", false), false);
    assert.equal(canPublish("fail", true), true);
    assert.equal(canPublish("warn", false), true);
  });

  it("never lets a clash or an empty piece through, override or not", () => {
    const clash = { kind: "clash" } as const;
    assert.equal(canPublish("fail", true, [clash]), false);
    assert.equal(canPublish("fail", true, [{ kind: "empty" }]), false);
    assert.equal(canPublish("fail", true, [{ kind: "contrast" }]), true);
    assert.equal(canPublish("fail", false, [{ kind: "contrast" }]), false);
    assert.equal(canPublish("fail", true), true);
  });

  it("warns when a layer spills the box", () => {
    const checks = runPrintChecks({
      layers: [{ ...WORD, x: 0.02, scale: 2 }],
      area: AREA,
      garmentHex: "#141414",
    });
    assert.equal(checks.find((check) => check.key === "bounds")?.level, "warn");
    assert.equal(preflightVerdict(checks), "warn");
  });

  const bounds = (
    layers: DesignLayer[],
    images?: { layerId: string; widthPx: number; heightPx: number }[],
  ) =>
    runPrintChecks({ layers, area: AREA, garmentHex: "#141414", images }).find(
      (check) => check.key === "bounds",
    )?.level;

  it("passes the studio's own starting line, which the print file shrinks to fit", () => {
    // STREET ROYALTY, tilted, a little above centre: what every new piece starts with.
    const starter: DesignLayer = { ...WORD, text: "STREET ROYALTY", y: 0.46, rotation: -8 };
    assert.equal(bounds([starter]), "pass");
    for (const y of [0.3, 0.46, 0.5, 0.6, 0.7])
      assert.equal(bounds([{ ...starter, y }]), "pass", `y ${y}`);
  });

  it("warns when a long line is pushed off centre, since a fitted line still clips", () => {
    assert.equal(bounds([{ ...WORD, text: "STREET ROYALTY", x: 0.85 }]), "warn");
  });

  it("warns when a tall line sits on the bottom edge or a turned one leans out the top", () => {
    assert.equal(bounds([{ ...WORD, y: 0.98, scale: 2 }]), "warn");
    assert.equal(bounds([{ ...WORD, text: "STREET ROYALTY", y: 0.08, rotation: 30 }]), "warn");
  });

  it("measures a curve by the room its ends take", () => {
    const arch: DesignLayer = { ...WORD, text: "STREET ROYALTY", arc: -120, tracking: 0.1 };
    const flatReach = layerReach({ ...arch, arc: 0 }, AREA);
    const archReach = layerReach(arch, AREA);
    assert.ok(archReach.y > flatReach.y);
    assert.equal(bounds([{ ...arch, y: 0.5 }]), "pass");
    assert.equal(bounds([{ ...arch, y: 0.95 }]), "warn");
  });

  it("measures a picture at its own proportions", () => {
    const picture: DesignLayer = {
      id: "p",
      type: "image",
      src: "data:image/png;base64,AAAA",
      x: 0.5,
      y: 0.2,
      scale: 1,
      rotation: 0,
    };
    // Square, it fits. Three times taller than wide, it runs off the top.
    assert.equal(bounds([picture], [{ layerId: "p", widthPx: 600, heightPx: 600 }]), "pass");
    assert.equal(bounds([picture], [{ layerId: "p", widthPx: 600, heightPx: 1800 }]), "warn");
    assert.equal(bounds([{ ...picture, y: 0.5, scale: 2 }]), "warn");
  });

  it("grades artwork by the DPI it actually lands at", () => {
    const image: DesignLayer = {
      id: "art",
      type: "image",
      src: "data:image/png;base64,AAAA",
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
    };
    const placed = effectiveDpi({ layerId: "art", widthPx: 200, heightPx: 200 }, image, AREA);
    assert.ok(placed < 150);
    const soft = runPrintChecks({
      layers: [image],
      area: AREA,
      garmentHex: "#141414",
      images: [{ layerId: "art", widthPx: 200, heightPx: 200 }],
    });
    assert.equal(soft.find((check) => check.key === "dpi")?.level, "fail");
    const sharp = runPrintChecks({
      layers: [image],
      area: AREA,
      garmentHex: "#141414",
      images: [{ layerId: "art", widthPx: 2400, heightPx: 2400 }],
    });
    assert.equal(sharp.find((check) => check.key === "dpi")?.level, "pass");
    const unread = runPrintChecks({ layers: [image], area: AREA, garmentHex: "#141414" });
    assert.equal(unread.find((check) => check.key === "dpi")?.level, "warn");
  });

  it("ignores hidden art: no spill, no soft warning, nothing that blocks", () => {
    const tiny: DesignLayer = {
      id: "tiny",
      type: "image",
      src: "data:image/png;base64,AAAA",
      x: 0.98,
      y: 0.5,
      scale: 2,
      rotation: 0,
      hidden: true,
    };
    const checks = runPrintChecks({
      layers: [WORD, tiny],
      area: AREA,
      garmentHex: "#141414",
      images: [{ layerId: "tiny", widthPx: 40, heightPx: 40 }],
    });
    assert.equal(checks.find((check) => check.key === "bounds")?.level, "pass");
    assert.equal(checks.find((check) => check.key === "dpi"), undefined);
    assert.equal(preflightVerdict(checks), "pass");
    // Nothing shown is nothing to print.
    const empty = runPrintChecks({ layers: [{ ...WORD, hidden: true }], area: AREA, garmentHex: "#141414" });
    assert.equal(empty.find((check) => check.key === "empty")?.level, "fail");
  });

  it("fails an empty piece", () => {
    const checks = runPrintChecks({ layers: [], area: AREA, garmentHex: "#141414" });
    assert.equal(checks.find((check) => check.key === "empty")?.level, "fail");
  });
});

describe("shapes in the print check", () => {
  const star: DesignLayer = { id: "s", type: "shape", shape: "star", color: "#ff2d95", x: 0.5, y: 0.5, scale: 1, rotation: 30 };

  it("reach as far as their box turned by their rotation", () => {
    const box = shapeBox(star, AREA.widthIn);
    const turn = (30 * Math.PI) / 180;
    const reach = layerReach(star, AREA);
    assert.ok(Math.abs(reach.x - (box.w * Math.cos(turn) + box.h * Math.sin(turn)) / 2 / AREA.widthIn) < 1e-9);
    assert.ok(Math.abs(reach.y - (box.w * Math.sin(turn) + box.h * Math.cos(turn)) / 2 / AREA.heightIn) < 1e-9);
    const line: DesignLayer = { ...star, shape: "line", rotation: 0, stretch: 20 };
    assert.ok(Math.abs(layerReach(line, AREA).y - shapeBox(line, AREA.widthIn).h / 2 / AREA.heightIn) < 1e-9);
  });

  it("count a sticker border in their reach", () => {
    const flat = { ...star, rotation: 0 };
    const box = shapeBox(flat, AREA.widthIn);
    const bordered = layerReach({ ...flat, stroke: "#ffffff" }, AREA);
    assert.ok(Math.abs(bordered.x - (box.w + shapeBorderWidth(box.w, box.h)) / 2 / AREA.widthIn) < 1e-9);
  });

  it("spill like any layer, and get no picture or ink checks", () => {
    const checks = runPrintChecks({ layers: [{ ...star, x: 0.98 }], area: AREA, garmentHex: "#111111" });
    assert.equal(checks.find((check) => check.key === "bounds")?.level, "warn");
    assert.equal(checks.find((check) => check.key === "dpi"), undefined);
    assert.equal(checks.find((check) => check.key === "contrast"), undefined);
  });
});

describe("words shrink to fit, over one line or several", () => {
  const text = (patch: Partial<Extract<DesignLayer, { type: "text" }>>) =>
    ({ ...WORD, ...patch }) as Extract<DesignLayer, { type: "text" }>;
  const room = AREA.widthIn * 0.92;
  const asked = AREA.heightIn * 0.14;

  it("shrinks a flat line too wide for the spot instead of squeezing it", () => {
    const fits = textFit(text({}), AREA);
    assert.equal(fits.shrink, 1);
    assert.equal(fits.lines, 1);
    const long = textFit(text({ text: "STREET ROYALTY WORLD TOUR", scale: 1.5 }), AREA);
    assert.ok(long.shrink < 1);
    assert.ok(Math.abs(long.widthIn - room) < 0.01, `width ${long.widthIn}`);
    // Smaller letters, not thinner ones.
    assert.ok(Math.abs(long.letterIn - asked * 1.5 * long.shrink * 0.8) < 0.01);
  });

  it("sizes a block from its widest line and stands it as tall as its lines", () => {
    const one = textFit(text({ text: "NO DAYS" }), AREA);
    const three = textFit(text({ text: "NO DAYS\nOFF\nEVER" }), AREA);
    assert.equal(three.lines, 3);
    assert.equal(three.widthIn, one.widthIn);
    const size = three.letterIn / 0.8;
    // About three lines at 1.05 apart: two gaps and one line's ink.
    assert.ok(Math.abs(three.heightIn - (2 * 1.05 + 0.8) * size) < 1e-9);
    assert.ok(three.heightIn > 2.7 * 1.05 * size && three.heightIn < 3.2 * 1.05 * size);
    const loose = textFit(text({ text: "NO DAYS\nOFF\nEVER", leading: 1.6 }), AREA);
    assert.ok(loose.heightIn > three.heightIn);
  });

  it("reaches as far as the block, so a tall block on the bottom edge spills", () => {
    const block = text({ text: "NO DAYS\nOFF\nEVER", y: 0.5 });
    assert.ok(layerReach(block, AREA).y * 2 * AREA.heightIn - textFit(block, AREA).heightIn < 1e-9);
    const spills = runPrintChecks({ layers: [{ ...block, y: 0.9 }], area: AREA, garmentHex: "#141414" });
    assert.equal(spills.find((check) => check.key === "bounds")?.level, "warn");
    const one = runPrintChecks({ layers: [{ ...block, text: "NO DAYS", y: 0.9 }], area: AREA, garmentHex: "#141414" });
    assert.equal(one.find((check) => check.key === "bounds")?.level, "pass");
  });

  it("gives words the share of the width the block prints at", () => {
    const block = text({ text: "NO DAYS\nOFF" });
    assert.equal(layerWidthFraction(block, AREA), textFit(block, AREA).widthIn / AREA.widthIn);
    assert.equal(layerWidthFraction(block, AREA), layerWidthFraction(text({ text: "NO DAYS" }), AREA));
    assert.ok(layerWidthFraction(text({ text: "STREET ROYALTY WORLD TOUR", scale: 3 }), AREA) <= 0.98);
  });

  it("quotes several lines as one in the ink check", () => {
    const checks = runPrintChecks({ layers: [text({ text: "NO DAYS\nOFF" })], area: AREA, garmentHex: "#141414" });
    assert.match(checks.find((check) => check.key === "contrast")?.detail ?? "", /^"NO DAYS \/ OFF"/);
  });
});
