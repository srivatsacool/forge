import { test, expect, type Page } from "@playwright/test";
async function tools(page: Page) {
  await page.keyboard.press("Alt+o");
  const drawer = page.getByRole("dialog", { name: "Operator tools" });
  await expect(drawer).toBeVisible();
}
test("preview, apply, audit, JSON export and sandbox", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/factory", { waitUntil: "networkidle" });
  await context.setOffline(true);
  await tools(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Inject event").click();
  await page.getByLabel("Pump target").fill("125");
  await button("Preview event").click();
  const kpi = page.getByTestId("factory-kpi-bar");
  await expect(kpi).toContainText("100");
  await button("Apply event").click();
  await expect(kpi).toContainText("125");
  await button("Back to operator tools").click();
  await button("Audit timeline").click();
  const download = page.waitForEvent("download");
  await button("Export JSON").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/forge-.*json/);
  const content = await (
    await import("node:fs/promises")
  ).readFile(await file.path(), "utf8");
  expect(JSON.parse(content).run.target).toBe(125);
  await page.getByRole("combobox", { name: "Checkpoint" }).selectOption("2");
  await expect(page.getByRole("dialog")).toContainText("0 / 100");
  await expect(kpi).toContainText("125");
  await button("Branch from checkpoint").click();
  await button("Confirm new sandbox").click();
  await expect(kpi).toContainText("100");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("paint verification, policy and operator recovery", async ({ page }) => {
  await page.goto("/factory", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /simulation status/i }).click();
  await page.getByRole("button", { name: /paint unit ambiguity/i }).click();
  await expect(page.getByTestId("agent-activity-panel")).toContainText(
    "Paint unit unverified",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /operator tools/i }).click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Approvals & orders").click();
  await page.getByRole("combobox", { name: "Verified unit" }).selectOption("L");
  await page
    .getByLabel("Verified by and evidence")
    .fill("Buyer confirmed the litre marking");
  await button("Resolve units").click();
  await expect(page.getByRole("dialog")).toContainText("Chromaforge");
  await button("Back to operator tools").click();
  await button("Spending policy").click();
  await page.getByLabel("Total budget (₹)").fill("175000");
  await button("Save policy").click();
  await expect(page.getByTestId("factory-kpi-bar")).toContainText("1,75,000");
  await button("Back to operator tools").click();
  await page.getByText("Model routing and evidence", { exact: true }).click();
  await page.getByLabel("Simulate reconnect failed").check();
  await expect(page.getByRole("dialog")).toContainText("Connection stale");
  await button("Restore demo services").click();
  await expect(page.getByRole("dialog")).not.toContainText("Connection stale");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("stop-agent-btn")).toContainText(
    "Resume agent",
  );
});
