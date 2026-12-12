import { describe, expect, expectTypeOf, it } from "vitest";
import { brandOf, HOUSE_BRANDS, houseBrandByHandle } from "./brand.ts";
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

describe("the house brands and the site, now read from their kits", () => {
  it("keep every value they had before the kits", () => {
    expect(HOUSE_BRANDS).toStrictEqual([
      {
        makerId: "label-chey-society",
        handle: "cheysociety",
        name: "Chey Society",
        mark: "/chey/chy-eye.svg",
        markGround: "#4a0d1a",
        accent: "#e0182d",
      },
    ]);
    expect(PLATFORM).toStrictEqual({
      name: "Chey Society",
      shortName: "Chey",
      tagline: "Black. Red. Made when you order it.",
      themeColor: "#0a0a0b",
      mark: "/chey/chy-eye.svg",
      contactEmail: "chey@cheysociety.com",
    });
  });

  it("keep the site's literal types", () => {
    expectTypeOf(PLATFORM).toEqualTypeOf<{
      readonly name: "Chey Society";
      readonly shortName: "Chey";
      readonly tagline: "Black. Red. Made when you order it.";
      readonly themeColor: "#0a0a0b";
      readonly mark: "/chey/chy-eye.svg";
      readonly contactEmail: "chey@cheysociety.com";
    }>();
  });
});
