import { describe, expect, it } from "vitest";
import {
  alignmentCentres,
  alignmentPatterns,
  byteCapacity,
  encodeQr,
  KIND,
  MAX_VERSION,
  type QrMatrix,
} from "./encode.ts";
import jsQR from "jsqr";
import { isCovered, markZone, MAX_MARK_SHARE } from "./mark.ts";
import { markRect, qrSvg, QUIET_ZONE, svgDataUrl } from "./svg.ts";
import { fitMark, tagSvg, tagUrl } from "./index.ts";

const URL_SHORT = tagUrl("https://streetroyalty.example", "do-better-hoodie");

function at(matrix: QrMatrix, x: number, y: number): number {
  return matrix.modules[y * matrix.size + x]!;
}

/** The dark modules the square style draws, read back out of the path. */
function drawn(svg: string): Set<string> {
  const cells = new Set<string>();
  const path = /<path fill="[^"]+" shape-rendering="crispEdges" d="([^"]+)"/.exec(svg)?.[1] ?? "";
  for (const match of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, length] = [Number(match[1]), Number(match[2]), Number(match[3])];
    for (let step = 0; step < length; step += 1) cells.add(`${x + step},${y}`);
  }
  return cells;
}

describe("tagUrl", () => {
  it("points at the piece on the rack and says it came from a tag", () => {
    expect(tagUrl("https://sr.example", "crown-heavy-tee")).toBe(
      "https://sr.example/rack/crown-heavy-tee?via=tag",
    );
  });

  it("copes with a trailing slash and an odd slug", () => {
    expect(tagUrl("https://sr.example/", "a b/c")).toBe(
      "https://sr.example/rack/a%20b%2Fc?via=tag",
    );
  });
});

describe("encodeQr", () => {
  it("holds what level H is known to hold", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 20, 40].map(byteCapacity)).toEqual([
      7, 14, 24, 34, 44, 58, 64, 84, 98, 119, 382, 1273,
    ]);
  });

  it("picks the smallest version that fits", () => {
    expect(encodeQr("hi")).toMatchObject({ version: 1, size: 21 });
    expect(encodeQr("1234567")).toMatchObject({ version: 1, size: 21 });
    expect(encodeQr("12345678")).toMatchObject({ version: 2, size: 25 });
    expect(encodeQr("x".repeat(58))).toMatchObject({ version: 6, size: 41 });
    expect(encodeQr("x".repeat(59))).toMatchObject({ version: 7, size: 45 });
    expect(encodeQr("x".repeat(84))).toMatchObject({ version: 8, size: 49 });
  });

  it("counts bytes, not letters", () => {
    expect(encodeQr("ééé").version).toBe(1);
    expect(encodeQr("éééé").version).toBe(2);
  });

  it("gives the same matrix for the same link, every time", () => {
    const first = encodeQr(URL_SHORT);
    const second = encodeQr(URL_SHORT);
    expect(second.mask).toBe(first.mask);
    expect(Array.from(second.modules)).toEqual(Array.from(first.modules));
    expect(Array.from(encodeQr(`${URL_SHORT}x`).modules)).not.toEqual(Array.from(first.modules));
  });

  it("draws all three finder patterns with their light moat", () => {
    const eye = ["1111111", "1000001", "1011101", "1011101", "1011101", "1000001", "1111111"];
    for (const text of ["hi", URL_SHORT, "x".repeat(300)]) {
      const matrix = encodeQr(text);
      const last = matrix.size - 7;
      for (const [left, top] of [
        [0, 0],
        [last, 0],
        [0, last],
      ] as const) {
        for (let y = 0; y < 7; y += 1) {
          let row = "";
          for (let x = 0; x < 7; x += 1) row += at(matrix, left + x, top + y);
          expect(row).toBe(eye[y]);
        }
      }
      for (let index = 0; index < 8; index += 1) {
        expect(at(matrix, 7, index)).toBe(0);
        expect(at(matrix, index, 7)).toBe(0);
        expect(at(matrix, matrix.size - 8, index)).toBe(0);
        expect(at(matrix, index, matrix.size - 8)).toBe(0);
      }
    }
  });

  it("draws the timing lines and the one module that is always dark", () => {
    const matrix = encodeQr(URL_SHORT);
    for (let index = 8; index < matrix.size - 8; index += 1) {
      expect(at(matrix, index, 6)).toBe(index % 2 === 0 ? 1 : 0);
      expect(at(matrix, 6, index)).toBe(index % 2 === 0 ? 1 : 0);
    }
    expect(at(matrix, 8, matrix.size - 8)).toBe(1);
  });

  it("puts alignment eyes where the standard says", () => {
    expect(alignmentCentres(1)).toEqual([]);
    expect(alignmentCentres(2)).toEqual([6, 18]);
    expect(alignmentCentres(7)).toEqual([6, 22, 38]);
    expect(alignmentCentres(14)).toEqual([6, 26, 46, 66]);
    expect(alignmentCentres(32)).toEqual([6, 34, 60, 86, 112, 138]);
    expect(alignmentCentres(40)).toEqual([6, 30, 58, 86, 114, 142, 170]);
    expect(alignmentPatterns(7)).toHaveLength(6);
  });

  it("takes a long link, and refuses one that cannot fit", () => {
    const long = tagUrl("https://streetroyalty.example", "long-slug-".repeat(60));
    const matrix = encodeQr(long);
    expect(matrix.size).toBe(matrix.version * 4 + 17);
    expect(matrix.version).toBeGreaterThan(20);
    expect(encodeQr("x".repeat(1273))).toMatchObject({ version: 40, size: 177 });
    expect(() => encodeQr("x".repeat(1274))).toThrow("too long");
  });
});

describe("the centre mark", () => {
  it("never hides a finder, timing, alignment or format module, in any version", () => {
    for (let version = 1; version <= MAX_VERSION; version += 1) {
      const matrix = encodeQr("mark", { minVersion: version });
      expect(matrix.version).toBe(version);
      const mark = markZone(matrix);
      // Every version carries a mark, and from version 2 up it is big enough to read as one.
      expect(mark).not.toBeNull();
      if (!mark) continue;
      if (version >= 2) expect(mark.mark.width).toBeGreaterThanOrEqual(4);
      // A square tile, so any mark fits it whole.
      expect(mark.mark.width).toBeCloseTo(mark.mark.height, 6);
      const { zone } = mark;
      let hidden = 0;
      for (let y = 0; y < matrix.size; y += 1) {
        for (let x = 0; x < matrix.size; x += 1) {
          const kind = matrix.kinds[y * matrix.size + x];
          const inside =
            x >= zone.x && y >= zone.y && x < zone.x + zone.width && y < zone.y + zone.height;
          if (isCovered(matrix, mark, x, y)) {
            hidden += 1;
            expect(kind).toBe(KIND.data);
            expect(inside).toBe(true);
          } else if (inside) {
            // Whatever is left showing inside the zone is the centre eye.
            expect(kind).toBe(KIND.alignment);
          }
        }
      }
      expect(hidden).toBe(mark.covered);
      expect(mark.share).toBeLessThanOrEqual(MAX_MARK_SHARE);
      // The tile is drawn inside the cleared block.
      expect(mark.mark.x).toBeGreaterThanOrEqual(zone.x);
      expect(mark.mark.y).toBeGreaterThanOrEqual(zone.y);
      expect(mark.mark.x + mark.mark.width).toBeLessThanOrEqual(zone.x + zone.width);
      expect(mark.mark.y + mark.mark.height).toBeLessThanOrEqual(zone.y + zone.height);
    }
  });

  it("sits in the middle, on the centre eye when there is one", () => {
    const plain = markZone(encodeQr("x".repeat(40)));
    expect(plain?.eye).toBeNull();
    expect(plain && plain.zone.x + plain.zone.width / 2).toBe(37 / 2);
    expect(plain && plain.zone.y + plain.zone.height / 2).toBe(37 / 2);

    const eyed = markZone(encodeQr("x".repeat(70)));
    expect(eyed?.eye).toEqual({ x: 24, y: 24 });
    expect(eyed && eyed.zone.x + eyed.zone.width / 2).toBe(49 / 2);
    // The mark stops short of the eye.
    expect(eyed && eyed.mark.y + eyed.mark.height).toBeLessThanOrEqual(22);
  });

  it("covers a real tag link by well under fifteen percent", () => {
    const mark = markZone(
      encodeQr(tagUrl("https://streetroyalty.example", "do-better-hoodie-1a2b")),
    );
    expect(mark).not.toBeNull();
    expect(mark!.share).toBeGreaterThan(0.04);
    expect(mark!.share).toBeLessThan(0.12);
  });
});

describe("fitMark", () => {
  const box = { x: 10, y: 20, width: 100, height: 100 };

  it("fits a picture whole and centred, as far in as asked", () => {
    expect(fitMark(box, 0, { width: 50, height: 50 })).toEqual(box);
    expect(fitMark(box, 0.1, { width: 300, height: 150 })).toEqual({ x: 20, y: 50, width: 80, height: 40 });
    expect(fitMark(box, 0.1, { width: 1, height: 2 })).toEqual({ x: 40, y: 30, width: 40, height: 80 });
  });

  it("gives up on a picture with no size", () => {
    expect(fitMark(box, 0, { width: 0, height: 10 })).toBeNull();
    expect(fitMark(box, 0, { width: Number.NaN, height: 10 })).toBeNull();
  });
});

describe("qrSvg", () => {
  it("keeps a four module quiet zone on every side", () => {
    const matrix = encodeQr(URL_SHORT);
    const svg = qrSvg(matrix);
    const side = matrix.size + QUIET_ZONE * 2;
    expect(QUIET_ZONE).toBe(4);
    expect(svg).toContain(`viewBox="0 0 ${side} ${side}"`);
    expect(svg).toContain(`<rect width="${side}" height="${side}" fill="#ffffff"/>`);
    for (const cell of drawn(svg)) {
      const [x, y] = cell.split(",").map(Number) as [number, number];
      expect(x).toBeGreaterThanOrEqual(QUIET_ZONE);
      expect(y).toBeGreaterThanOrEqual(QUIET_ZONE);
      expect(x).toBeLessThan(matrix.size + QUIET_ZONE);
      expect(y).toBeLessThan(matrix.size + QUIET_ZONE);
    }
  });

  it("draws every dark module except the ones under the mark", () => {
    const matrix = encodeQr(URL_SHORT);
    const mark = markZone(matrix);
    const cells = drawn(qrSvg(matrix, { mark: {} }));
    const bare = drawn(qrSvg(matrix));
    let expected = 0;
    let all = 0;
    for (let y = 0; y < matrix.size; y += 1) {
      for (let x = 0; x < matrix.size; x += 1) {
        if (at(matrix, x, y) !== 1) continue;
        all += 1;
        const key = `${x + QUIET_ZONE},${y + QUIET_ZONE}`;
        expect(bare.has(key)).toBe(true);
        if (isCovered(matrix, mark, x, y)) {
          expect(cells.has(key)).toBe(false);
        } else {
          expected += 1;
          expect(cells.has(key)).toBe(true);
        }
      }
    }
    expect(cells.size).toBe(expected);
    expect(bare.size).toBe(all);
  });

  it("leaves the mark out unless asked, and then puts one tile and one picture in", () => {
    const matrix = encodeQr(URL_SHORT);
    expect(qrSvg(matrix)).not.toContain("data-mark");
    expect(qrSvg(matrix, { mark: false })).not.toContain("data-mark");
    const marked = qrSvg(matrix, {
      mark: { href: "/chey/chy-eye.svg", ground: "#4a0d1a", inset: 0.1 },
    });
    expect(marked.match(/data-mark="brand"/g)).toHaveLength(1);
    expect(marked.match(/<image /g)).toHaveLength(1);
    expect(marked).toContain('href="/chey/chy-eye.svg"');
    expect(marked).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(marked).toMatch(/data-mark="brand"[^>]*fill="#4a0d1a"/);
    // The picture sits as far in as the mark asks: a tenth here, none for a whole tile.
    const tile = Number(/data-mark="brand" x="([\d.]+)"[^>]*width="([\d.]+)"/.exec(marked)![2]);
    const image = Number(/<image [^>]*width="([\d.]+)"/.exec(marked)![1]);
    expect(image).toBeCloseTo(tile * 0.8, 2);
    const whole = qrSvg(matrix, { mark: { href: "/chey/chy-eye.svg", inset: 0 } });
    expect(/<image [^>]*width="([\d.]+)"/.exec(whole)![1]).toBe(String(tile));
    // No ground given: the tile is the light colour of the code.
    expect(qrSvg(matrix, { light: "#fffaf2", mark: {} })).toMatch(/data-mark="brand"[^>]*fill="#fffaf2"/);
  });

  it("draws the tile alone for an href it does not trust, and never lets a quote out", () => {
    const matrix = encodeQr(URL_SHORT);
    for (const href of [
      "javascript:alert(1)",
      "//evil.example/x.png",
      "https://evil.example/x.png",
      "data:text/html,<b>",
      'data:image/png;base64,AA" onload="x',
      '/x" onload="y',
    ]) {
      const svg = qrSvg(matrix, { mark: { href } });
      expect(svg.match(/data-mark="brand"/g)).toHaveLength(1);
      expect(svg).not.toContain("<image");
      expect(svg).not.toContain("onload");
    }
  });

  it("puts the tile in the same place in pixels as in the svg", () => {
    const matrix = encodeQr(URL_SHORT);
    const zone = markZone(matrix)!;
    const side = matrix.size + QUIET_ZONE * 2;
    const rect = markRect(matrix, side * 10)!;
    expect(rect.x).toBeCloseTo((zone.mark.x + QUIET_ZONE) * 10, 6);
    expect(rect.y).toBeCloseTo((zone.mark.y + QUIET_ZONE) * 10, 6);
    expect(rect.width).toBeCloseTo(zone.mark.width * 10, 6);
    expect(markRect(encodeQr("hi"), 210)).not.toBeNull();
  });

  it("is the same string for the same link, and scales without a fixed size", () => {
    expect(tagSvg(URL_SHORT)).toBe(tagSvg(URL_SHORT));
    expect(tagSvg(URL_SHORT)).not.toContain('width="256"');
    expect(tagSvg(URL_SHORT, { pixels: 256 })).toContain('width="256" height="256"');
  });

  it("stitches the data and keeps the eyes whole", () => {
    const matrix = encodeQr("x".repeat(70));
    const svg = qrSvg(matrix, { style: "stitched", dark: "#17101f", light: "#fffaf2" });
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).toContain('fill-rule="evenodd"');
    // Three finder pupils and one pupil for each of the six alignment eyes.
    expect(svg.match(/width="3" height="3"/g)).toHaveLength(3);
    expect(svg.match(/width="1" height="1"/g)).toHaveLength(6);
    expect(svg).not.toContain("crispEdges");
  });

  it("escapes the title and survives being a data URL", () => {
    const svg = tagSvg(URL_SHORT, { title: 'Scan "the" <fit> & go' });
    expect(svg).toContain('aria-label="Scan &quot;the&quot; &lt;fit&gt; &amp; go"');
    expect(svgDataUrl(svg).startsWith("data:image/svg+xml;charset=utf-8,%3Csvg")).toBe(true);
  });
});

/**
 * The code as RGBA pixels, the worst a mark can do: inside the tile every data module is
 * flipped (a picture that happens to be the exact opposite of the code), or the tile is
 * one solid colour.
 */
function pixels(matrix: QrMatrix, tile: "inverted" | string, scale = 6) {
  const side = (matrix.size + QUIET_ZONE * 2) * scale;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  const zone = markZone(matrix)!;
  const rect = markRect(matrix, side)!;
  const solid = tile === "inverted" ? null : [1, 3, 5].map((at) => parseInt(tile.slice(at, at + 2), 16));
  for (let py = 0; py < side; py += 1) {
    for (let px = 0; px < side; px += 1) {
      const x = Math.floor(px / scale) - QUIET_ZONE;
      const y = Math.floor(py / scale) - QUIET_ZONE;
      const inside = x >= 0 && y >= 0 && x < matrix.size && y < matrix.size;
      let dark = inside && at(matrix, x, y) === 1;
      let rgb = dark ? [0, 0, 0] : [255, 255, 255];
      if (inside && isCovered(matrix, zone, x, y)) {
        dark = solid ? false : !dark;
        rgb = dark ? [0, 0, 0] : [255, 255, 255];
        const inTile =
          px >= rect.x && py >= rect.y && px < rect.x + rect.width && py < rect.y + rect.height;
        if (solid && inTile) rgb = solid;
      }
      data.set([...rgb, 255], (py * side + px) * 4);
    }
  }
  return { data, side };
}

describe("a tag with a mark still scans", () => {
  // A real tag link is long enough to need version 7 or more, which has a centre eye.
  const real = tagUrl("https://streetroyalty.vercel.app", "do-better-hoodie-1a2b3c4d");
  const short = tagUrl("https://sr.example", "paid-hat");

  it.each([
    ["a real tag link, every covered module flipped", real, "inverted"],
    ["a real tag link, on Chey's wine ground", real, "#4a0d1a"],
    ["a short link with no centre eye, every covered module flipped", short, "inverted"],
    ["a short link with no centre eye, on Chey's wine ground", short, "#4a0d1a"],
  ])("%s", (_name, link, tile) => {
    const matrix = encodeQr(link);
    expect(markZone(matrix)!.eye === null).toBe(link === short);
    const { data, side } = pixels(matrix, tile);
    expect(jsQR(data, side, side)?.data).toBe(link);
  });
});
