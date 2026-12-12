import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { encodeQr, qrSvg } from "@/lib/qr";
import { markTile } from "@/lib/qr/brand-mark";
import { QrFigure } from "./qr-figure";

// The codes are blanked in the picture check (they hold the site's own address), so these
// golden copies are the proof that their colours never move.

const url = "https://shop.example.com/tag/paid-in-full-0f5c2a9e";
const label = "Code for Paid In Full on the rack";

describe("QR colours", () => {
  it("QrFigure's defaults, stitched and square", () => {
    for (const stitched of [true, false]) {
      expect(renderToStaticMarkup(createElement(QrFigure, { url, label, stitched }))).toMatchSnapshot();
    }
  });

  it("the tag page's downloads, stitched and square, with the site's mark", () => {
    for (const style of ["stitched", "square"] as const) {
      expect(
        qrSvg(encodeQr(url), {
          style,
          dark: "#17101f",
          light: "#fffaf2",
          title: "Paid In Full",
          pixels: 1024,
          mark: markTile(null),
        }),
      ).toMatchSnapshot();
    }
  });
});
