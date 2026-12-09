import { createHmac } from "node:crypto";
import type { Page } from "@playwright/test";
import { ADDRESS, expect, publishTee, signUp, test, writesData } from "./fixtures";

/** The preview server's Printful webhook secret, from playwright.config.ts. */
const PRINTFUL_SECRET = "printful-e2e";
const SHOP_EMAIL = "shop-e2e@example.com";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * Signs in as the one shop account the preview server knows, making it the first time.
 * Both screen sizes and any retry share the server, so the account may already exist.
 */
async function signInAsShop(page: Page): Promise<void> {
  const origin = new URL(test.info().project.use.baseURL ?? "http://127.0.0.1:8081").origin;
  const headers = { origin, "content-type": "application/json" };
  const account = { email: SHOP_EMAIL, password: "correct horse battery" };
  await expect(async () => {
    const made = await page.request.post("/api/auth/sign-up/email", {
      headers,
      data: { ...account, name: "shop" },
    });
    if (made.ok()) return;
    const back = await page.request.post("/api/auth/sign-in/email", { headers, data: account });
    expect(back.ok(), `sign-in answered ${back.status()}`).toBe(true);
  }).toPass({ timeout: 50_000, intervals: [3000] });
}

test.describe("a paid order that fails at the printer", () => {
  writesData();

  test("lands on the shop's rail, and the buyer only sees a plain note", async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    // The buyer buys a tee in sandbox. Every server answer is kept so the full order id can be read back.
    const answers: string[] = [];
    page.on("response", (response) => {
      if (response.url().includes("_serverFn")) {
        void response.text().then(
          (text) => answers.push(text),
          () => undefined,
        );
      }
    });
    await signUp(page, "dee");
    const title = `Jam Tee ${Date.now()}`;
    await publishTee(page, title);
    await page.getByRole("link", { name: title }).click();
    await page.getByRole("button", { name: "L", exact: true }).click();
    await page.getByRole("button", { name: /add to (cart|bag)/i }).click();
    await page.waitForURL("**/cart");
    await page.getByRole("link", { name: "Checkout", exact: true }).click();
    for (const [label, value] of Object.entries(ADDRESS)) {
      await page.getByLabel(label, { exact: true }).fill(value);
    }
    await page.getByRole("button", { name: "Shipping rates" }).click();
    await expect(page.getByText("Standard (sandbox)")).toBeVisible();
    await page.getByRole("button", { name: "Place order" }).click();
    const draft = page.getByText(/is a draft for/);
    await expect(draft).toBeVisible();
    const prefix = /Order ([0-9a-f]{8})/.exec((await draft.textContent()) ?? "")?.[1] ?? "";
    await page.getByRole("button", { name: "Confirm test payment" }).click();
    await page.waitForURL("**/orders");
    const orderId = answers
      .flatMap((text) => text.match(UUID) ?? [])
      .find((id) => id.startsWith(prefix));
    expect(orderId, "the order id came back from checkout").toBeTruthy();

    // Printful takes it, then says it failed.
    const body = JSON.stringify({
      type: "order_failed",
      occurred_at: new Date().toISOString(),
      data: { order: { id: `pf-${prefix}`, external_id: orderId, status: "failed" } },
    });
    const signature = createHmac("sha256", Buffer.from(PRINTFUL_SECRET, "utf8"))
      .update(body, "utf8")
      .digest("hex");
    const notice = await request.post("/api/webhooks/printful", {
      data: body,
      headers: { "x-pf-webhook-signature": signature, "content-type": "application/json" },
    });
    expect(notice.status()).toBe(200);

    // The buyer reads a plain note, never the printer's own words, and has nothing to press.
    await page.reload();
    await expect(page.getByText(/hit a snag at the printer/)).toBeVisible();
    await expect(page.getByText(/Printful reported/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /retry/i })).toHaveCount(0);
    await page.goto("/shop-orders");
    await expect(page.getByRole("heading", { name: "The print rail" })).toBeVisible();

    // The shop sees the ticket, with who bought it and what Printful said.
    const shop = await browser.newContext();
    const boss = await shop.newPage();
    await signInAsShop(boss);
    await boss.goto("/shop-orders");
    const ticket = boss.getByRole("article", { name: new RegExp(`Order ${prefix.toUpperCase()}`) });
    await expect(ticket).toBeVisible();
    await expect(ticket.getByText("Failed at Printful")).toBeVisible();
    await expect(ticket.getByText(ADDRESS.Email)).toBeVisible();
    await expect(ticket.getByText(/Printful reported it failed after it was sent/)).toBeVisible();
    await expect(ticket.getByRole("button", { name: "Send to print again" })).toHaveCount(0);
    await boss.screenshot({ path: test.info().outputPath("shop-orders.png"), fullPage: true });

    await ticket.getByRole("button", { name: "Mark handled" }).click();
    await boss.getByRole("button", { name: "It's handled" }).click();
    await expect(boss.getByText(/Nothing stuck/)).toBeVisible({ timeout: 10_000 });
    await shop.close();
  });
});
