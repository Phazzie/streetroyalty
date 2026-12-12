import { describe, expect, it, vi } from "vitest";
import { measureLayer, renderPreview, renderPrintFile } from "@/components/studio/print-file";
import { createSandboxProvider } from "@/lib/pod/sandbox.ts";
import knewaveFile from "@fontsource/knewave/files/knewave-latin-400-normal.woff2?url";
import type { DesignLayer, PrintArea } from "@/lib/pod/types.ts";
import { THIN_LINE_IN } from "@/lib/studio/design-check.ts";
import { layerReach } from "@/lib/studio/preflight.ts";
import { fontShorthand } from "@/lib/studio/fonts.ts";
import { SHAPE_KINDS, SHAPE_SHARE, type ShapeKind } from "@/lib/studio/shapes.ts";
import { TEXT_PRESETS, isFlatText } from "@/lib/studio/textfx.ts";
import {
  MAX_PRINT,
  imageDimensions,
  parsePrintFile,
  printQualityWarning,
} from "@/lib/studio/validate.ts";

/**
 * The print file is the one thing a factory actually receives, and it is drawn
 * on a canvas, so these run in a real browser. They check what comes out of the
 * exporter with the same code the server uses to judge an upload.
 */

const WORD: DesignLayer = {
  id: "t",
  type: "text",
  text: "CROWN",
  font: "Archivo Black",
  color: "#ff2d95",
  x: 0.5,
  y: 0.5,
  scale: 1,
  rotation: 0,
};

type Slot = { product: string; area: PrintArea };

async function everyPrintArea(): Promise<Slot[]> {
  const provider = createSandboxProvider();
  const { products } = await provider.listProducts();
  const slots: Slot[] = [];
  for (const listed of products) {
    const product = await provider.getProduct(listed.id);
    const seen = new Set<string>();
    for (const variant of product.variants) {
      for (const area of variant.printAreas) {
        if (seen.has(area.placement)) continue;
        seen.add(area.placement);
        slots.push({ product: product.name, area });
      }
    }
  }
  return slots;
}

function sizeOf(dataUrl: string): { width: number; height: number } {
  const file = parsePrintFile(dataUrl);
  const size = file && imageDimensions(file.mime, file.base64);
  if (!size) throw new Error("The export is not a readable image.");
  return size;
}

async function pixels(dataUrl: string): Promise<ImageData> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/** Where the ink is: the box around every pixel that is not transparent. */
function inkBox(data: ImageData) {
  let left = data.width;
  let right = -1;
  let top = data.height;
  let bottom = -1;
  for (let y = 0; y < data.height; y += 1) {
    for (let x = 0; x < data.width; x += 1) {
      if ((data.data[(y * data.width + x) * 4 + 3] ?? 0) < 32) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  return {
    width: right - left + 1,
    height: bottom - top + 1,
    cx: (left + right) / 2 / data.width,
    cy: (top + bottom) / 2 / data.height,
  };
}

function squareArt(color: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 64, 64);
  return canvas.toDataURL("image/png");
}

/** Artwork that will not compress: the worst case for file size. */
function noiseArt(edge: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = edge;
  canvas.height = edge;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  const data = ctx.createImageData(edge, edge);
  let seed = 7;
  for (let index = 0; index < data.data.length; index += 1) {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    data.data[index] = index % 4 === 3 ? 255 : (seed >> 16) & 0xff;
  }
  ctx.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png");
}

const slots = await everyPrintArea();
const TEE_FRONT: PrintArea = { placement: "front", widthIn: 12, heightIn: 16, dpi: 150 };

describe("the print file the studio exports", () => {
  it("covers every product and placement in the catalog", () => {
    expect(slots.length).toBeGreaterThanOrEqual(8);
  });

  it.each(slots)("is sharp enough for the $product $area.placement", async ({ area }) => {
    const size = sizeOf(await renderPrintFile(area, [WORD]));
    expect(printQualityWarning(size, area)).toBeNull();
  });

  it.each(slots)("keeps the shape of the $product $area.placement", async ({ area }) => {
    const size = sizeOf(await renderPrintFile(area, [WORD]));
    expect(size.width / size.height).toBeCloseTo(area.widthIn / area.heightIn, 1);
  });

  it("is accepted by the server as an upload", async () => {
    const file = await renderPrintFile(TEE_FRONT, [WORD]);
    expect(parsePrintFile(file)?.mime).toBe("image/png");
  });

  it("exports a tee front at the printer's full resolution", async () => {
    expect(sizeOf(await renderPrintFile(TEE_FRONT, [WORD]))).toEqual({ width: 1800, height: 2400 });
  });

  it("steps down in size, keeping its shape, when the artwork is too heavy to upload at full size", async () => {
    const heavy: DesignLayer = {
      id: "noise",
      type: "image",
      src: noiseArt(1000),
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
    };
    const file = await renderPrintFile(TEE_FRONT, [heavy]);
    const size = sizeOf(file);
    expect(file.length).toBeLessThanOrEqual(MAX_PRINT);
    expect(size.width).toBeLessThan(1800);
    expect(size.width / size.height).toBeCloseTo(0.75, 2);
  });

  it("says what to change when the artwork is too heavy to fit at any usable size", async () => {
    const wall: DesignLayer = {
      id: "noise",
      type: "image",
      src: noiseArt(1000),
      x: 0.5,
      y: 0.5,
      scale: 1.9,
      rotation: 0,
    };
    await expect(renderPrintFile(TEE_FRONT, [wall])).rejects.toThrow(
      /too heavy to print.*smaller or simpler/,
    );
  });

  it("is transparent wherever nothing was placed", async () => {
    const data = await pixels(await renderPrintFile(TEE_FRONT, [WORD]));
    const alphaAt = (x: number, y: number) => data.data[(y * data.width + x) * 4 + 3];
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(data.width - 1, data.height - 1)).toBe(0);
    expect(inkBox(data)).not.toBeNull();
  });

  it("puts a layer where the designer put it", async () => {
    const art: DesignLayer = {
      id: "a",
      type: "image",
      src: squareArt("#00ff00"),
      x: 0.25,
      y: 0.75,
      scale: 0.5,
      rotation: 0,
    };
    const data = await pixels(await renderPrintFile(TEE_FRONT, [art]));
    const box = inkBox(data);
    expect(box?.cx).toBeCloseTo(0.25, 2);
    expect(box?.cy).toBeCloseTo(0.75, 2);
    // Artwork is drawn at 52% of the print width at scale 1.
    expect((box?.width ?? 0) / data.width).toBeCloseTo(0.26, 2);
    expect(box?.width).toBeCloseTo(box?.height ?? 0, -1);
  });

  it("draws each piece of artwork in its own place when two layers carry the same id", async () => {
    const at = (src: string, x: number): DesignLayer => ({
      id: "img-1",
      type: "image",
      src,
      x,
      y: 0.5,
      scale: 0.4,
      rotation: 0,
    });
    const data = await pixels(
      await renderPrintFile(TEE_FRONT, [
        at(squareArt("#ff0000"), 0.25),
        at(squareArt("#0000ff"), 0.75),
      ]),
    );
    const colorAt = (x: number) => {
      const index = (Math.round(data.height / 2) * data.width + Math.round(data.width * x)) * 4;
      return [data.data[index], data.data[index + 1], data.data[index + 2]];
    };
    expect(colorAt(0.25)).toEqual([255, 0, 0]);
    expect(colorAt(0.75)).toEqual([0, 0, 255]);
  });

  it("scales a layer by the designer's scale", async () => {
    const at = async (scale: number) => {
      const art: DesignLayer = {
        id: "a",
        type: "image",
        src: squareArt("#00ff00"),
        x: 0.5,
        y: 0.5,
        scale,
        rotation: 0,
      };
      return inkBox(await pixels(await renderPrintFile(TEE_FRONT, [art])))?.width ?? 0;
    };
    expect((await at(1)) / (await at(0.5))).toBeCloseTo(2, 1);
  });

  it("turns a layer by the designer's rotation", async () => {
    const flat = inkBox(await pixels(await renderPrintFile(TEE_FRONT, [WORD])));
    const turned = inkBox(
      await pixels(await renderPrintFile(TEE_FRONT, [{ ...WORD, rotation: 90 }])),
    );
    expect(flat && flat.width > flat.height).toBe(true);
    expect(turned && turned.height > turned.width).toBe(true);
    expect(turned?.cx).toBeCloseTo(0.5, 1);
    expect(turned?.cy).toBeCloseTo(0.5, 1);
  });

  it("prints text in the color the designer chose", async () => {
    const data = await pixels(await renderPrintFile(TEE_FRONT, [WORD]));
    let pink = 0;
    let other = 0;
    const near = (value: number | undefined, want: number) => Math.abs((value ?? 0) - want) <= 2;
    for (let index = 0; index < data.data.length; index += 4) {
      // Edge pixels are blended with the transparent backdrop. Only solid ink has to match.
      if (data.data[index + 3] !== 255) continue;
      const isPink =
        near(data.data[index], 0xff) &&
        near(data.data[index + 1], 0x2d) &&
        near(data.data[index + 2], 0x95);
      if (isPink) pink += 1;
      else other += 1;
    }
    expect(pink).toBeGreaterThan(1000);
    expect(other).toBe(0);
  });

  it.each(TEXT_PRESETS.filter((preset) => !isFlatText(preset.fx)))(
    "keeps a long line with the $name curve inside the file",
    async ({ fx }) => {
      const line: DesignLayer = { ...WORD, text: "STREET ROYALTY", ...fx };
      const data = await pixels(await renderPrintFile(TEE_FRONT, [line]));
      const box = inkBox(data);
      if (!box) throw new Error("nothing printed");
      const left = box.cx - box.width / data.width / 2;
      const right = box.cx + box.width / data.width / 2;
      expect(left).toBeGreaterThan(0.02);
      expect(right).toBeLessThan(0.98);
      // Fitted, not shrunk to a speck.
      expect(box.width / data.width).toBeGreaterThan(0.5);
    },
  );

  it("centres a curved line where the designer put it", async () => {
    for (const arc of [-38, 34]) {
      const line: DesignLayer = { ...WORD, text: "STREET ROYALTY", y: 0.5, arc, tracking: 0.06 };
      const box = inkBox(await pixels(await renderPrintFile(TEE_FRONT, [line])));
      expect(box?.cx).toBeCloseTo(0.5, 1);
      expect(box?.cy).toBeCloseTo(0.5, 1);
    }
  });

  it("prints an arched word left to right", async () => {
    // A thin letter then a wide one: the wide one's ink has to land on the right.
    const line: DesignLayer = { ...WORD, text: "IW", arc: -60, tracking: 0.4 };
    const data = await pixels(await renderPrintFile(TEE_FRONT, [line]));
    let leftInk = 0;
    let rightInk = 0;
    for (let y = 0; y < data.height; y += 2) {
      for (let x = 0; x < data.width; x += 2) {
        if ((data.data[(y * data.width + x) * 4 + 3] ?? 0) < 32) continue;
        if (x < data.width / 2) leftInk += 1;
        else rightInk += 1;
      }
    }
    expect(rightInk).toBeGreaterThan(leftInk * 1.3);
  });

  it("asks for every font its words use before it draws any text", async () => {
    const load = vi.spyOn(document.fonts, "load");
    await renderPrintFile(TEE_FRONT, [WORD, { ...WORD, id: "t2", font: "Outfit", y: 0.7 }]);
    const asked = load.mock.calls.map((call) => String(call[0]));
    expect(asked.some((font) => font.includes("Archivo Black"))).toBe(true);
    expect(asked.some((font) => font.includes("Outfit"))).toBe(true);
    load.mockRestore();
  });

  it("asks each face for the letters its words use", async () => {
    const load = vi.spyOn(document.fonts, "load");
    await renderPrintFile(TEE_FRONT, [{ ...WORD, text: "NO DAYS\nOFF", font: "Knewave" }]);
    expect(load.mock.calls.some((call) => String(call[0]).includes("Knewave") && call[1] === "NO DAYS OFF")).toBe(true);
    load.mockRestore();
  });

  it("refuses to print when a face the page serves did not load, and says so plainly", async () => {
    // A served face whose file is broken, as when the connection drops mid-download.
    const broken = new FontFace("Holtwood One SC", "url(data:font/woff2;base64,AAAA)");
    document.fonts.add(broken);
    try {
      await expect(renderPrintFile(TEE_FRONT, [{ ...WORD, font: "Holtwood One SC" }])).rejects.toThrow(
        "The letters for Holtwood One SC did not load, so the print file was not made. Check your connection and try again.",
      );
      // The live preview never refuses: it repaints when the face arrives.
      await expect(renderPreview(TEE_FRONT, [{ ...WORD, font: "Holtwood One SC" }])).resolves.toMatch(/^data:image\/png/);
      // A hidden layer in that face prints nothing, so it stops nothing.
      await expect(renderPrintFile(TEE_FRONT, [WORD, { ...WORD, id: "h", font: "Holtwood One SC", hidden: true }])).resolves.toMatch(/^data:image\/png/);
    } finally {
      document.fonts.delete(broken);
    }
  });

  it("judges each face by its own letters, not by a broken copy of the fallback", async () => {
    const knewave = new FontFace("Knewave", `url(${knewaveFile})`);
    const broken = new FontFace("Archivo Black", "url(data:font/woff2;base64,AAAA)");
    document.fonts.add(knewave);
    document.fonts.add(broken);
    try {
      await expect(renderPrintFile(TEE_FRONT, [{ ...WORD, font: "Knewave" }])).resolves.toMatch(/^data:image\/png/);
      expect(knewave.status).toBe("loaded");
      // The fallback face itself, in use and broken, is still refused by its own name.
      await expect(renderPrintFile(TEE_FRONT, [WORD])).rejects.toThrow("The letters for Archivo Black did not load");
    } finally {
      document.fonts.delete(knewave);
      document.fonts.delete(broken);
    }
  });

  it("draws as before when the page serves no face of that name", async () => {
    expect([...document.fonts].some((face) => face.family.replace(/["']/g, "") === "Sigmar One")).toBe(false);
    await expect(renderPrintFile(TEE_FRONT, [{ ...WORD, font: "Sigmar One" }])).resolves.toMatch(/^data:image\/png/);
  });

  it("says so when a piece of artwork cannot be drawn, instead of printing without it", async () => {
    const broken: DesignLayer = {
      id: "a",
      type: "image",
      src: "data:image/png;base64,AAAA",
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
    };
    await expect(renderPrintFile(TEE_FRONT, [WORD, broken])).rejects.toThrow(/artwork/i);
  });
});

/** Art with ink on its left half only, so a mirror shows. */
function halfArt(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#ff0000";
  ctx.fillRect(0, 0, 32, 32);
  return canvas.toDataURL("image/png");
}

function inkEdges(data: ImageData): { left: number; right: number } {
  let left = data.width;
  let right = -1;
  for (let y = 0; y < data.height; y += 4) {
    for (let x = 0; x < data.width; x += 1) {
      if ((data.data[(y * data.width + x) * 4 + 3] ?? 0) < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  return { left, right };
}

describe("layer looks in the print file", () => {
  const HALF: DesignLayer = {
    id: "h",
    type: "image",
    src: halfArt(),
    x: 0.3,
    y: 0.5,
    scale: 1,
    rotation: 0,
  };

  it("halves every pixel's alpha at opacity 0.5", async () => {
    const solid = await pixels(await renderPrintFile(TEE_FRONT, [WORD]));
    const faded = await pixels(await renderPrintFile(TEE_FRONT, [{ ...WORD, opacity: 0.5 }]));
    let inked = 0;
    let worst = 0;
    for (let index = 3; index < solid.data.length; index += 4) {
      const full = solid.data[index] ?? 0;
      if (full > 0) inked += 1;
      worst = Math.max(worst, Math.abs((faded.data[index] ?? 0) - full / 2));
    }
    expect(inked).toBeGreaterThan(1000);
    expect(worst).toBeLessThanOrEqual(1.5);
  });

  it("fades a sticker outline and its letters as one piece", async () => {
    const sticker: DesignLayer = { ...WORD, stroke: "#ffffff" };
    const solid = await pixels(await renderPrintFile(TEE_FRONT, [sticker]));
    const faded = await pixels(await renderPrintFile(TEE_FRONT, [{ ...sticker, opacity: 0.5 }]));
    let worst = 0;
    for (let index = 3; index < solid.data.length; index += 4) {
      worst = Math.max(worst, Math.abs((faded.data[index] ?? 0) - (solid.data[index] ?? 0) / 2));
    }
    expect(worst).toBeLessThanOrEqual(1.5);
  });

  it("mirrors a flipped layer about its own centre", async () => {
    const plain = inkEdges(await pixels(await renderPrintFile(TEE_FRONT, [HALF])));
    const flipped = inkEdges(
      await pixels(await renderPrintFile(TEE_FRONT, [{ ...HALF, flipX: true }])),
    );
    const centre = 0.3 * 1800;
    expect(plain.right).toBeLessThanOrEqual(centre + 1);
    expect(flipped.left).toBeGreaterThanOrEqual(centre - 1);
    // The same ink, the other side of the layer's centre.
    expect(Math.abs(centre - plain.left - (flipped.right + 1 - centre))).toBeLessThanOrEqual(2);
  });

  it("reuses its scratch canvas, and nothing from one file leaks into the next", async () => {
    const faded: DesignLayer = { ...WORD, opacity: 0.5 };
    const first = await renderPrintFile(TEE_FRONT, [faded]);
    await renderPrintFile({ placement: "back", widthIn: 10, heightIn: 10, dpi: 150 }, [
      { ...HALF, opacity: 0.4 },
    ]);
    const make = vi.spyOn(document, "createElement");
    const again = await renderPrintFile(TEE_FRONT, [faded, { ...HALF, opacity: 0.6 }]);
    const canvases = make.mock.calls.filter((call) => call[0] === "canvas").length;
    make.mockRestore();
    // Only the file's own canvas is new.
    expect(canvases).toBe(1);
    expect(await renderPrintFile(TEE_FRONT, [faded])).toBe(first);
    expect(again).not.toBe(first);
  });

  it("never loads a hidden picture, so a broken one cannot stop the export", async () => {
    const broken: DesignLayer = {
      id: "gone",
      type: "image",
      src: "https://127.0.0.1:1/missing.png",
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      hidden: true,
    };
    // Shown, the same picture stops the export, so the hidden one really is skipped.
    await expect(renderPrintFile(TEE_FRONT, [HALF, { ...broken, hidden: false }])).rejects.toThrow(
      /artwork/i,
    );
    expect(await renderPrintFile(TEE_FRONT, [broken, HALF])).toBe(
      await renderPrintFile(TEE_FRONT, [HALF]),
    );
    expect(await renderPreview(TEE_FRONT, [broken, HALF])).toBe(
      await renderPreview(TEE_FRONT, [HALF]),
    );
  });

  it("leaves a hidden layer out of the file", async () => {
    const alone = await renderPrintFile(TEE_FRONT, [HALF]);
    const withHidden = await renderPrintFile(TEE_FRONT, [HALF, { ...WORD, hidden: true }]);
    expect(withHidden).toBe(alone);
  });

  it("draws looks written at their defaults exactly as layers without them", async () => {
    const defaults = { opacity: 1, flipX: false, flipY: false, locked: false, hidden: false };
    const bare = await renderPrintFile(TEE_FRONT, [WORD, HALF]);
    const explicit = await renderPrintFile(TEE_FRONT, [
      { ...WORD, ...defaults },
      { ...HALF, ...defaults },
    ]);
    expect(explicit).toBe(bare);
  });
});

describe("shapes in the print file", () => {
  const shape = (kind: ShapeKind, extra: Partial<Extract<DesignLayer, { type: "shape" }>> = {}): DesignLayer => ({
    id: `s-${kind}`,
    type: "shape",
    shape: kind,
    color: "#2b3fd6",
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    ...extra,
  });
  const alpha = (data: ImageData, x: number, y: number) =>
    data.data[(Math.round(y) * data.width + Math.round(x)) * 4 + 3] ?? 0;

  /** Every inked pixel lies inside the box centred on cx, cy, grown by `grow` each side. */
  function inkInside(data: ImageData, box: { left: number; right: number; top: number; bottom: number }) {
    let inside = 0;
    let outside = 0;
    for (let y = 0; y < data.height; y += 1) {
      for (let x = 0; x < data.width; x += 1) {
        if ((data.data[(y * data.width + x) * 4 + 3] ?? 0) === 0) continue;
        if (x + 1 > box.left && x < box.right && y + 1 > box.top && y < box.bottom) inside += 1;
        else outside += 1;
      }
    }
    return { inside, outside };
  }

  const measure = (layer: DesignLayer, width: number, height: number) => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("no canvas");
    return measureLayer(ctx, width, height, layer);
  };

  for (const kind of SHAPE_KINDS) {
    for (const look of [{}, { outline: true }, { stroke: "#ffffff" }] as const) {
      it(`paints a ${kind} ${JSON.stringify(look)} only inside the box the stage measures`, async () => {
        const layer = shape(kind, look);
        const data = await pixels(await renderPrintFile(TEE_FRONT, [layer]));
        const box = measure(layer, data.width, data.height);
        const cx = 0.5 * data.width;
        const cy = 0.5 * data.height;
        const found = inkInside(data, { left: cx - box.w / 2 - 1, right: cx + box.w / 2 + 1, top: cy - box.h / 2 - 1, bottom: cy + box.h / 2 + 1 });
        expect(found.inside).toBeGreaterThan(100);
        expect(found.outside).toBe(0);
        // And the box hugs the ink on at least one axis.
        const ink = inkBox(data)!;
        expect(Math.max(ink.width / box.w, ink.height / box.h)).toBeGreaterThan(0.95);
      });
    }
  }

  /** On the row through the middle, how many pixels each edge takes from clear to full ink. */
  function edgeRamps(data: ImageData, y: number) {
    const row = Array.from({ length: data.width }, (_, x) => alpha(data, x, y));
    const firstFull = row.indexOf(255);
    const lastFull = row.lastIndexOf(255);
    let lastClearBefore = firstFull;
    while (lastClearBefore > 0 && row[lastClearBefore] !== 0) lastClearBefore -= 1;
    let firstClearAfter = lastFull;
    while (firstClearAfter < row.length - 1 && row[firstClearAfter] !== 0) firstClearAfter += 1;
    return { left: firstFull - lastClearBefore, right: firstClearAfter - lastFull, firstFull };
  }

  it("prints a circle as sharp as the real 150 DPI file can hold", async () => {
    const front = slots.find((slot) => slot.area.placement === "front")!.area;
    expect(front.dpi ?? 150).toBe(150);
    const file = await renderPrintFile(front, [shape("circle")]);
    expect(sizeOf(file).width).toBe(Math.round(front.widthIn * 150));
    const data = await pixels(file);
    const ramps = edgeRamps(data, data.height / 2);
    expect(ramps.firstFull).toBeGreaterThan(0);
    expect(ramps.left).toBeLessThanOrEqual(2);
    expect(ramps.right).toBeLessThanOrEqual(2);
    expect(printQualityWarning(sizeOf(file), front)).toBeNull();
  });

  it("has no size limit of its own: a 300 DPI file is just as sharp", async () => {
    const area: PrintArea = { placement: "front", widthIn: 4, heightIn: 4, dpi: 300 };
    const file = await renderPrintFile(area, [shape("circle")]);
    expect(sizeOf(file).width).toBe(1200);
    const ramps = edgeRamps(await pixels(file), 600);
    expect(ramps.left).toBeLessThanOrEqual(2);
    expect(ramps.right).toBeLessThanOrEqual(2);
  });

  it("holds ink in a line 5 pixels thick at 150 DPI, flat and turned", async () => {
    // The print check's floor, Printful's 5 px at 150 DPI. A line at stretch 120, that thick on a 12 inch area.
    const scale = (THIN_LINE_IN * 120) / (TEE_FRONT.widthIn * SHAPE_SHARE);
    for (const rotation of [0, 45]) {
      const data = await pixels(await renderPrintFile(TEE_FRONT, [shape("line", { stretch: 120, scale, rotation })]));
      const cx = data.width / 2;
      const cy = data.height / 2;
      const turn = (rotation * Math.PI) / 180;
      // Walk across the line, square to it, through its middle.
      let full = 0;
      for (let step = -10; step <= 10; step += 1) {
        if (alpha(data, cx - step * Math.sin(turn), cy + step * Math.cos(turn)) === 255) full += 1;
      }
      expect(full, `at ${rotation} degrees`).toBeGreaterThanOrEqual(4);
    }
  });

  it("paints a turned, flipped, bordered star only inside the reach the print check works out", async () => {
    const star = shape("star", { rotation: 30, flipX: true, stroke: "#ffffff", x: 0.4, y: 0.6 });
    const data = await pixels(await renderPrintFile(TEE_FRONT, [star]));
    const reach = layerReach(star, TEE_FRONT);
    const found = inkInside(data, {
      left: (0.4 - reach.x) * data.width - 1,
      right: (0.4 + reach.x) * data.width + 1,
      top: (0.6 - reach.y) * data.height - 1,
      bottom: (0.6 + reach.y) * data.height + 1,
    });
    expect(found.inside).toBeGreaterThan(1000);
    expect(found.outside).toBe(0);
  });

  it("fades at opacity 0.5, turns over when flipped, and leaves nothing when hidden", async () => {
    const solid = await pixels(await renderPrintFile(TEE_FRONT, [shape("badge", { stroke: "#ffffff" })]));
    const faded = await pixels(await renderPrintFile(TEE_FRONT, [shape("badge", { stroke: "#ffffff", opacity: 0.5 })]));
    let worst = 0;
    for (let index = 3; index < solid.data.length; index += 4) {
      worst = Math.max(worst, Math.abs((faded.data[index] ?? 0) - (solid.data[index] ?? 0) / 2));
    }
    expect(worst).toBeLessThanOrEqual(1.5);

    const upright = await pixels(await renderPrintFile(TEE_FRONT, [shape("star")]));
    const turned = await pixels(await renderPrintFile(TEE_FRONT, [shape("star", { flipY: true })]));
    const top = inkBox(upright)!;
    const topY = (top.cy * upright.height) - top.height / 2 + 3;
    expect(alpha(upright, upright.width / 2, topY)).toBe(255);
    expect(alpha(turned, turned.width / 2, topY)).toBe(0);

    const empty = await renderPrintFile(TEE_FRONT, []);
    expect(await renderPrintFile(TEE_FRONT, [shape("star", { hidden: true })])).toBe(empty);
  });

  it("makes a shape-only file the server takes without a sharpness warning", async () => {
    const file = await renderPrintFile(TEE_FRONT, SHAPE_KINDS.map((kind, index) => shape(kind, { x: 0.2 + index * 0.15, scale: 0.4 })));
    expect(parsePrintFile(file)).not.toBeNull();
    expect(printQualityWarning(sizeOf(file), TEE_FRONT)).toBeNull();
  });
});

describe("words over several lines, and lines too long for their spot", () => {
  const W = TEE_FRONT.widthIn * 150;
  const H = TEE_FRONT.heightIn * 150;
  const words = (patch: Partial<Extract<DesignLayer, { type: "text" }>>): DesignLayer => ({ ...WORD, ...patch }) as DesignLayer;
  const measured = (layer: DesignLayer) => {
    const ctx = document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("no canvas");
    return measureLayer(ctx, W, H, layer);
  };

  /** Runs of rows that hold ink, top to bottom, each with how far its ink reaches left and right. */
  function inkRows(data: ImageData) {
    const rows: { top: number; bottom: number; left: number; right: number }[] = [];
    for (let y = 0; y < data.height; y += 1) {
      let left = -1;
      let right = -1;
      for (let x = 0; x < data.width; x += 1) {
        if ((data.data[(y * data.width + x) * 4 + 3] ?? 0) < 128) continue;
        if (left < 0) left = x;
        right = x;
      }
      const last = rows.at(-1);
      if (left < 0) continue;
      if (last && last.bottom === y - 1) {
        last.bottom = y;
        last.left = Math.min(last.left, left);
        last.right = Math.max(last.right, right);
      } else rows.push({ top: y, bottom: y, left, right });
    }
    return rows;
  }

  it("draws a one-line layer that fits with the very same call as before lines", async () => {
    for (const layer of [words({ text: "CROWN", y: 0.4, rotation: -8 }), words({ text: "SR", stroke: "#111111", scale: 2 })]) {
      const file = await renderPrintFile(TEE_FRONT, [layer]);
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d")!;
      const px = H * 0.14 * layer.scale;
      ctx.translate(layer.x * W, layer.y * H);
      ctx.rotate((layer.rotation * Math.PI) / 180);
      ctx.font = fontShorthand("Archivo Black", px);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      if (layer.type === "text" && layer.stroke) {
        ctx.strokeStyle = layer.stroke;
        ctx.lineWidth = px * 0.18;
        ctx.lineJoin = "round";
        ctx.strokeText(layer.text, 0, 0, W * 0.92);
      }
      ctx.fillStyle = WORD.type === "text" ? WORD.color : "";
      ctx.fillText(layer.type === "text" ? layer.text : "", 0, 0, W * 0.92);
      expect(file).toBe(canvas.toDataURL("image/png"));
    }
  });

  it("shrinks a flat line too wide for its spot: one smaller size, letters at their own proportions", async () => {
    const text = "STREET ROYALTY WORLD TOUR";
    const long = inkBox(await pixels(await renderPrintFile(TEE_FRONT, [words({ text, scale: 1.5 })])))!;
    const small = inkBox(await pixels(await renderPrintFile(TEE_FRONT, [words({ text, scale: 0.3 })])))!;
    expect(long.width).toBeLessThanOrEqual(W * 0.92);
    expect(long.height).toBeLessThan(H * 0.14 * 1.5 * 0.8);
    // Squeezed letters would be taller for their width than the same words that fit.
    expect(long.width / long.height).toBeCloseTo(small.width / small.height, 0);
    expect(Math.abs(long.width / long.height / (small.width / small.height) - 1)).toBeLessThan(0.04);
  });

  it("draws three lines as three rows of ink, in order, inside the box the stage measures", async () => {
    const block = words({ text: "MMMMMM\nI\nMMM", y: 0.5 });
    const data = await pixels(await renderPrintFile(TEE_FRONT, [block]));
    const rows = inkRows(data);
    expect(rows).toHaveLength(3);
    const widths = rows.map((row) => row.right - row.left);
    expect(widths[0]).toBeGreaterThan(widths[2]!);
    expect(widths[2]).toBeGreaterThan(widths[1]!);
    expect(rows[1]!.top).toBeGreaterThan(rows[0]!.bottom);
    expect(rows[2]!.top).toBeGreaterThan(rows[1]!.bottom);
  });

  it("puts a short line's ink against the block's left or right edge", async () => {
    const left = inkRows(await pixels(await renderPrintFile(TEE_FRONT, [words({ text: "NO DAYS\nOFF", align: "left" })])));
    expect(left).toHaveLength(2);
    expect(Math.abs(left[1]!.left - left[0]!.left)).toBeLessThan(H * 0.14 * 0.12);
    expect(left[1]!.right).toBeLessThan(left[0]!.right - 100);
    const right = inkRows(await pixels(await renderPrintFile(TEE_FRONT, [words({ text: "NO DAYS\nOFF", align: "right" })])));
    expect(Math.abs(right[1]!.right - right[0]!.right)).toBeLessThan(H * 0.14 * 0.12);
    expect(right[1]!.left).toBeGreaterThan(right[0]!.left + 100);
  });

  it("gives every row of a plain block one size when the real face sets wider than the estimate", async () => {
    // "%" sets far wider than the estimate allows for a narrow face, so the real widths decide.
    const rows = (text: string, scale: number) =>
      renderPrintFile(TEE_FRONT, [words({ text, font: "Anton", scale, y: 0.5 })]).then(pixels).then(inkRows);
    const [wide, short] = await rows("%%%%%%%%%%%%\nAB", 3);
    const [alone] = await rows("%%%%%%%%%%%%", 0.4);
    expect(wide!.right - wide!.left).toBeLessThanOrEqual(W * 0.92 + 2);
    // Shrunk at its own proportions, not squeezed, and the short row at the same size.
    const ratio = (row: typeof wide) => (row!.right - row!.left) / (row!.bottom - row!.top);
    expect(Math.abs(ratio(wide) / ratio(alone) - 1)).toBeLessThan(0.05);
    expect(short!.bottom - short!.top).toBeLessThan((wide!.bottom - wide!.top) * 1.4);
    const block = measured(words({ text: "%%%%%%%%%%%%\nAB", font: "Anton", scale: 3, y: 0.5 }));
    expect(block.w).toBeLessThanOrEqual(W * 0.92 + 1);
  });

  const blocks: [string, Partial<Extract<DesignLayer, { type: "text" }>>][] = [
    ["three centred lines", { text: "NO DAYS\nOFF\nEVER" }],
    ["left, loose", { text: "NO DAYS\nOFF\nEVER", align: "left", leading: 1.6 }],
    ["right, tight, with a sticker outline", { text: "NO DAYS\nOFF", align: "right", leading: 0.8, stroke: "#111111" }],
    ["spaced and outlined", { text: "WORLD\nTOUR 2026", tracking: 0.3, outline: true, align: "left" }],
    ["a long line shrunk, with a stored bend", { text: "THEY SAID I WOULD NEVER\nMAKE IT", arc: -40, scale: 1.4 }],
  ];
  for (const [name, patch] of blocks) {
    it(`paints ${name} only inside the box the stage measures`, async () => {
      const layer = words({ y: 0.5, ...patch });
      const data = await pixels(await renderPrintFile(TEE_FRONT, [layer]));
      const box = measured(layer);
      const ink = inkBox(data)!;
      const grace = 2;
      expect(ink.width).toBeLessThanOrEqual(box.w + grace);
      expect(ink.height).toBeLessThanOrEqual(box.h + grace);
      expect(Math.abs(ink.cx * W - W / 2) + ink.width / 2).toBeLessThanOrEqual(box.w / 2 + grace);
      expect(Math.abs(ink.cy * H - H / 2) + ink.height / 2).toBeLessThanOrEqual(box.h / 2 + grace);
      // The box hugs the block.
      expect(ink.width / box.w).toBeGreaterThan(0.85);
    });
  }
});
