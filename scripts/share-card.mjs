#!/usr/bin/env node
/**
 * Draws the site's share card, public/og.jpg: the lipstick CHY mark on the night, set like
 * a print proof (crop marks, the brand's ink swatches) with a strip of bone tape across it.
 * The mark, the name and the tape's words fit the centre square, for square link previews.
 * Everything is code and the repo's own files, no generated picture, so it can be re-made.
 *
 *   node scripts/share-card.mjs            # writes public/og.jpg
 *   node scripts/share-card.mjs out.jpg    # writes somewhere else, to look first
 *
 * Needs Playwright's Chromium (set PW_CHROMIUM_PATH when the bundled one doesn't match).
 * Reds follow src/lib/brand: fill red #d01229 under bone text, #ff3b4f for red text on dark.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WIDTH = 1200;
const HEIGHT = 630;

const NIGHT = "#0a0a0b";
const BONE = "#f2ece4";
const FILL_RED = "#d01229";
const TEXT_RED = "#ff3b4f";
const STEEL = "#9a9aa1";
const LINE = "#2a2a2e";
/** Red as text on bone, as the site's paper bands set it. */
const PAPER_RED = "#c40f27";

/**
 * The logo file draws its mark from about 3.8% to 97.7% of its width. This size and offset
 * put the drawn mark in the middle of the card, 570 px wide, well inside the centre square.
 */
export const MARK_WIDTH = 606;
export const MARK_LEFT = Math.round(WIDTH / 2 - ((0.038 + 0.977) / 2) * MARK_WIDTH);

function file(path) {
  return readFileSync(join(ROOT, path));
}

function font(path) {
  return `url(data:font/woff2;base64,${file(path).toString("base64")}) format("woff2")`;
}

/** The art as data URLs, so the page loads nothing from anywhere. */
const logo = `data:image/svg+xml;base64,${file("public/chey/chy-logo.svg").toString("base64")}`;

/** Corner crop marks, as a print shop sets them outside the trim. */
function cropMarks(inset, length) {
  const corners = [
    [inset, inset, 1, 1],
    [WIDTH - inset, inset, -1, 1],
    [inset, HEIGHT - inset, 1, -1],
    [WIDTH - inset, HEIGHT - inset, -1, -1],
  ];
  return corners
    .map(
      ([x, y, dx, dy]) =>
        `<path d="M${x - dx * length} ${y}H${x - dx * 8}M${x} ${y - dy * length}V${y - dy * 8}" />`,
    )
    .join("");
}

export function cardHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>
@font-face { font-family: "Shoulders"; font-weight: 900; src: ${font("node_modules/@fontsource/big-shoulders-display/files/big-shoulders-display-latin-900-normal.woff2")}; }
@font-face { font-family: "Cond"; font-style: italic; font-weight: 900; font-stretch: 62%; src: ${font("node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-italic.woff2")}; }
* { margin: 0; box-sizing: border-box; }
html, body { width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden; background: ${NIGHT}; }
.card { position: relative; width: ${WIDTH}px; height: ${HEIGHT}px; overflow: hidden;
  background:
    radial-gradient(ellipse 340px 220px at 760px 230px, rgba(208, 18, 41, 0.26), transparent 70%),
    radial-gradient(ellipse 760px 470px at 600px 300px, transparent 45%, rgba(0, 0, 0, 0.85) 100%),
    ${NIGHT}; }
.grain { position: absolute; inset: 0; opacity: 0.07; mix-blend-mode: screen; }
.marks { position: absolute; inset: 0; stroke: ${BONE}; stroke-width: 1.5; opacity: 0.55; fill: none; }
/* Everything that says the name sits inside the centre square (x 285 to 915), so a square
   preview keeps the whole mark, the name and the tape's words. */
.mark { position: absolute; left: ${MARK_LEFT}px; top: 96px; width: ${MARK_WIDTH}px; }
.society { position: absolute; left: 0; right: 0; top: 368px; text-align: center;
  font: 900 40px/1 "Shoulders", sans-serif; letter-spacing: 0.62em; text-indent: 0.62em;
  text-transform: uppercase; color: ${BONE}; }
/* Bone masking tape, not red: the lipstick keeps the only red in the middle of the card. */
.tape { position: absolute; left: -40px; top: 448px; width: 1280px; height: 66px;
  transform: rotate(-2.4deg); background: ${BONE};
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
  display: flex; align-items: center; justify-content: center; gap: 18px; white-space: nowrap;
  font: italic 900 32px/1 "Cond", sans-serif; font-stretch: 62%; text-transform: uppercase;
  letter-spacing: 0.02em; color: ${NIGHT}; }
.tape i { font-style: normal; color: ${PAPER_RED}; }
.url { position: absolute; left: 0; right: 0; top: 548px; text-align: center;
  font: 900 19px/1 "Shoulders", sans-serif; letter-spacing: 0.34em; text-indent: 0.34em;
  text-transform: uppercase; color: ${STEEL}; }
.side { position: absolute; top: 50%; font: 900 16px/1 "Shoulders", sans-serif;
  letter-spacing: 0.4em; text-transform: uppercase; color: ${STEEL}; white-space: nowrap;
  display: flex; align-items: center; gap: 18px; width: max-content; }
.side b { color: ${TEXT_RED}; }
.left { left: 92px; transform: translate(-50%, -50%) rotate(-90deg); }
.inks { position: absolute; right: 83px; top: 50%; transform: translateY(-50%);
  display: flex; flex-direction: column; gap: 6px; }
.inks span { width: 18px; height: 18px; border: 1.5px solid ${LINE}; }
</style></head><body>
<div class="card">
  <svg class="grain" width="${WIDTH}" height="${HEIGHT}">
    <filter id="g"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 0.9 0"/></filter>
    <rect width="100%" height="100%" filter="url(#g)"/>
  </svg>
  <svg class="marks" width="${WIDTH}" height="${HEIGHT}">${cropMarks(28, 26)}</svg>
  <p class="side left">Ink proof <b>/</b> No. 001</p>
  <div class="inks" aria-hidden="true"><span style="background:${NIGHT}"></span><span style="background:${FILL_RED}"></span><span style="background:${BONE}"></span><span style="background:${STEEL}"></span></div>
  <img class="mark" src="${logo}" alt="">
  <p class="society">Society</p>
  <div class="tape">Black. Red. <i>/</i> Made when you order it.</div>
  <p class="url">cheysociety.com</p>
</div>
</body></html>`;
}

async function main() {
  const out = resolve(process.argv[2] ?? join(ROOT, "public/og.jpg"));
  const executablePath = process.env.PW_CHROMIUM_PATH;
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
    await page.setContent(cardHtml(), { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    const jpeg = await page.screenshot({ type: "jpeg", quality: 88 });
    // Written beside the target, then renamed, so a build never reads half a picture.
    const staged = `${out}.tmp`;
    writeFileSync(staged, jpeg);
    renameSync(staged, out);
    console.log(`${out}: ${WIDTH}x${HEIGHT}, ${Math.round(jpeg.length / 1024)} KB`);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && existsSync(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
