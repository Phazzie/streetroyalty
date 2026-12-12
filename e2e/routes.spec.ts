import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./fixtures";

/**
 * Every page a visitor can land on, the heading that proves it rendered, and, for a page
 * that is meant to be missing, the status it should answer with.
 */
const ROUTES: [path: string, heading: string, status?: number][] = [
  ["/", "Chey"],
  ["/studio", "Start with what"],
  ["/rack", "The rack"],
  ["/gallery", "Saved pieces"],
  ["/cart", "Cart"],
  ["/orders", "Orders"],
  ["/checkout", "Checkout"],
  ["/login", "Sign in"],
  ["/made", "How it's made"],
  ["/m/nobody-here", "Nobody trades here", 404],
  ["/me", "Your name on the rack"],
  ["/go-live", "Go live"],
  ["/reports", "The report queue"],
  ["/reset-password", "New password"],
  ["/shop-orders", "The print rail"],
];

/** Pages that were taken down. Old links still land somewhere real. */
const MOVED: [from: string, to: string][] = [
  ["/episodes", "/studio"],
  ["/episodes/episode-0", "/studio"],
  ["/patterns", "/studio"],
  ["/say", "/studio"],
  ["/battles", "/rack"],
  ["/lab", "/rack"],
  ["/clash", "/studio"],
  ["/math", "/studio"],
];

for (const [from, to] of MOVED) {
  test(`${from} sends old links to ${to}`, async ({ page }) => {
    const response = await page.goto(from);
    expect(response?.status()).toBeLessThan(400);
    await page.waitForURL((url) => url.pathname === to);
    expect(new URL(page.url()).pathname).toBe(to);
  });
}

for (const [path, heading, status] of ROUTES) {
  test.describe(path, () => {
    // A missing page answers 404 on purpose, and the browser logs that one failed load.
    test.beforeEach(({ watched }) => {
      if (status === 404) watched.allow(/status of 404/);
    });

    test("renders, with nothing in the console", async ({ page }) => {
      const response = await page.goto(path);
      if (status) expect(response?.status()).toBe(status);
      else expect(response?.status()).toBeLessThan(400);
      await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
    });

    test("fits the screen without scrolling sideways", async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, "pixels of sideways scroll").toBeLessThanOrEqual(1);
    });

    test("has no serious accessibility problems", async ({ page }) => {
      // Contrast is measured on the finished page. Mid fade-in, text is see-through on
      // purpose, and on a busy machine the scan can land on such a frame.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading }).first()).toBeVisible();
      // Pages such as the rack fill in after they load. Scan what a visitor ends up
      // seeing, not the empty frame before the data lands.
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        // The "Created with Grok" pill is injected by the platform, not this app.
        .exclude("[data-grok-app-builder]")
        .analyze();
      const serious = results.violations
        .filter((violation) => violation.impact === "serious" || violation.impact === "critical")
        .map(
          (violation) =>
            `${violation.id}: ${violation.nodes.length} × ${violation.nodes[0]?.target.join(" ")}`,
        );
      expect(serious).toEqual([]);
    });
  });
}

test.describe("with JavaScript off", () => {
  test.use({ javaScriptEnabled: false });

  for (const [path, heading] of ROUTES.filter(([route]) => route === "/")) {
    test(`${path} still shows its content`, async ({ page }) => {
      await page.goto(path);
      const title = page.getByRole("heading", { name: heading }).first();
      await expect(title).toBeVisible();
      const opacity = await title.evaluate((element) => getComputedStyle(element).opacity);
      expect(Number(opacity)).toBeGreaterThan(0.9);
    });
  }
});
