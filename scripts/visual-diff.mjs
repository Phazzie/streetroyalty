#!/usr/bin/env node
/**
 * The picture check: proves a "nothing changes" pull request changes nothing on screen.
 *
 * It screenshots the same pages on two running copies of the site, one built from main
 * (base) and one from the branch (head), on a phone and a laptop, and compares them pixel
 * by pixel. A page counts as changed when more than a handful of pixels differ, when its
 * height differs, when it doesn't answer as expected on either side, or when the head side
 * throws errors the base side doesn't. Changed pages get before, after and difference
 * pictures, and the script exits 1.
 *
 *   # main's build on one port, the branch's on another (each: npm run build, then
 *   # node scripts/with-app-env.mjs vite preview --host 127.0.0.1 --port <port> --strictPort
 *   # with the same sandbox env on both; see brand-kit/tickets/README.md)
 *   node scripts/visual-diff.mjs --base http://127.0.0.1:8111 --head http://127.0.0.1:8112
 *
 * Options:
 *   --pages /,/rack       only these paths (default: the list below, including /studio?open=editor)
 *   --max-pixels 50       differing pixels a page may have before it counts as changed
 *   --out <dir>           where pictures and the report go (default screenshots/visual-diff)
 *   --mask <selectors>    also blank these elements on both sides, one CSS selector list
 *
 * Opt-in pages (not in the default run): @first-tag, the first rack piece's tag page.
 *
 * Both copies render in the same browser on the same machine, so an unchanged page differs
 * by 0 pixels; the small allowances only absorb rounding. Moving parts are frozen, and
 * anything marked data-visual-mask is blanked on both sides (the report counts the masks,
 * so a new one shows up in review). No new package: pictures are compared on a canvas.
 */
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const NOT_FOUND_PATH = "/this-page-does-not-exist";
const FIRST_PIECE = "@first-piece";
const FIRST_TAG = "@first-tag";

/** Report labels for the pages that are looked up on each side. */
const LABELS = { [FIRST_PIECE]: "first piece on the rack", [FIRST_TAG]: "first piece's tag" };

export const DEFAULT_PAGES = [
  "/",
  "/chey",
  "/m/cheysociety",
  "/rack",
  FIRST_PIECE,
  "/pieces",
  "/studio",
  "/studio?open=editor",
  "/store",
  "/gallery",
  "/cart",
  "/login",
  "/contact",
  "/privacy",
  NOT_FOUND_PATH,
];

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "laptop", width: 1280, height: 900, isMobile: false, hasTouch: false },
];

/** Per-channel difference that still counts as the same colour: rounding, not a change. */
export const CHANNEL_TOLERANCE = 2;
const SCROLL_STEPS = 40;

/** What is blanked on both sides: anything marked data-visual-mask, plus `--mask`. */
export function maskSelector(mask) {
  return mask ? `[data-visual-mask], ${mask}` : "[data-visual-mask]";
}

/** Freezes moving parts and hides the masked elements; `visibility` keeps the layout. */
export function freezeStyle(mask) {
  return `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}
:is(${maskSelector(mask)}){visibility:hidden!important}`;
}

export function parseArgs(argv) {
  const args = { maxPixels: 50, out: "screenshots/visual-diff", pages: null, base: "", head: "", mask: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--base") args.base = value;
    else if (key === "--head") args.head = value;
    else if (key === "--max-pixels") args.maxPixels = Number(value);
    else if (key === "--out") args.out = value;
    else if (key === "--pages") args.pages = (value ?? "").split(",").map((page) => page.trim()).filter(Boolean);
    // One selector list, commas and quotes included: never split.
    else if (key === "--mask") args.mask = (value ?? "").trim();
    else throw new Error(`Unknown option ${key}. Options: --base, --head, --pages, --max-pixels, --out, --mask.`);
    if (value === undefined) throw new Error(`${key} needs a value.`);
    i += 1;
  }
  if (!args.base || !args.head) throw new Error("Give both --base and --head URLs.");
  if (args.pages && !args.pages.length) throw new Error("--pages lists no pages.");
  if (argv.includes("--mask") && !args.mask) throw new Error("--mask lists no selectors.");
  if (!Number.isInteger(args.maxPixels) || args.maxPixels < 0)
    throw new Error("--max-pixels must be a whole number of 0 or more.");
  return args;
}

/** A URL as it may appear in a shared report: no user name, password, path or query. */
export function redact(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "(not a URL)";
  }
}

/** A file-safe name for a page path. */
export function slug(path) {
  const name = path.replace(/^\/+|\/+$/g, "").replace(/[^a-z0-9]+/gi, "-");
  return name || "home";
}

/** The status a page must answer with on both sides. */
export function expectedStatus(path) {
  return path === NOT_FOUND_PATH ? 404 : 200;
}

/**
 * Counts pixels that differ between two RGBA buffers of the same size, and paints a
 * difference picture into `out` when given: changed pixels pink, the rest a dim grey.
 * Self-contained, because it also runs inside the browser.
 */
export function countDiff(one, two, tolerance, out) {
  let differ = 0;
  for (let i = 0; i < one.length; i += 4) {
    const changed =
      Math.abs(one[i] - two[i]) > tolerance ||
      Math.abs(one[i + 1] - two[i + 1]) > tolerance ||
      Math.abs(one[i + 2] - two[i + 2]) > tolerance ||
      Math.abs(one[i + 3] - two[i + 3]) > tolerance;
    if (changed) differ += 1;
    if (out) {
      if (changed) out.set([255, 0, 80, 255], i);
      else {
        const grey = (one[i] + one[i + 1] + one[i + 2]) / 12;
        out.set([grey, grey, grey, 255], i);
      }
    }
  }
  return differ;
}

/** Why a page counts as changed; empty when it doesn't. */
export function verdict({ path, differ, maxPixels, sizes, status, pageErrors, consoleErrors }) {
  const reasons = [];
  const want = expectedStatus(path);
  if (status[0] !== want || status[1] !== want) reasons.push(`status ${status.join(" / ")}, expected ${want}`);
  if (sizes[0] !== sizes[1]) reasons.push(`size ${sizes.join(" / ")}`);
  if (differ > maxPixels) reasons.push(`${differ} pixels differ`);
  if (pageErrors[1] > pageErrors[0]) reasons.push(`uncaught errors ${pageErrors.join(" / ")}`);
  if (consoleErrors[1] > consoleErrors[0]) reasons.push(`console errors ${consoleErrors.join(" / ")}`);
  return reasons;
}

function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${what} took over ${ms / 1000}s`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function settle(page, mask) {
  await page.addStyleTag({ content: freezeStyle(mask) });
  await withTimeout(
    page.evaluate(async (steps) => {
      await document.fonts.ready;
      // Lazy pictures load once scrolled into view, so walk the page once, a bounded
      // number of screens so an endless list can't hold the run.
      for (let step = 0; step < steps; step += 1) {
        const y = step * window.innerHeight;
        if (y >= document.body.scrollHeight) break;
        window.scrollTo(0, y);
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      window.scrollTo(0, 0);
      // Scrolling can start new font loads (a subset for glyphs further down), so wait again.
      await document.fonts.ready;
      // A lazy picture that never comes into view never loads, so give up after a few seconds.
      const loads = [...document.images]
        .filter((img) => !img.complete)
        .map(
          (img) =>
            new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            }),
        );
      await Promise.race([Promise.all(loads), new Promise((resolve) => setTimeout(resolve, 4000))]);
    }, SCROLL_STEPS),
    30_000,
    "Settling the page",
  );
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  await page.waitForTimeout(250);
}

/** One side gets its own browser context, so cookies set by one copy never reach the other. */
async function openSide(browser, viewport) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.isMobile,
    hasTouch: viewport.hasTouch,
    reducedMotion: "reduce",
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = { page: 0, console: 0 };
  page.on("pageerror", () => {
    errors.page += 1;
  });
  page.on("console", (message) => {
    if (message.type() === "error") errors.console += 1;
  });
  return { context, page, errors };
}

async function shoot(side, url, mask) {
  side.errors.page = 0;
  side.errors.console = 0;
  const response = await side.page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await side.page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await settle(side.page, mask);
  const masks = await side.page.locator(maskSelector(mask)).count();
  const png = await side.page.screenshot({ fullPage: true, animations: "disabled" });
  return { png, status: response?.status() ?? 0, masks, pageErrors: side.errors.page, consoleErrors: side.errors.console };
}

/** The first piece page linked from the rack on one side, or null. */
async function firstPiece(side, origin) {
  await side.page.goto(new URL("/rack", origin).href, { waitUntil: "domcontentloaded", timeout: 45_000 });
  const link = side.page.locator('a[href^="/rack/"]:not([href="/rack/"])').first();
  await link.waitFor({ timeout: 20_000 }).catch(() => {});
  return (await link.count()) ? link.getAttribute("href") : null;
}

/** A piece's tag page, from its rack link: /rack/<slug> becomes /tag/<slug>. */
export function tagPath(piecePath) {
  return piecePath.replace(/^\/rack\//, "/tag/");
}

/** Compares two PNGs on a blank page, away from either app's own scripts. */
async function compare(blank, a, b) {
  return blank.evaluate(
    async ({ a, b, tolerance, countDiffSource }) => {
      const countDiff = new Function(`return (${countDiffSource})`)();
      const load = (data) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/png;base64,${data}`;
        });
      const [left, right] = await Promise.all([load(a), load(b)]);
      const width = Math.max(left.width, right.width);
      const height = Math.max(left.height, right.height);
      const pixels = (img) => {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ff00ff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const out = new ImageData(width, height);
      const differ = countDiff(pixels(left), pixels(right), tolerance, out.data);
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").putImageData(out, 0, 0);
      return {
        differ,
        sizes: [`${left.width}x${left.height}`, `${right.width}x${right.height}`],
        diff: canvas.toDataURL("image/png").split(",")[1],
      };
    },
    { a: a.toString("base64"), b: b.toString("base64"), tolerance: CHANNEL_TOLERANCE, countDiffSource: countDiff.toString() },
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const bundled = "/opt/pw-browsers/chromium";
  const executablePath = process.env.PW_CHROMIUM_PATH || (existsSync(bundled) ? bundled : undefined);
  await mkdir(args.out, { recursive: true });
  // Pictures from an earlier run would look like this run's changes, so clear this
  // script's own files (and nothing else) first.
  for (const file of await readdir(args.out)) {
    if (/-(base|head|diff)\.png$|^report\.(md|json)$/.test(file)) await rm(join(args.out, file));
  }
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const paths = args.pages ?? DEFAULT_PAGES;
  const expected = paths.length * VIEWPORTS.length;
  const rows = [];
  try {
    const blank = await (await browser.newContext()).newPage();
    for (const viewport of VIEWPORTS) {
      const base = await openSide(browser, viewport);
      const head = await openSide(browser, viewport);
      for (const path of paths) {
        // Each copy seeds its own practice pieces with their own ids, so the first piece on
        // the rack is looked up on each side and the two are compared.
        const label = LABELS[path] ?? path;
        const name = `${viewport.name}-${slug(label)}`;
        const row = {
          viewport: viewport.name,
          path: label,
          differ: 0,
          sizes: ["-", "-"],
          status: [0, 0],
          masks: [0, 0],
          pageErrors: [0, 0],
          consoleErrors: [0, 0],
          reasons: [],
          retaken: false,
        };
        try {
          let basePath = path;
          let headPath = path;
          if (path === FIRST_PIECE || path === FIRST_TAG) {
            basePath = await firstPiece(base, args.base);
            headPath = await firstPiece(head, args.head);
            if (!basePath || !headPath)
              throw new Error(`no piece on the rack (base ${basePath ?? "none"}, head ${headPath ?? "none"})`);
            if (path === FIRST_TAG) {
              basePath = tagPath(basePath);
              headPath = tagPath(headPath);
            }
          }
          let before = await shoot(base, new URL(basePath, args.base).href, args.mask);
          let after = await shoot(head, new URL(headPath, args.head).href, args.mask);
          let result = await compare(blank, before.png, after.png);
          if (result.differ > args.maxPixels && result.sizes[0] === result.sizes[1]) {
            // Text can rasterise a shade differently on a cold first load (fonts still
            // arriving), so take both shots once more. A real change survives the retake.
            row.retaken = true;
            before = await shoot(base, new URL(basePath, args.base).href, args.mask);
            after = await shoot(head, new URL(headPath, args.head).href, args.mask);
            result = await compare(blank, before.png, after.png);
          }
          Object.assign(row, {
            differ: result.differ,
            sizes: result.sizes,
            status: [before.status, after.status],
            masks: [before.masks, after.masks],
            pageErrors: [before.pageErrors, after.pageErrors],
            consoleErrors: [before.consoleErrors, after.consoleErrors],
          });
          row.reasons = verdict({ ...row, path, maxPixels: args.maxPixels });
          if (row.reasons.length) {
            await writeFile(join(args.out, `${name}-base.png`), before.png);
            await writeFile(join(args.out, `${name}-head.png`), after.png);
            await writeFile(join(args.out, `${name}-diff.png`), Buffer.from(result.diff, "base64"));
          }
        } catch (error) {
          // One page failing is a changed page, not the end of the run.
          row.reasons = [error instanceof Error ? error.message.split("\n")[0] : String(error)];
        }
        row.changed = row.reasons.length > 0;
        rows.push(row);
        console.log(
          `${row.changed ? "CHANGED" : "same   "} ${viewport.name.padEnd(6)} ${label} (${row.differ} px${row.retaken ? ", retaken" : ""}${row.changed ? `; ${row.reasons.join("; ")}` : ""})`,
        );
      }
      await base.context.close();
      await head.context.close();
    }
  } finally {
    await browser.close();
  }
  const changed = rows.filter((row) => row.changed);
  const report = [
    `# Picture check`,
    ``,
    `Base ${redact(args.base)}, head ${redact(args.head)}.${args.mask ? ` Also masked: \`${args.mask}\`.` : ""} A page counts as changed past ${args.maxPixels} differing pixels, on a status other than expected, on a height change, or on new errors.`,
    ``,
    `${changed.length} of ${rows.length} page shots changed (${expected} expected).`,
    ``,
    `| Viewport | Page | Changed | Pixels differing (retaken?) | Size base / head | Status base / head | Masks base / head | Errors base / head (uncaught, console) | Why |`,
    `| --- | --- | --- | --- | --- | --- | --- | --- | --- |`,
    ...rows.map(
      (row) =>
        `| ${row.viewport} | ${row.path} | ${row.changed ? "yes" : "no"} | ${row.differ}${row.retaken ? " (retaken)" : ""} | ${row.sizes.join(" / ")} | ${row.status.join(" / ")} | ${row.masks.join(" / ")} | ${row.pageErrors[0]}, ${row.consoleErrors[0]} / ${row.pageErrors[1]}, ${row.consoleErrors[1]} | ${row.reasons.join("; ")} |`,
    ),
  ].join("\n");
  await writeFile(join(args.out, "report.md"), `${report}\n`);
  await writeFile(join(args.out, "report.json"), `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`\n${changed.length} of ${rows.length} page shots changed (${expected} expected). Report: ${join(args.out, "report.md")}`);
  process.exitCode = changed.length || rows.length < expected ? 1 : 0;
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
