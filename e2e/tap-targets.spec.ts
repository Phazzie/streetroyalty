import type { Page } from "@playwright/test";
import { measureTargets, SKIP, smallTargets, TARGETS } from "../scripts/tap-targets.mjs";
import { DEFAULT_PAGES } from "../scripts/visual-diff.mjs";
import { expect, interactive, publishTee, signUp, test, writesData } from "./fixtures";

/**
 * On a phone every link, button and control is at least 44px to tap (DESIGN.md). Measured
 * in the real browser at 390 wide. A text link inside a sentence is the one exception.
 */

/** These keep their drawn size and a pad grows their hit area; they are hit-tested below. */
const PADDED: Record<string, string[]> = {
  "/studio?open=editor": ["Turn", "Resize"],
  "@first-piece": ["Size guide"],
};

test.beforeEach(() => {
  test.skip(
    test.info().project.name !== "phone",
    "the 44px floor is for phones; laptops keep their sizes",
  );
});

async function offenders(page: Page, path: string) {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  const { targets, scrollWidth } = await page.evaluate(measureTargets, {
    targets: TARGETS,
    skip: SKIP,
  });
  const known = PADDED[path] ?? [];
  const small = smallTargets(targets).filter((item) => !item.inline && !known.includes(item.text));
  return { small, scrollWidth };
}

async function firstPiece(page: Page): Promise<string> {
  await page.goto("/rack");
  const link = page.locator('a[href^="/rack/"]:not([href="/rack/"])').first();
  await link.waitFor();
  return (await link.getAttribute("href")) ?? "/rack";
}

for (const path of [...new Set([...DEFAULT_PAGES, "/studio?open=editor"])]) {
  test(`${path}: every tap target is at least 44px, nothing scrolls sideways`, async ({
    page,
    watched,
  }) => {
    if (path === "/this-page-does-not-exist") watched.allow(/status of 404/);
    await page.goto(path === "@first-piece" ? await firstPiece(page) : path);
    if (path.startsWith("/studio")) await interactive(page, "main button");
    const { small, scrollWidth } = await offenders(page, path);
    expect(small).toEqual([]);
    expect(scrollWidth).toBe(390);
  });
}

/** Opens the site menu and measures what it shows. The page behind it is hidden from it. */
async function menuOffenders(page: Page) {
  await page.getByRole("button", { name: "Open the menu" }).click();
  const menu = page.getByRole("dialog");
  await expect(menu).toBeVisible();
  // Its links fade in; measure once they have settled.
  await page.waitForTimeout(800);
  const { targets } = await page.evaluate(measureTargets, { targets: TARGETS, skip: SKIP });
  await page.getByRole("button", { name: "Close the menu" }).click();
  return smallTargets(targets).filter((item) => !item.inline);
}

for (const path of ["/", "/studio"]) {
  test(`${path}: the opened menu's links are at least 44px`, async ({ page }) => {
    await page.goto(path);
    await interactive(page, 'button[aria-label="Open the menu"]');
    expect(await menuOffenders(page)).toEqual([]);
  });
}

/** What sits under one point on screen, named the way the checks read it. */
async function hitAt(page: Page, x: number, y: number) {
  return page.evaluate(
    ([px, py]) => {
      const hit = document.elementFromPoint(px, py)?.closest("[aria-label]");
      return hit?.getAttribute("aria-label") ?? "";
    },
    [x, y] as const,
  );
}

test("the turn knob and resize corners take a thumb without taking drags from the layer", async ({
  page,
}) => {
  await page.goto("/studio?open=editor");
  await interactive(page, '[role="button"][aria-label="Turn"]');
  // Square to the page, so "outward" is plain x and y.
  await page.getByRole("button", { name: "0°", exact: true }).click();
  const turn = page.locator('[role="button"][aria-label="Turn"]');
  await turn.scrollIntoViewIfNeeded();
  const layer = page.getByRole("button", { name: /^Text: / }).first();
  const layerName = await layer.getAttribute("aria-label");
  const box = await layer.boundingBox();
  if (!box) throw new Error("no layer on the canvas");
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

  // Same drawn size as before: a 28px knob and 24px corners.
  expect(
    await turn.evaluate((el) => [
      (el as HTMLElement).offsetWidth,
      (el as HTMLElement).offsetHeight,
    ]),
  ).toEqual([28, 28]);
  const knob = await turn.boundingBox();
  if (!knob) throw new Error("no turn knob");
  const kx = knob.x + knob.width / 2;
  const ky = knob.y + knob.height / 2;
  for (const [dx, dy] of [
    [20, 0],
    [-20, 0],
    [0, 20],
    [0, -20],
    [20, 20],
    [-20, -20],
    [20, -20],
    [-20, 20],
  ]) {
    expect(await hitAt(page, kx + dx, ky + dy), `knob ${dx},${dy}`).toBe("Turn");
  }

  const corners = page.locator('[role="button"][aria-label="Resize"]');
  await expect(corners).toHaveCount(4);
  for (const corner of await corners.all()) {
    expect(
      await corner.evaluate((el) => [
        (el as HTMLElement).offsetWidth,
        (el as HTMLElement).offsetHeight,
      ]),
    ).toEqual([24, 24]);
    const at = await corner.boundingBox();
    if (!at) throw new Error("no corner");
    const cx = at.x + at.width / 2;
    const cy = at.y + at.height / 2;
    const sx = Math.sign(cx - middle.x);
    const sy = Math.sign(cy - middle.y);
    // Outward, 20px from the corner's middle, the corner answers.
    for (const [dx, dy] of [
      [20 * sx, 0],
      [0, 20 * sy],
      [20 * sx, 20 * sy],
    ]) {
      expect(await hitAt(page, cx + dx, cy + dy), `corner ${sx},${sy} out ${dx},${dy}`).toBe(
        "Resize",
      );
    }
    // Inward, past the corner's own drawn box, the layer still answers: a drag there moves it.
    expect(await hitAt(page, cx - 14 * sx, cy - 14 * sy), `corner ${sx},${sy} in`).toBe(layerName);
  }
});

test("Size guide takes a thumb from above, and the Size row stays put", async ({ page }) => {
  await page.goto(await firstPiece(page));
  const link = page.locator("main").getByRole("link", { name: "Size guide" });
  await interactive(page, "main button");
  await link.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const at = await link.boundingBox();
  if (!at) throw new Error("no Size guide link");
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  const hit = (dy: number) =>
    page.evaluate(
      ([px, py]) => document.elementFromPoint(px, py)?.closest("a")?.textContent?.trim() ?? "",
      [x, y + dy] as const,
    );
  expect(await hit(-20)).toBe("Size guide");
  expect(await hit(0)).toBe("Size guide");
  // The size chips sit 8px below, so the pad only grows upward.
  expect(await hit(20)).not.toBe("Size guide");
  // The row is as tall as the "Size" label: the link didn't grow it.
  const row = await link.evaluate((el) => {
    const parent = el.parentElement as HTMLElement;
    return {
      row: parent.getBoundingClientRect().height,
      label: (parent.firstElementChild as HTMLElement).getBoundingClientRect().height,
    };
  });
  expect(row.row).toBe(row.label);
});

test("fields use the body face, so digits read clearly", async ({ page }) => {
  await page.goto("/login");
  await interactive(page, "form");
  const face = await page
    .locator('input[type="email"]')
    .evaluate((el) => getComputedStyle(el).fontFamily);
  expect(face).toMatch(/^"?Outfit/);
});

test.describe("signed in", () => {
  writesData();

  test("the gallery, bag, checkout, orders, store and your page have no small targets", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await signUp(page, "taps");
    const title = `Tap Tee ${Date.now()}`;
    await publishTee(page, title);
    await page.getByRole("link", { name: title }).click();
    await page.getByRole("button", { name: "L", exact: true }).click();
    await page.getByRole("button", { name: /add to (cart|bag)/i }).click();
    await page.waitForURL("**/cart");
    for (const path of [
      "/cart",
      "/checkout",
      "/gallery",
      "/orders",
      "/store",
      "/me",
      "/studio?open=editor",
    ]) {
      await page.goto(path);
      if (path.startsWith("/studio")) await interactive(page, '[role="button"][aria-label="Turn"]');
      else await interactive(page, "main");
      const { small, scrollWidth } = await offenders(page, path);
      expect(small, path).toEqual([]);
      expect(scrollWidth, path).toBe(390);
      // Every text field reads in the body face, unless it is deliberately set as a heading.
      const displayFields = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLInputElement>("input, textarea")]
          .filter((el) => !["hidden", "checkbox", "radio", "range", "color", "file"].includes(el.type))
          .filter((el) => el.getClientRects().length > 0 && !el.classList.contains("font-display"))
          .filter((el) => !/^"?Outfit/.test(getComputedStyle(el).fontFamily))
          .map((el) => el.getAttribute("aria-label") || el.name || el.placeholder || el.id),
      );
      expect(displayFields, `${path}: fields in the display face`).toEqual([]);
      if (path === "/store") {
        const word = page.getByLabel("A word we never say");
        expect(
          await word.evaluate((el) => getComputedStyle(el).fontFamily),
          "brand words field",
        ).toMatch(/^"?Outfit/);
      }
    }
    expect(await menuOffenders(page), "the menu, signed in").toEqual([]);
  });
});
