#!/usr/bin/env node
/**
 * Measures every link, button and control on a page and lists the ones too small to tap.
 *
 *   node scripts/tap-targets.mjs http://127.0.0.1:8230 / /rack /studio
 *   node scripts/tap-targets.mjs http://127.0.0.1:8230 --sign-up /studio?open=editor /me
 *
 * With no paths it measures the picture check's pages. Options:
 *   --desktop   a 1280 wide laptop instead of a 390 wide phone
 *   --sign-up   make a fresh account first (needs a sandbox preview, it writes data)
 *
 * Prints JSON: for each page its sideways scroll width and every target under 44 px either
 * way. A text link inside a longer sentence is marked inline: that is the one exception
 * (DESIGN.md). The Grok badge is platform chrome and is skipped. A `.tap-pad` grows the hit
 * area past the drawn box, so its box here is the visible size; check those by hit-testing.
 */
import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { DEFAULT_PAGES } from "./visual-diff.mjs";

export const MIN_TAP = 44;

export const TARGETS =
  'a[href], button, [role="button"], input:not([type="hidden"]), select, textarea, summary, label[for]';

/** Platform chrome that stays as it is. */
export const SKIP = '#grok-app-builder-root, grok-app-builder, [data-grok], [aria-hidden="true"]';

export function parseArgs(argv) {
  const args = { base: "", paths: [], desktop: false, signUp: false };
  for (const arg of argv) {
    if (arg === "--desktop") args.desktop = true;
    else if (arg === "--sign-up") args.signUp = true;
    else if (arg.startsWith("--"))
      throw new Error(`Unknown option ${arg}. Options: --desktop, --sign-up.`);
    else if (!args.base) args.base = arg;
    else args.paths.push(arg);
  }
  if (!args.base) throw new Error("Give the site's base URL first, then any paths.");
  if (!args.paths.length) args.paths = DEFAULT_PAGES;
  return args;
}

/** A text link inside a longer sentence, which may stay the size of its text. */
export function isInline(target) {
  return (
    target.tag === "A" &&
    target.display === "inline" &&
    /^(P|LI|SPAN)$/.test(target.parentTag) &&
    target.parentTextLength > target.textLength + 10
  );
}

/** Every target under the floor in either direction, rounded, marked inline or not. */
export function smallTargets(targets, min = MIN_TAP) {
  return (
    targets
      // A label beside a field it names is a second way in; the field itself is measured.
      .filter((target) => !target.labelsVisibleField)
      .filter((target) => target.w < min || target.h < min)
      .map((target) => ({
        text: target.text,
        tag: target.tag,
        w: Math.round(target.w),
        h: Math.round(target.h),
        inline: isInline(target),
        // A `.tap-pad` grows its hit area past this box; main() lists it apart.
        ...(target.padded ? { padded: true } : {}),
      }))
  );
}

/** Runs in the page: every visible target with what isInline needs. Self-contained. */
export function measureTargets({ targets, skip }) {
  const found = [];
  for (const el of document.querySelectorAll(targets)) {
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || el.closest(skip)) continue;
    // A field inside its label answers a tap anywhere on the label, so the label is the target.
    const wrap = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) ? el.closest("label") : null;
    const box = (wrap ?? el).getBoundingClientRect();
    // Nothing to see, or screen-reader only (a 1px box), like the skip link before it has focus.
    if (box.width <= 1 && box.height <= 1) continue;
    if (!box.width || !box.height) continue;
    const field =
      el.tagName === "LABEL" ? document.getElementById(el.getAttribute("for") ?? "") : null;
    const fieldBox = field?.getBoundingClientRect();
    const labelsVisibleField = Boolean(
      field &&
      fieldBox &&
      fieldBox.width > 1 &&
      fieldBox.height > 1 &&
      getComputedStyle(field).opacity !== "0",
    );
    const text = (el.getAttribute("aria-label") || (wrap ?? el).textContent || "").trim();
    found.push({
      text: text.replace(/\s+/g, " ").slice(0, 40),
      w: box.width,
      h: box.height,
      tag: el.tagName,
      display: style.display,
      parentTag: el.parentElement?.tagName ?? "",
      textLength: (el.textContent ?? "").trim().length,
      parentTextLength: (el.parentElement?.textContent ?? "").trim().length,
      labelsVisibleField,
      padded: el.classList.contains("tap-pad"),
    });
  }
  return { targets: found, scrollWidth: document.documentElement.scrollWidth };
}

/** The same steps as e2e/fixtures.ts signUp: a fresh account, landing in the studio. */
async function signUp(page, base) {
  const email = `taps-${Date.now()}@example.com`;
  await page.goto(new URL("/login", base).href);
  await page.getByRole("button", { name: "New account" }).click();
  await page.getByLabel("Name").fill("taps");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/studio", { timeout: 30_000 });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const { chromium } = await import("playwright");
  // Cloud sessions ship one Chromium that does not match the pinned Playwright build.
  const bundled = "/opt/pw-browsers/chromium";
  const executablePath =
    process.env.PW_CHROMIUM_PATH || (existsSync(bundled) ? bundled : undefined);
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const viewport = args.desktop ? { width: 1280, height: 900 } : { width: 390, height: 844 };
  const context = await browser.newContext({
    viewport,
    isMobile: !args.desktop,
    hasTouch: !args.desktop,
  });
  const page = await context.newPage();
  try {
    if (args.signUp) await signUp(page, args.base);
    const pages = [];
    for (const path of args.paths) {
      const url =
        path === "@first-piece" ? await firstPiece(page, args.base) : new URL(path, args.base).href;
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
      const { targets, scrollWidth } = await page.evaluate(measureTargets, {
        targets: TARGETS,
        skip: SKIP,
      });
      const small = smallTargets(targets);
      pages.push({
        path,
        scrollWidth,
        // A `.tap-pad` is hit-tested by the e2e spec, so its drawn box is listed, not counted.
        offenders: small.filter((item) => !item.inline && !item.padded),
        padded: small.filter((item) => item.padded),
        inline: small.filter((item) => item.inline),
      });
    }
    console.log(JSON.stringify({ viewport, signedIn: args.signUp, pages }, null, 2));
    process.exitCode = pages.some(
      (item) => item.offenders.length || item.scrollWidth > viewport.width,
    )
      ? 1
      : 0;
  } finally {
    await browser.close();
  }
}

/** The first piece page linked from the rack, as the picture check finds it. */
async function firstPiece(page, base) {
  await page.goto(new URL("/rack", base).href, { waitUntil: "domcontentloaded", timeout: 45_000 });
  const link = page.locator('a[href^="/rack/"]:not([href="/rack/"])').first();
  await link.waitFor({ timeout: 20_000 });
  return new URL((await link.getAttribute("href")) ?? "/rack", base).href;
}

function isMain() {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? "")).href;
  } catch {
    return false;
  }
}

if (isMain()) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  });
}
