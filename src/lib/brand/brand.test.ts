import { describe, expect, it } from "vitest";
import { brandOf, houseBrandByHandle } from "./brand.ts";
import { CHEY_MAKER, LABEL_MAKER } from "../label/launch.ts";
import { pageTitle, PLATFORM } from "./platform.ts";

const LOGO = "data:image/png;base64,iVBORw0KGgo=";

describe("brandOf", () => {
  it("gives a designer's piece the designer's own name, logo and accent, not the site's", () => {
    const brand = brandOf("user-1", {
      name: "Moth & Rust",
      look_json: JSON.stringify({ ground: "night", accent: "#ffb020", logo: LOGO }),
    });
    expect(brand).toEqual({ name: "Moth & Rust", mark: LOGO, accent: "#ffb020" });
    expect(brand?.name).not.toBe(PLATFORM.name);
  });

  it("leaves the mark empty for a designer with no logo, rather than lending the site's", () => {
    expect(brandOf("user-1", { name: "Moth & Rust", look_json: "{}" })?.mark).toBeNull();
  });

  it("keeps a house brand's own mark whatever its store row says", () => {
    const brand = brandOf(CHEY_MAKER.id, { name: "anything", look_json: "{}" });
    expect(brand?.name).toBe("Chey Society");
    expect(brand?.mark).toBe("/chey/chy-eye.svg");
  });

  it("leaves the label's own pieces to the site's name", () => {
    expect(brandOf(LABEL_MAKER.id, { name: "Street Royalty", look_json: "{}" })).toBeNull();
  });

  it("is null for a maker with no store yet, or a store with no name", () => {
    expect(brandOf("user-1", null)).toBeNull();
    expect(brandOf("user-1", { name: "  ", look_json: "{}" })).toBeNull();
  });
});

describe("houseBrandByHandle", () => {
  it("finds a house brand by handle in any case", () => {
    expect(houseBrandByHandle("CheySociety")?.makerId).toBe(CHEY_MAKER.id);
    expect(houseBrandByHandle("someone")).toBeNull();
  });
});

describe("pageTitle", () => {
  it("names the page and then the site", () => {
    expect(pageTitle("Returns")).toBe(`Returns · ${PLATFORM.name}`);
  });
});
