import { describe, expect, it } from "vitest";
import { HOUSE_BRANDS } from "../brand/brand.ts";
import { PLATFORM } from "../brand/platform.ts";
import { CHEY_KIT } from "../brand/kits/chey.ts";
import { COLOR } from "../tokens.ts";
import {
  initials,
  isSafeMarkHref,
  markTile,
  markTileForHandle,
  monogramSvg,
  pieceMark,
} from "./brand-mark.ts";

const LOGO = "data:image/png;base64,iVBORw0KGgo=";
const CHEY = HOUSE_BRANDS.find((brand) => brand.handle === CHEY_KIT.handle)!;
const CREAM = COLOR.tagCard;
const LIME = "#d6ff3c";
const WINE = "#4a0d1a";

function decoded(href: string): string {
  return decodeURIComponent(href.slice(href.indexOf(",") + 1));
}

function hexes(svg: string): string[] {
  return [...svg.matchAll(/#[0-9a-f]{6}\b/gi)].map((match) => match[0].toLowerCase());
}

describe("initials", () => {
  it("takes the first letter or number of the first two words", () => {
    expect(initials("Chey Society")).toBe("CS");
    expect(initials("nova")).toBe("N");
    expect(initials("  ✦ 99 problems")).toBe("9P");
    expect(initials("!!!")).toBe("");
    expect(initials("moth & rust")).toBe("MR");
    expect(initials("ßeta wave")).toBe("SW");
    expect(initials("élan vital studio")).toBe("ÉV");
    expect(initials("")).toBe("");
  });
});

describe("monogramSvg", () => {
  it("is a 64 by 64 woven label with the initials on the accent", () => {
    const svg = monogramSvg({ name: "Moth Rust", accent: WINE });
    expect(svg).toMatch(/^<svg [^>]*width="64" height="64"/);
    expect(svg).toContain('viewBox="0 0 64 64"');
    expect(svg).toContain(">MR</text>");
    expect(svg).toContain(`fill="${WINE}"`);
    expect(svg).toContain('stroke-linecap="round"');
    expect(svg).not.toContain("rx=");
  });

  it("writes paper on a dark accent and night on a pale one", () => {
    expect(monogramSvg({ name: "Wine", accent: WINE })).toContain(
      `fill="${COLOR.paper}" font-family`,
    );
    for (const pale of [CREAM, LIME]) {
      expect(monogramSvg({ name: "Pale", accent: pale })).toContain(
        `fill="${COLOR.night}" font-family`,
      );
    }
  });

  it("uses only the accent and the site's own colours, and falls back to decoration red", () => {
    for (const accent of [WINE, CREAM, LIME]) {
      const allowed = new Set([accent, COLOR.night, COLOR.paper].map((hex) => hex.toLowerCase()));
      expect(
        hexes(monogramSvg({ name: "Any Name", accent })).every((hex) => allowed.has(hex)),
      ).toBe(true);
    }
    const bad = monogramSvg({ name: "Bad", accent: 'red" onload="x' });
    expect(bad).toContain(`fill="${COLOR.accentDeco}"`);
    expect(bad).not.toContain("onload");
  });

  it("escapes what it writes", () => {
    const svg = monogramSvg({ name: "<b> &", accent: WINE });
    expect(svg).toContain(">B</text>");
    expect(svg).not.toMatch(/<b>/);
    const amp = monogramSvg({ name: "& and", accent: WINE });
    expect(amp).toContain(">A</text>");
  });

  it("sets one letter larger than two", () => {
    expect(monogramSvg({ name: "Nova", accent: WINE })).toContain('font-size="36"');
    expect(monogramSvg({ name: "No Va", accent: WINE })).toContain('font-size="30"');
  });
});

describe("pieceMark", () => {
  it("gives every kind of piece one answer", () => {
    expect(pieceMark(null)).toBe(PLATFORM.mark);
    expect(pieceMark({ name: CHEY.name, mark: CHEY.mark, accent: CHEY.accent })).toBe(
      "/chey/chy-eye.svg",
    );
    expect(pieceMark({ name: "Moth", mark: LOGO, accent: WINE })).toBe(LOGO);
    expect(pieceMark({ name: "!!!", mark: null, accent: WINE })).toBe(PLATFORM.mark);
  });

  it("stitches a monogram for a store with a name and no logo", () => {
    const mark = pieceMark({ name: "Moth Rust", mark: null, accent: WINE });
    expect(mark.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decoded(mark)).toContain(">MR</text>");
    expect(isSafeMarkHref(mark)).toBe(true);
  });
});

describe("markTile", () => {
  it("puts a house mark on its own ground and leaves the rest to the code", () => {
    expect(markTile({ name: CHEY.name, mark: CHEY.mark, accent: CHEY.accent })).toEqual({
      href: CHEY.mark,
      ground: CHEY.markGround,
      inset: 0.1,
    });
    expect(markTile({ name: "Moth", mark: LOGO, accent: WINE })).toEqual({
      href: LOGO,
      ground: null,
      inset: 0.1,
    });
    // A monogram is a whole tile already.
    const monogram = markTile({ name: "Moth", mark: null, accent: WINE });
    expect(monogram).toMatchObject({ ground: null, inset: 0 });
    expect(decoded(monogram.href)).toContain(">M</text>");
  });

  it("never gives the label's pieces Chey's ground, though the site wears her eye", () => {
    expect(PLATFORM.mark).toBe(CHEY.mark);
    expect(markTile(null)).toEqual({ href: PLATFORM.mark, ground: null, inset: 0.1 });
    expect(markTile(null).ground).not.toBe(CHEY.markGround);
    // A name with no letters falls back to the site's mark, and so to its tile.
    expect(markTile({ name: "!!!", mark: null, accent: WINE })).toEqual(markTile(null));
    // Her mark under another name is not her brand.
    expect(markTile({ name: "Not Chey", mark: CHEY.mark, accent: WINE }).ground).toBeNull();
  });
});

describe("markTileForHandle", () => {
  it("knows a house mark without asking, and asks the route for everyone else", () => {
    const chey = HOUSE_BRANDS.find((house) => house.handle === CHEY_KIT.handle)!;
    expect(markTileForHandle(`@${CHEY_KIT.handle.toUpperCase()}`)).toEqual({
      href: chey.mark,
      ground: chey.markGround,
      inset: 0.1,
    });
    // The route may answer with a monogram, which must cover its tile; a logo or the
    // site's mark on the code's paper needs no frame.
    expect(markTileForHandle("Ada")).toEqual({ href: "/api/marks/ada", ground: null, inset: 0 });
  });

  it("falls back to the site's mark with no handle, or one that is not a handle", () => {
    for (const handle of [undefined, "", "not a handle", "../x"]) {
      expect(markTileForHandle(handle)).toEqual(markTile(null));
    }
  });
});

describe("isSafeMarkHref", () => {
  it("takes picture data URLs and paths on this site", () => {
    for (const href of [
      LOGO,
      "data:image/jpeg;base64,/9j/4AAQ",
      "data:image/webp;base64,UklGRg==",
      "data:image/svg+xml;base64,PHN2Zy8+",
      "data:image/svg+xml,%3Csvg%2F%3E",
      "/chey/chy-eye.svg",
      "/api/marks/ada",
    ]) {
      expect(isSafeMarkHref(href), href).toBe(true);
    }
  });

  it("refuses scripts, other sites and anything that could break out of an attribute", () => {
    for (const href of [
      "javascript:alert(1)",
      "//evil.example/x.png",
      "/\\evil.example/x.png",
      "http://evil.example/x.png",
      "https://evil.example/x.png",
      "data:text/html;base64,PHNjcmlwdD4=",
      'data:image/png;base64,AA" onload="x',
      "data:image/png;base64,AA AA",
      "data:image/svg+xml,<svg onload=x>",
      "data:image/svg+xml,%3Csvg%20a='1'%3E",
      'data:image/svg+xml,%3Csvg"%3E',
      "data:image/gif;base64,R0lGOD==",
      '/x.svg" onload="x',
      "/x.svg'",
      "/x\n.svg",
      "/",
      "",
      " /x.svg",
      "chey/chy-eye.svg",
    ]) {
      expect(isSafeMarkHref(href), href).toBe(false);
    }
  });
});
