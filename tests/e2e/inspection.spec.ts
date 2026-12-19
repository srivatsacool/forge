import { expect, test } from "@playwright/test";

test("offline part inspection shares the factory renderer and survives history navigation", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/factory");
  const id = (name: string) => page.getByTestId(name);
  await expect(id("packaging-beacon")).toBeVisible({ timeout: 25000 });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  const canvas = await page.locator("canvas").elementHandle();
  await id("inspect-station-btn").click();
  await expect(page).toHaveURL(/component\/film$/);
  await expect(page.locator("canvas")).toHaveCount(1);
  expect(await canvas?.evaluate((c) => c.isConnected)).toBe(true);
  await expect(id("material-onhand")).toHaveText("160 m");
  await expect(id("component-inspector")).toContainText("240 m");
  await expect(id("agent-recommendation")).toContainText("3 rolls");
  await id("explode-slider").focus();
  await page.keyboard.press("Home");
  await expect(id("explode-slider")).toHaveValue("0");
  await page.keyboard.press("End");
  await expect(id("explode-slider")).toHaveValue("1");
  await id("part-label-bearing").click();
  await expect(id("material-onhand")).toHaveText("200 pc");
  await page.goBack();
  await expect(id("material-onhand")).toHaveText("160 m");
  await page.reload();
  await expect(id("material-onhand")).toHaveText("160 m");
  await id("camera-zoom-in").click();
  await id("camera-home").click();
  await id("back-to-factory-btn").click();
  await expect(page).toHaveURL(/\/factory$/);
  expect(errors).toEqual([]);
});

test("automation comparison at the opening uses separate funds", async ({
  page,
}) => {
  await page.goto("/factory");
  await page.getByTestId("operator-tools-btn").click();
  await page.getByRole("button", { name: "Shift summary" }).click();
  await page.getByRole("button", { name: "Compare with automation" }).click();
  const table = page.getByRole("table", {
    name: "Buyer and autonomous outcomes",
  });
  await expect(table.getByRole("row", { name: /^Spend/ })).toContainText(
    "₹0₹3,750",
  );
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("factory-kpi-bar")).toContainText("₹2,00,000");
});
