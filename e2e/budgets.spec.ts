import { expect, needsGate, signInAsShop, signUp, test, writesData } from "./fixtures";

test.describe("the AI budgets page", () => {
  writesData();
  needsGate();

  test("lets the shop set someone's daily Claude budget, and turns everyone else away", async ({ page, browser }) => {
    test.setTimeout(120_000);
    const stranger = await (await browser.newContext()).newPage();
    await signUp(stranger, "nosy");
    await stranger.goto("/budgets");
    await expect(stranger.getByText("Only the people who run the shop can see AI budgets.")).toBeVisible();

    await signInAsShop(page);
    await page.goto("/budgets");
    await expect(page.getByRole("heading", { name: "AI budgets" })).toBeVisible();
    const email = `budget-${test.info().project.name}-${Date.now()}@example.com`;
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Dollars a day").fill("10");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("status")).toContainText(`Saved $10.00 a day for ${email}`);
    const row = page.getByRole("listitem").filter({ hasText: email });
    await expect(row).toContainText("$10.00 a day, set here");
    await expect(row).toContainText("No account uses this email yet.");
    await page.screenshot({ path: test.info().outputPath("budgets.png"), fullPage: true });
    await row.getByRole("button", { name: "Remove" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: email })).toHaveCount(0);
  });
});
