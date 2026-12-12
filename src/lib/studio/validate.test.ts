import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  printFileAuthorized,
  printFileToken,
  printSigningSecret,
  signedPrintFileUrl,
} from "../pod/print-access.ts";
import { applyMarkup } from "../pod/money.ts";
import {
  canBuyDesign,
  imageDimensions,
  isArtworkSrc,
  isPublicHttpUrl,
  parseLayers,
  parseMockupUrl,
  parseRecipient,
  PRINTFUL_PHOTO_HOSTS,
  printQualityWarning,
} from "./validate.ts";
import { INKS } from "./inks.ts";
import { SHAPE_KINDS } from "./shapes.ts";

const ONE_PX_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("ownership and artwork", () => {
  it("lets only the owner buy a private design", () => {
    assert.equal(canBuyDesign({ ownerId: "a", status: "draft" }, "b"), false);
    assert.equal(canBuyDesign({ ownerId: "a", status: "published" }, "b"), true);
    assert.equal(canBuyDesign({ ownerId: "a", status: "draft" }, "a"), true);
    assert.equal(canBuyDesign({ ownerId: "a", status: "draft" }, ""), false);
  });

  it("rejects svg artwork and accepts a png", () => {
    assert.equal(isArtworkSrc("data:image/svg+xml;base64,PHN2Zy8+"), false);
    assert.equal(isArtworkSrc(`data:image/png;base64,${ONE_PX_PNG}`), true);
    assert.throws(() =>
      parseLayers([
        {
          id: "a",
          type: "image",
          src: "data:image/svg+xml;base64,PHN2Zy8+",
          x: 0.5,
          y: 0.5,
          scale: 1,
          rotation: 0,
        },
      ]),
    );
  });

  it("warns when a print file is below the area's DPI", () => {
    const size = imageDimensions("image/png", ONE_PX_PNG);
    assert.deepEqual(size, { width: 1, height: 1 });
    const warning = printQualityWarning(size ?? { width: 1, height: 1 }, {
      widthIn: 12,
      heightIn: 16,
      dpi: 150,
    });
    assert.match(warning ?? "", /1800×2400/);
    assert.equal(
      printQualityWarning({ width: 2000, height: 2600 }, { widthIn: 12, heightIn: 16, dpi: 150 }),
      null,
    );
  });
});

describe("print file capability", () => {
  it("rejects a missing or forged token and keeps the sandbox secret off live mode", () => {
    const token = printFileToken("file-1", "secret");
    assert.equal(printFileAuthorized("file-1", token, "secret"), true);
    assert.equal(printFileAuthorized("file-1", token, "other"), false);
    assert.equal(printFileAuthorized("file-1", null, "secret"), false);
    assert.equal(printFileAuthorized("file-2", token, "secret"), false);
    assert.match(signedPrintFileUrl("https://shop.example", "file-1", "secret"), /token=/);
    assert.equal(printSigningSecret({}, "sandbox"), "sandbox-print-file");
    assert.throws(() => printSigningSecret({}, "live"), /PRINT_FILE_SIGNING_SECRET/);
  });

  it("rounds retail to integer cents", () => {
    assert.equal(applyMarkup(1395, 2.2), 3100);
    assert.equal(applyMarkup(1560, 2.2), 3500);
    assert.equal(applyMarkup(1000, 2), 2000);
    assert.equal(Number.isInteger(applyMarkup(1, 2.2)), true);
  });
});

const ada = {
  name: "Ada Lovelace",
  address1: "1 Main",
  city: "Austin",
  stateCode: "TX",
  countryCode: "US",
  zip: "78701",
  email: "ada@shop.test",
};

describe("parseRecipient", () => {
  it("keeps a real address and refuses a country name or a spelled-out state", () => {
    assert.equal(parseRecipient(ada).countryCode, "US");
    assert.throws(
      () => parseRecipient({ ...ada, countryCode: "United States" }),
      /two-letter country/,
    );
    assert.throws(() => parseRecipient({ ...ada, countryCode: "USA" }), /two-letter country/);
    assert.throws(() => parseRecipient({ ...ada, stateCode: "Texas" }), /two-letter state/);
    assert.throws(() => parseRecipient({ ...ada, email: "ada" }), /email/);
    assert.throws(() => parseRecipient({ ...ada, email: "" }), /email/);
  });

  it("refuses a US state or ZIP that can't be shipped to, in words a buyer can act on", () => {
    assert.throws(() => parseRecipient({ ...ada, stateCode: "ZZ" }), {
      message: "That's not a US state code. Use two letters, like NY.",
    });
    assert.throws(() => parseRecipient({ ...ada, zip: "1120" }), {
      message: "A US ZIP is 5 digits, like 11201.",
    });
    assert.equal(parseRecipient({ ...ada, zip: "78701-1234" }).zip, "78701-1234");
  });

  it("takes a Canadian address with its postal code upper-cased, and refuses a made-up province", () => {
    const toronto = { ...ada, city: "Ottawa", countryCode: "CA", stateCode: "ON", zip: "k1a 0b1" };
    assert.equal(parseRecipient(toronto).zip, "K1A 0B1");
    assert.throws(() => parseRecipient({ ...toronto, stateCode: "ZZ" }), {
      message: "That's not a Canadian province code. Use two letters, like ON.",
    });
    assert.throws(() => parseRecipient({ ...toronto, zip: "12345" }), {
      message: "A Canadian postal code looks like K1A 0B1.",
    });
  });

  it("keeps today's checks everywhere else", () => {
    const london = { ...ada, city: "London", countryCode: "GB", stateCode: "", zip: "SW1A 1AA" };
    assert.equal(parseRecipient(london).stateCode, undefined);
  });
});

describe("a URL the printer can reach", () => {
  it.each([
    "https://streetroyalty.com/api/print-files/abc?token=x",
    "https://shop.example.co.uk/file.png",
    "http://203.0.113.9/file.png",
    "https://[2606:4700:4700::1111]/file.png",
  ])("accepts %s", (url) => {
    assert.equal(isPublicHttpUrl(url), true);
  });

  it.each([
    ["loopback by name", "http://localhost:8080/api/print-files/abc"],
    ["loopback by name, any case", "http://LOCALHOST/x"],
    ["a name under localhost", "http://app.localhost/x"],
    ["loopback", "http://127.0.0.1/x"],
    ["the rest of the loopback block", "http://127.0.0.2/x"],
    ["IPv6 loopback", "http://[::1]/x"],
    ["the unspecified address", "http://0.0.0.0/x"],
    ["a 10.x private address", "http://10.0.0.5/x"],
    ["a 172.16 private address", "http://172.16.4.1/x"],
    ["the top of the 172 private block", "http://172.31.255.255/x"],
    ["a 192.168 private address", "https://192.168.1.20/x"],
    ["a link-local address", "http://169.254.169.254/latest/meta-data"],
    ["carrier-grade NAT space", "http://100.64.0.1/x"],
    ["an IPv6 private address", "http://[fd12:3456::1]/x"],
    ["an IPv6 link-local address", "http://[fe80::1]/x"],
    ["a private address written as IPv6", "http://[::ffff:10.0.0.5]/x"],
    ["loopback written as one number", "http://2130706433/x"],
    ["loopback written in hex", "http://0x7f.1/x"],
    ["an mDNS name", "http://printer.local/x"],
    ["an internal name", "http://build.internal/x"],
    ["a bare machine name", "http://devbox/x"],
    ["a file path", "file:///etc/passwd"],
    ["a data URL", "data:image/png;base64,AAAA"],
    ["not a URL", "print.png"],
    ["nothing", ""],
  ])("refuses %s", (_what, url) => {
    assert.equal(isPublicHttpUrl(url), false);
  });

  it("does not mistake public addresses next to the private blocks for private ones", () => {
    assert.equal(isPublicHttpUrl("http://172.32.0.1/x"), true);
    assert.equal(isPublicHttpUrl("http://11.0.0.1/x"), true);
    assert.equal(isPublicHttpUrl("http://192.169.0.1/x"), true);
    assert.equal(isPublicHttpUrl("https://10.example.com/x"), true);
  });
});

describe("shape layers", () => {
  const shape = (extra: Record<string, unknown> = {}) => ({
    id: "s",
    type: "shape",
    shape: "star",
    color: "#ff2d95",
    x: 0.5,
    y: 0.5,
    scale: 1,
    rotation: 0,
    ...extra,
  });
  const once = (layer: Record<string, unknown>) => parseLayers([layer])[0] as Record<string, unknown>;

  it("round-trip every kind, and a shape at its defaults carries no extra keys", () => {
    for (const kind of SHAPE_KINDS) {
      const first = parseLayers([shape({ shape: kind })]);
      assert.deepEqual(parseLayers(JSON.parse(JSON.stringify(first))), first);
      assert.deepEqual(Object.keys(first[0] ?? {}).sort(), ["color", "id", "rotation", "scale", "shape", "type", "x", "y"]);
    }
    const dressed = parseLayers([
      shape({ shape: "rect", stretch: 2, stroke: "#FFFFFF", opacity: 0.5, flipX: true, flipY: true, locked: true, hidden: true }),
    ]);
    assert.deepEqual(parseLayers(JSON.parse(JSON.stringify(dressed))), dressed);
    assert.deepEqual(dressed[0], {
      id: "s",
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      type: "shape",
      shape: "rect",
      color: "#ff2d95",
      stretch: 2,
      stroke: "#ffffff",
      opacity: 0.5,
      flipX: true,
      flipY: true,
      locked: true,
      hidden: true,
    });
  });

  it("refuse a kind the studio does not draw", () => {
    assert.throws(() => parseLayers([shape({ shape: "hexagon" })]), /That shape is not one the studio draws\./);
    assert.throws(() => parseLayers([shape({ shape: undefined })]), /That shape is not one the studio draws\./);
  });

  it("keep any hex as it was saved, in lower case, and make anything else Hot pink", () => {
    assert.equal(once(shape({ color: "#123456" })).color, "#123456");
    assert.equal(once(shape({ color: "red" })).color, "#ff2d95");
    assert.equal(once(shape({ color: undefined })).color, "#ff2d95");
    for (const item of INKS) {
      for (const written of [item.hex.toUpperCase(), item.hex.toLowerCase()]) {
        const first = once(shape({ color: written }));
        assert.equal(first.color, item.hex.toLowerCase());
        // Reading a saved piece never repaints it.
        assert.deepEqual(once(first), first);
      }
    }
  });

  it("drop a border with an outline, an outline on a line, and a border that is not a hex", () => {
    const outlined = once(shape({ outline: true, stroke: "#ffffff" }));
    assert.equal(outlined.outline, true);
    assert.equal("stroke" in outlined, false);
    assert.equal("outline" in once(shape({ shape: "line", outline: true })), false);
    assert.equal(once(shape({ shape: "line", outline: true, stroke: "#111111" })).stroke, "#111111");
    assert.equal("stroke" in once(shape({ stroke: "white" })), false);
    assert.equal("outline" in once(shape({ outline: "yes" })), false);
  });

  it("clamp stretch per kind, keep it only off its default, and never on a star or badge", () => {
    assert.equal(once(shape({ shape: "line", stretch: 999 })).stretch, 120);
    assert.equal(once(shape({ shape: "line", stretch: 1 })).stretch, 4);
    assert.equal("stretch" in once(shape({ shape: "line", stretch: 12 })), false);
    assert.equal(once(shape({ shape: "rect", stretch: 10 })).stretch, 4);
    assert.equal("stretch" in once(shape({ shape: "rect", stretch: 1.6 })), false);
    assert.equal(once(shape({ shape: "circle", stretch: 0.1 })).stretch, 0.25);
    assert.equal("stretch" in once(shape({ shape: "circle", stretch: "wide" })), false);
    assert.equal("stretch" in once(shape({ shape: "star", stretch: 3 })), false);
    assert.equal("stretch" in once(shape({ shape: "badge", stretch: 3 })), false);
  });

  it("share place and look rules with every other layer", () => {
    const layer = once(shape({ x: 4, y: -2, scale: 99, rotation: 500, opacity: 0, src: "https://cdn.test/a.png", text: "HI" }));
    assert.deepEqual(
      { x: layer.x, y: layer.y, scale: layer.scale, rotation: layer.rotation, opacity: layer.opacity },
      { x: 1, y: 0, scale: 3, rotation: 180, opacity: 0.25 },
    );
    assert.equal("src" in layer, false);
    assert.equal("text" in layer, false);
  });

  it("count toward the eight-layer limit", () => {
    const words = { id: "w", type: "text", text: "SR", font: "Anton", color: "#ffffff", x: 0.5, y: 0.5, scale: 1, rotation: 0 };
    const nine = [...Array.from({ length: 5 }, () => shape()), ...Array.from({ length: 4 }, () => words)];
    assert.throws(() => parseLayers(nine), /Eight layers is the limit\./);
    assert.equal(parseLayers(nine.slice(1)).length, 8);
  });
});

describe("text layers over several lines", () => {
  const text = (extra: Record<string, unknown> = {}) => ({
    id: "w",
    type: "text",
    text: "CROWN",
    font: "Anton",
    color: "#ffffff",
    x: 0.5,
    y: 0.4,
    scale: 1.2,
    rotation: -6,
    ...extra,
  });
  const once = (layer: Record<string, unknown>) => parseLayers([layer])[0] as Record<string, unknown>;

  it("parse a one-line layer written before lines exactly as before", () => {
    // Frozen: what parseLayers made of these on main before several lines existed.
    assert.deepEqual(once(text({ text: "  CROWN  ", arc: -20, tracking: 0.1, stroke: "#111111" })), {
      id: "w",
      x: 0.5,
      y: 0.4,
      scale: 1.2,
      rotation: -6,
      type: "text",
      text: "CROWN",
      font: "Anton",
      color: "#ffffff",
      arc: -20,
      tracking: 0.1,
      stroke: "#111111",
    });
    assert.deepEqual(once(text()), { id: "w", x: 0.5, y: 0.4, scale: 1.2, rotation: -6, type: "text", text: "CROWN", font: "Anton", color: "#ffffff" });
  });

  it("keep line breaks, up to six lines and 200 letters", () => {
    assert.equal(once(text({ text: " NO DAYS \r\n\r\nOFF " })).text, "NO DAYS\nOFF");
    assert.equal(once(text({ text: "1\n2\n3\n4\n5\n6\n7\n8" })).text, "1\n2\n3\n4\n5\n6");
    assert.equal(String(once(text({ text: "x".repeat(260) })).text).length, 200);
    assert.throws(() => parseLayers([text({ text: " \n \n" })]), /Text layers need words\./);
  });

  it("store align only for left or right, and line spacing only off its default", () => {
    assert.equal(once(text({ align: "left" })).align, "left");
    assert.equal(once(text({ align: "right" })).align, "right");
    for (const align of ["center", "centre", "justify", 3, null]) assert.equal("align" in once(text({ align })), false);
    assert.equal(once(text({ leading: 1.3 })).leading, 1.3);
    assert.equal(once(text({ leading: 9 })).leading, 1.6);
    for (const leading of [1.05, "1.3", null, Number.NaN]) assert.equal("leading" in once(text({ leading })), false);
  });

  it("keep the stored bend on several lines", () => {
    assert.equal(once(text({ text: "NO DAYS\nOFF", arc: -30 })).arc, -30);
  });
});

describe("a rack picture", () => {
  it("keeps every picture the studio draws as it is", () => {
    for (const value of [
      "data:image/svg+xml;utf8,%3Csvg%2F%3E",
      `data:image/png;base64,${ONE_PX_PNG}`,
      "data:image/webp;base64,AAAA",
      "data:image/gif;base64,AAAA",
      "data:image/jpeg;base64,/9j/AAAA",
    ]) {
      assert.deepEqual(parseMockupUrl(value), { kind: "data", value });
    }
    assert.equal(parseMockupUrl(""), null);
    assert.equal(parseMockupUrl(null), null);
    assert.equal(parseMockupUrl(undefined), null);
  });

  it("takes an https picture only from Printful's photo hosts, to be copied", () => {
    assert.deepEqual(PRINTFUL_PHOTO_HOSTS, ["printful-upload.s3-accelerate.amazonaws.com", "files.cdn.printful.com"]);
    for (const url of [
      "https://printful-upload.s3-accelerate.amazonaws.com/tmp/abc/front.jpg",
      "https://files.cdn.printful.com/files/abc/front.png",
    ]) {
      assert.deepEqual(parseMockupUrl(url), { kind: "printful", url });
    }
    for (const url of [
      "https://example.com/a.png",
      "https://files.cdn.printful.com.example.com/a.png",
      "https://evil.com/?files.cdn.printful.com",
      "https://user@files.cdn.printful.com:8443/a.png",
      "https://user@files.cdn.printful.com/a.png",
      "https://user:secret@files.cdn.printful.com/a.png",
      "https://files.cdn.printful.com:8443/a.png",
      "http://files.cdn.printful.com/a.png",
      "javascript:alert(1)",
      "data:text/html;base64,PGgxPg==",
    ]) {
      assert.throws(() => parseMockupUrl(url), (error: Error) => error.name === "PublicError" && /Mockup has to be/.test(error.message), url);
    }
    assert.throws(() => parseMockupUrl("https://example.com/a.png"), /Mockup has to be a picture from the studio\./);
  });

  it("refuses one over 2,000,000 characters", () => {
    assert.throws(() => parseMockupUrl(`data:image/png;base64,${"A".repeat(2_000_000)}`), /too large/);
  });
});
