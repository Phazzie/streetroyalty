import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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
