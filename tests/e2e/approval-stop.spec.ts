import { expect, test } from "@playwright/test";

test("stopping after forecast approval requires fresh consent even offline", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/factory");
  await page.waitForFunction(
    () => document.documentElement.dataset.offline === "ready",
  );
  await context.setOffline(true);
  const id = (name: string) => page.getByTestId(name);
  await expect(id("packaging-beacon")).toBeVisible({ timeout: 25000 });
  await id("packaging-beacon").click();
  await id("investigate-shortage-btn").click();
  await id("find-alternatives-btn").click();
  await id("explore-futures-btn").click();
  await id("future-select-B").click();
  await id("select-future-btn").click();
  const approve = id("confirm-approve-btn");
  const submit = id("confirm-submit-btn");
  const stop = id("stop-agent-btn");
  await approve.click();
  await expect(submit).toBeEnabled();
  await stop.click();
  await expect(stop).toContainText("Resume");
  await expect(approve).toBeDisabled();
  await expect(submit).toBeDisabled();
  await expect(id("confirm-approval-status")).toContainText("re-approve");
  await stop.click();
  await expect(approve).toBeEnabled();
  await expect(submit).toBeDisabled();
  await page
    .getByRole("navigation")
    .getByText("Factory", { exact: true })
    .click();
  await expect(id("factory-kpi-bar")).toContainText("₹2,00,000");
  await page.reload();
  await expect(id("factory-kpi-bar")).toContainText("₹2,00,000");
  await expect(id("factory-kpi-bar")).toContainText("0 / 100");
  expect(errors).toEqual([]);
});
