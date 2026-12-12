#!/usr/bin/env node
/**
 * The picture check: proves a "nothing changes" pull request changes nothing on screen.
 *
 * It screenshots the same pages on two running copies of the site, one built from main
 * (base) and one from the branch (head), on a phone and a laptop, and compares them pixel
 * by pixel. Any page that differs by more than the threshold is reported, with a picture
 * of the difference, and the script exits 1.
 *
 *   # main's build on 8081, the branch's on 8082 (each: npm run build, then
 *   # node scripts/with-app-env.mjs vite preview --host 127.0.0.1 --port <port>
 *   # with POD_MODE=sandbox PAYMENTS_MODE=sandbox, the same env for both)
 *   node scripts/visual-diff.mjs --base http://127.0.0.1:8081 --head http://127.0.0.1:8082
 *
 * Options:
 *   --pages /,/rack       only these paths (default: the list below)
 *   --threshold 0.001     share of pixels that may differ before a page counts as changed
 *   --out <dir>           where pictures and the report go (default screenshots/visual-diff)
 *
 * Moving parts are frozen (animations, transitions, the caret), and anything marked
 * data-visual-mask is blanked on both sides, for things that change on every load.
 * No new package: the comparison runs inside the browser on a canvas.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";

const DEFAULT_PAGES = [
  "/",
  "/chey",
  "/m/chey",
  "/rack",
  "@first-piece",
  "/pieces",
  "/studio",
  "/store",
  "/gallery",
  "/cart",
  "/login",
  "/contact",
  "/privacy",
  "/this-page-does-not-exist",
];

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true },
  { name: "laptop", width: 1280, height: 900, isMobile: false, hasTouch: false },
];

const FREEZE = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}
[data-visual-mask]{visibility:hidden!important}`;

export function parseArgs(argv) {
  const args = { threshold: 0.001, out: "screenshots/visual-diff", pages: null, base: "", head: "" };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === "--base") args.base = value;
    else if (key === "--head") args.head = value;
    else if (key === "--threshold") args.threshold = Number(value);
    else if (key === "--out") args.out = value;
    else if (key === "--pages") args.pages = value.split(",").map((page) => page.trim()).filter(Boolean);
    else continue;
    i += 1;
  }
  if (!args.base || !args.head) throw new Error("Give both --base and --head URLs.");
  if (!Number.isFinite(args.threshold) || args.threshold < 0) throw new Error("--threshold must be a number of 0 or more.");
  return args;
}

/** A file-safe name for a page path. */
export function slug(path) {
  const name = path.replace(/^\/+|\/+$/g, "").replace(/[^a-z0-9]+/gi, "-");
  return name || "home";
}

async function settle(page) {
  await page.addStyleTag({ content: FREEZE });
  if (process.env.VISUAL_DIFF_DEBUG) console.log(`  settling ${page.url()}`);
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Lazy pictures load once scrolled into view, so walk the page once.
    for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    window.scrollTo(0, 0);
    // A lazy picture that never comes into view never loads, so give up after a few seconds.
    const loads = [...document.images].filter((img) => !img.complete).map((img) => new Promise((resolve) => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", resolve, { once: true });
    }));
    await Promise.race([Promise.all(loads), new Promise((resolve) => setTimeout(resolve, 4000))]);
  });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(250);
}

async function shoot(page, url) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await settle(page);
  const png = await page.screenshot({ fullPage: true, animations: "disabled" });
  return { png, status: response?.status() ?? 0 };
}

/** The first piece page linked from the rack, so both sides compare the same piece. */
async function firstPiece(page, base) {
  await page.goto(new URL("/rack", base).href, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  const href = await page.evaluate(() => {
    const link = [...document.querySelectorAll('a[href^="/rack/"]')].find((a) => a.getAttribute("href") !== "/rack/");
    return link?.getAttribute("href") ?? null;
  });
  return href;
}

/** Compares two PNGs inside the browser. Returns the share of pixels that differ and a diff picture. */
async function compare(page, a, b) {
  return page.evaluate(
    async ({ a, b }) => {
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
        return ctx.getImageData(0, 0, width, height);
      };
      const one = pixels(left);
      const two = pixels(right);
      const out = new ImageData(width, height);
      let differ = 0;
      // A small per-channel allowance absorbs anti-aliasing noise, not real colour changes.
      const TOLERANCE = 12;
      for (let i = 0; i < one.data.length; i += 4) {
        const changed =
          Math.abs(one.data[i] - two.data[i]) > TOLERANCE ||
          Math.abs(one.data[i + 1] - two.data[i + 1]) > TOLERANCE ||
          Math.abs(one.data[i + 2] - two.data[i + 2]) > TOLERANCE;
        if (changed) {
          differ += 1;
          out.data.set([255, 0, 80, 255], i);
        } else {
          const grey = (one.data[i] + one.data[i + 1] + one.data[i + 2]) / 12;
          out.data.set([grey, grey, grey, 255], i);
        }
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").putImageData(out, 0, 0);
      return {
        share: differ / (width * height),
        sizes: [`${left.width}x${left.height}`, `${right.width}x${right.height}`],
        diff: canvas.toDataURL("image/png").split(",")[1],
      };
    },
    { a: a.toString("base64"), b: b.toString("base64") },
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const bundled = "/opt/pw-browsers/chromium";
  const executablePath = process.env.PW_CHROMIUM_PATH || (existsSync(bundled) ? bundled : undefined);
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  await mkdir(args.out, { recursive: true });
  const rows = [];
  try {
    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        isMobile: viewport.isMobile,
        hasTouch: viewport.hasTouch,
        reducedMotion: "reduce",
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      // Each copy seeds its own practice pieces with their own ids, so the first piece on
      // the rack is looked up on each side and the two are compared.
      const pages = [];
      for (const path of args.pages ?? DEFAULT_PAGES) {
        if (path !== "@first-piece") pages.push({ path, base: path, head: path });
        else {
          const base = await firstPiece(page, args.base);
          const head = await firstPiece(page, args.head);
          if (base && head) pages.push({ path: "first piece on the rack", base, head });
          else if (base || head) pages.push({ path: "first piece on the rack", base: base ?? "/rack", head: head ?? "/rack" });
        }
      }
      for (const { path, base, head } of pages) {
        const name = `${viewport.name}-${slug(path)}`;
        const before = await shoot(page, new URL(base, args.base).href);
        const after = await shoot(page, new URL(head, args.head).href);
        const result = await compare(page, before.png, after.png);
        const changed =
          result.share > args.threshold || result.sizes[0] !== result.sizes[1] || before.status !== after.status;
        if (changed) {
          await writeFile(join(args.out, `${name}-base.png`), before.png);
          await writeFile(join(args.out, `${name}-head.png`), after.png);
          await writeFile(join(args.out, `${name}-diff.png`), Buffer.from(result.diff, "base64"));
        }
        rows.push({
          viewport: viewport.name,
          path,
          changed,
          differ: Number((result.share * 100).toFixed(3)),
          sizes: result.sizes,
          status: [before.status, after.status],
        });
        console.log(`${changed ? "CHANGED" : "same   "} ${viewport.name.padEnd(6)} ${path} (${(result.share * 100).toFixed(3)}% of pixels)`);
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
  const changed = rows.filter((row) => row.changed);
  const report = [
    `# Picture check`,
    ``,
    `Base ${args.base}, head ${args.head}, threshold ${(args.threshold * 100).toFixed(2)}% of pixels.`,
    ``,
    `${changed.length} of ${rows.length} page shots changed.`,
    ``,
    `| Viewport | Page | Changed | Pixels differing | Size base / head | Status base / head |`,
    `| --- | --- | --- | --- | --- | --- |`,
    ...rows.map(
      (row) =>
        `| ${row.viewport} | ${row.path} | ${row.changed ? "yes" : "no"} | ${row.differ}% | ${row.sizes.join(" / ")} | ${row.status.join(" / ")} |`,
    ),
  ].join("\n");
  await writeFile(join(args.out, "report.md"), `${report}\n`);
  await writeFile(join(args.out, "report.json"), `${JSON.stringify(rows, null, 2)}\n`);
  console.log(`\n${changed.length} of ${rows.length} page shots changed. Report: ${join(args.out, "report.md")}`);
  process.exitCode = changed.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 2;
  });
}
