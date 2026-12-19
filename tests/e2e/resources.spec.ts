import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block" });
test("without WebGL the inventory retains navigation and live counts", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
      value: function (type: string, ...args: unknown[]) {
        return type.includes("webgl")
          ? null
          : Reflect.apply(original, this, [type, ...args]);
      },
    });
  });
  await page.goto("/factory");
  const fallback = page.getByTestId("non-webgl-fallback");
  await expect(fallback).toBeVisible();
  await fallback.getByRole("button", { name: "Packaging film" }).click();
  await expect(page).toHaveURL(/component\/film$/);
  await expect(fallback.getByRole("status")).toContainText("Day 3 · 08:24");
  await expect(page.getByTestId("packaging-beacon")).toHaveCount(0);
  await page.getByTestId("operator-tools-btn").click();
  await page.getByRole("button", { name: "Step to shift end" }).click();
  await expect(fallback).toContainText("20 / 100");
});
test("missing GLB can be retried after the model becomes available", async ({
  page,
}) => {
  let attempts = 0,
    available = false;
  await page.route(
    "**/models/roller-conveyor-run-738ae2.glb",
    async (route) => {
      attempts++;
      if (!available)
        return route.fulfill({ status: 404, body: "Missing model" });
      return route.continue();
    },
  );
  await page.goto("/factory");
  const retry = page.getByRole("button", { name: /^Retry/ }).first();
  await expect(retry).toBeVisible({ timeout: 15000 });
  available = true;
  const before = attempts;
  await retry.click();
  await expect.poll(() => attempts, { timeout: 6000 }).toBeGreaterThan(before);
  await expect(page.getByText(/Failed to load 3D resource/)).toHaveCount(0);
  await expect(page.getByTestId("packaging-beacon")).toBeVisible();
});
