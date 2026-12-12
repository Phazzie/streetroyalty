import { describe, expect, it } from "vitest";
import {
  decodePicture,
  pictureAddress,
  pictureHeaders,
  pictureMissing,
  plausibleId,
  PUBLIC_CACHE,
  SVG_POLICY,
} from "./picture.ts";

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString("base64")}`;

describe("pictureAddress", () => {
  it("turns a data URL, or a list's data marker, into the piece's own address", () => {
    const at = "2026-12-12T10:00:00.000Z";
    const ms = Date.parse(at);
    expect(pictureAddress("d-1", png, at)).toBe(`/api/pieces/d-1/picture?v=${ms}`);
    expect(pictureAddress("d-1", "data:", new Date(at))).toBe(`/api/pieces/d-1/picture?v=${ms}`);
  });

  it("passes an https link, an empty value and null through unchanged", () => {
    expect(pictureAddress("d-1", "https://files.cdn.printful.com/m.png", "x")).toBe(
      "https://files.cdn.printful.com/m.png",
    );
    expect(pictureAddress("d-1", "", "x")).toBe("");
    expect(pictureAddress("d-1", null, "x")).toBeNull();
  });

  it("still gives an address when the date doesn't read", () => {
    expect(pictureAddress("d 1", png, "not a date")).toBe("/api/pieces/d%201/picture?v=0");
  });
});

describe("decodePicture", () => {
  it("reads base64 pictures with their own type", () => {
    expect(decodePicture(png)).toEqual({ type: "image/png", bytes: new Uint8Array(PNG_BYTES) });
    expect(decodePicture("data:image/webp;base64,UklGRg==")?.type).toBe("image/webp");
    expect(decodePicture("data:image/jpeg;base64,/9j/4A==")?.type).toBe("image/jpeg");
    expect(decodePicture("data:image/gif;base64,R0lGODlh")?.type).toBe("image/gif");
  });

  it("reads the studio's URL-encoded SVG mockups", () => {
    const svg = decodePicture("data:image/svg+xml;utf8,%3Csvg%2F%3E");
    expect(svg?.type).toBe("image/svg+xml");
    expect(new TextDecoder().decode(svg?.bytes)).toBe("<svg/>");
    const charset = decodePicture("data:image/svg+xml;charset=utf-8,%3Csvg%3E%3C%2Fsvg%3E");
    expect(new TextDecoder().decode(charset?.bytes)).toBe("<svg></svg>");
    const based = decodePicture(`data:image/svg+xml;base64,${btoa("<svg/>")}`);
    expect(new TextDecoder().decode(based?.bytes)).toBe("<svg/>");
  });

  it("refuses other kinds, malformed values and links", () => {
    expect(decodePicture("data:text/html;base64,PGgxPg==")).toBeNull();
    expect(decodePicture("data:image/svg+xml;utf8,%E0%A4%A")).toBeNull();
    expect(decodePicture("data:image/png;base64,***")).toBeNull();
    expect(decodePicture("data:image/png;base64,")).toBeNull();
    expect(decodePicture("data:image/png,rawbytes")).toBeNull();
    expect(decodePicture("data:image/png;base64")).toBeNull();
    expect(decodePicture("https://files.cdn.printful.com/m.png")).toBeNull();
    expect(decodePicture(null)).toBeNull();
  });
});

describe("pictureHeaders", () => {
  it("lets a published picture sit an hour in the browser and the CDN, never sniffed", () => {
    const headers = pictureHeaders("image/png", "public");
    expect(headers.get("content-type")).toBe("image/png");
    expect(headers.get("cache-control")).toBe(PUBLIC_CACHE);
    expect(PUBLIC_CACHE).toBe("public, max-age=3600, s-maxage=3600");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("content-security-policy")).toBeNull();
  });

  it("keeps an owner's draft out of every cache", () => {
    const headers = pictureHeaders("image/png", "owner");
    expect(headers.get("cache-control")).toBe("private, no-store");
    expect(headers.get("vary")).toBe("cookie");
  });

  it("locks an SVG down and keeps the site's frame rule", () => {
    const headers = pictureHeaders("image/svg+xml", "public");
    expect(headers.get("content-security-policy")).toBe(SVG_POLICY);
    expect(SVG_POLICY).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
    expect(SVG_POLICY).toContain("frame-ancestors 'self' https://grok.com https://*.grok.com");
    expect(headers.get("content-disposition")).toMatch(/^attachment/);
  });

  it("answers a missing picture with a 404 nobody keeps", async () => {
    const missing = pictureMissing();
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
  });
});

describe("plausibleId", () => {
  it("takes ids that could be a design's and nothing else", () => {
    expect(plausibleId("6f1c2c1e-6a43-4c55-9a0e-7f9a1b2c3d4e")).toBe(true);
    expect(plausibleId("")).toBe(false);
    expect(plausibleId("../etc")).toBe(false);
    expect(plausibleId("x".repeat(65))).toBe(false);
    expect(plausibleId(7)).toBe(false);
  });
});
