import { expect, interactive, test } from "./fixtures";

/** The rack search with no AI key: it still answers, from the words typed. */
test("the rack search answers from the words typed when there is no key", async ({ page }) => {
  await page.goto("/rack");
  await interactive(page, "form");
  await page.getByLabel("Search the rack").fill("pink hoodie");
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.getByText("Matched with the words you typed.")).toBeVisible();
});
