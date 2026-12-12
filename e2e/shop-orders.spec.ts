import { createHmac } from "node:crypto";
import { ADDRESS, expect, needsGate, publishTee, signInAsShop, signUp, test, writesData } from "./fixtures";

/** The preview server's Printful webhook secret, from playwright.config.ts. */
const PRINTFUL_SECRET = "printful-e2e";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

type Page = Parameters<Parameters<typeof test>[2]>[0]["page"];
type Request = Parameters<Parameters<typeof test>[2]>[0]["request"];

/** Signs up a buyer who buys a tee in sandbox. Every server answer is kept so the full order id can be read back. */
async function buyTee(page: Page, who: string, name: string): Promise<{ orderId: string; prefix: string }> {
  const answers: string[] = [];
  page.on("response", (response) => {
    if (response.url().includes("_serverFn")) {
      void response.text().then(
        (text) => answers.push(text),
        () => undefined,
      );
    }
  });
  await signUp(page, who);
  const title = `${name} ${Date.now()}`;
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
  await page.getByRole("button", { name: "Place test order" }).click();
  const draft = page.getByText(/is waiting\. Confirm/);
  await expect(draft).toBeVisible();
  const prefix = (/Order ([0-9A-F]{8})/.exec((await draft.textContent()) ?? "")?.[1] ?? "").toLowerCase();
  await page.getByRole("button", { name: "Confirm test payment" }).click();
  await page.waitForURL("**/orders");
  const orderId = answers
    .flatMap((text) => text.match(UUID) ?? [])
    .find((id) => id.startsWith(prefix));
  expect(orderId, "the order id came back from checkout").toBeTruthy();
  return { orderId: orderId ?? "", prefix };
}

/** Posts a Printful notice signed with the preview's secret. */
async function postPrintful(request: Request, event: Record<string, unknown>) {
  const body = JSON.stringify(event);
  const signature = createHmac("sha256", Buffer.from(PRINTFUL_SECRET, "utf8"))
    .update(body, "utf8")
    .digest("hex");
  const notice = await request.post("/api/webhooks/printful", {
    data: body,
    headers: { "x-pf-webhook-signature": signature, "content-type": "application/json" },
  });
  expect(notice.status()).toBe(200);
}

test.describe("a paid order that fails at the printer", () => {
  writesData();
  needsGate();

  test("lands on the shop's rail, and the buyer only sees a plain note", async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const { orderId, prefix } = await buyTee(page, "dee", "Jam Tee");

    // Printful takes it, then says it failed.
    await postPrintful(request, {
      type: "order_failed",
      occurred_at: new Date().toISOString(),
      data: { order: { id: `pf-${prefix}`, external_id: orderId, status: "failed" } },
    });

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

test.describe("a paid order Printful holds", () => {
  writesData();
  needsGate();

  test("hangs on the shop's rail with Printful's words, and the buyer only reads that it is paused", async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const { orderId, prefix } = await buyTee(page, "hal", "Hold Tee");
    const reason = "The stitch file needs your OK before it is made.";
    const order = { id: `pf-${prefix}`, external_id: orderId, status: "onhold" };
    await postPrintful(request, {
      type: "order_put_hold_approval",
      occurred_at: new Date().toISOString(),
      data: {
        reason,
        approval_files: [{ confirm_hash: "h", approval_sheet: "https://www.printful.com/dashboard/approval-sheets/1" }],
        order,
      },
    });

    // The buyer reads a plain note: not Printful's words, not its status word, and nothing to press.
    await page.reload();
    await expect(page.getByText(/Printful paused this one/)).toBeVisible();
    await expect(page.getByText(reason)).toHaveCount(0);
    await expect(page.getByText(/onhold/i)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /retry|print again/i })).toHaveCount(0);

    const shop = await browser.newContext();
    const boss = await shop.newPage();
    await signInAsShop(boss);
    await boss.goto("/shop-orders");
    const ticket = boss.getByRole("article", { name: new RegExp(`Order ${prefix.toUpperCase()}`) });
    await expect(ticket.getByText("Held at Printful")).toBeVisible();
    await expect(ticket.getByText(reason)).toBeVisible();
    await expect(ticket.getByRole("link", { name: "Open approval sheet" })).toBeVisible();
    await expect(ticket.getByRole("button", { name: "Send to print again" })).toHaveCount(0);

    // Printful lets it go: the ticket comes off.
    await postPrintful(request, {
      type: "order_remove_hold",
      occurred_at: new Date(Date.now() + 1000).toISOString(),
      data: { reason: "Approved", order: { ...order, status: "pending" } },
    });
    await boss.getByRole("button", { name: "Check again" }).click();
    await expect(ticket).toHaveCount(0, { timeout: 10_000 });
    await shop.close();
  });
});
