import { test, expect } from "@playwright/test";
test("production restores the factory, model library and credits offline", async ({
  page,
  context,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/factory");
  await page.waitForFunction(
    () =>
      !!navigator.serviceWorker.controller &&
      document.documentElement.dataset.offline === "ready",
  );
  await expect(page.getByTestId("packaging-beacon")).toBeVisible({
    timeout: 20000,
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("packaging-beacon")).toBeVisible({
    timeout: 20000,
  });
  await page.getByTestId("layers-btn").click();
  await page.getByRole("button", { name: /3D Credits/i }).click();
  await expect(page.getByRole("dialog")).toContainText(/Polyfork/i);
  expect(errors).toEqual([]);
});
