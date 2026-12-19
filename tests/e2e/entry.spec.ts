import { test, expect } from "@playwright/test";
test("local opening is accessible with no external requests", async ({
  page,
  baseURL,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (r.url().startsWith("http") && !r.url().startsWith(baseURL!))
      errors.push(r.url());
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/factory$/);
  await expect(page.getByText(/08:05/).first()).toBeVisible();
  const inventory = page.getByRole("region", { name: "Inventory inspector" });
  if (await inventory.isVisible()) {
    await page.getByRole("button", { name: "Packaging film" }).click();
    await expect(inventory.getByRole("status")).toContainText("Day 3 · 08:24");
    await page.getByRole("button", { name: "Orange paint" }).click();
    await expect(inventory.getByRole("status")).toContainText("5 shifts");
  }
  expect(errors).toEqual([]);
});
