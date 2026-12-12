import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HOUSE_BRANDS } from "@/lib/brand/brand";
import { CHEY_KIT } from "@/lib/brand/kits/chey";
import { COLOR } from "@/lib/tokens";
import { HangTag, TagStyles, type TagFacts } from "./hang-tag";

// A golden copy of the tag's markup and styles, with every colour token swapped for its
// value from src/styles.css. Moving the tag's colours into tokens must leave it the same,
// screen, print sheet and the masked link text alike.

const css = readFileSync("src/styles.css", "utf8");
const theme = css.slice(css.indexOf("@theme"), css.indexOf("@layer base"));
const values = Object.fromEntries(
  [...theme.matchAll(/--color-([a-z-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
);

function resolved(markup: string): string {
  return markup.replace(/var\(--color-([a-z-]+)\)/g, (whole, name: string) => values[name] ?? whole);
}

const facts: TagFacts = {
  title: "Paid In Full",
  handle: "dre",
  detail: "Hoodie · Black",
  colorHex: "#0a0a0b",
  url: "https://shop.example.com/tag/paid-in-full-0f5c2a9e",
};

describe("hang tag golden copy", () => {
  it("styles", () => {
    expect(resolved(renderToStaticMarkup(<TagStyles />))).toMatchSnapshot();
  });

  it("front, with the site's name and with a brand", () => {
    expect(resolved(renderToStaticMarkup(<HangTag face="front" facts={facts} />))).toMatchSnapshot();
    expect(
      resolved(
        renderToStaticMarkup(
          <HangTag face="front" facts={{ ...facts, brand: { name: "Blue Hour", mark: null, accent: "#2266ff" } }} />,
        ),
      ),
    ).toMatchSnapshot();
  });

  it("back", () => {
    expect(resolved(renderToStaticMarkup(<HangTag face="back" facts={facts} />))).toMatchSnapshot();
  });

  it("puts the piece's mark in the middle of the code on the back", () => {
    const back = (brand: TagFacts["brand"]) => {
      const holder = document.createElement("div");
      holder.innerHTML = renderToStaticMarkup(<HangTag face="back" facts={{ ...facts, brand }} />);
      return {
        tiles: holder.querySelectorAll('[data-mark="brand"]').length,
        ground: holder.querySelector('[data-mark="brand"]')?.getAttribute("fill"),
        href: holder.querySelector("image")?.getAttribute("href") ?? "",
      };
    };
    const chey = HOUSE_BRANDS.find((house) => house.handle === CHEY_KIT.handle)!;
    expect(back(chey)).toEqual({ tiles: 1, ground: chey.markGround, href: chey.mark });
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    expect(back({ name: "Moth", mark: logo, accent: "#ffb020" })).toEqual({
      tiles: 1,
      ground: COLOR.tagPaper,
      href: logo,
    });
    const monogram = back({ name: "Blue Hour", mark: null, accent: "#2266ff" });
    expect(monogram.tiles).toBe(1);
    expect(decodeURIComponent(monogram.href)).toContain(">BH</text>");
  });

  it("leaves no colour token unresolved", () => {
    const all = renderToStaticMarkup(
      <>
        <TagStyles />
        <HangTag face="front" facts={facts} />
        <HangTag face="back" facts={facts} />
      </>,
    );
    expect(resolved(all)).not.toMatch(/var\(--color-/);
  });
});
