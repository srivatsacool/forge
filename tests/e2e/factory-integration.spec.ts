import { expect, test } from "@playwright/test";
test("factory clock and stop remain independent and persist after reload", async ({
  page,
  context,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("requestfailed", (r) =>
    errors.push(r.url() + " " + r.failure()?.errorText),
  );
  await page.goto("/factory", { waitUntil: "networkidle" });
  await expect(page.getByTestId("packaging-beacon")).toBeVisible({
    timeout: 30000,
  });
  await expect(page.locator("canvas")).toHaveCount(1);
  const clock = page.getByLabel("Simulated factory clock");
  await expect(clock).toContainText("08:05");
  await page.screenshot({ path: testInfo.outputPath("factory.png") });
  await context.setOffline(true);
  await page.getByTestId("stop-agent-btn").click();
  await expect(page.getByTestId("stop-agent-btn")).toContainText("Resume");
  await expect(clock).toContainText("08:05");
  await page.getByRole("button", { name: "Play simulation" }).click();
  await expect(clock).not.toContainText("08:05", { timeout: 10000 });
  await page.getByRole("button", { name: "Pause simulation" }).click();
  await expect(
    page.getByRole("button", { name: "Play simulation" }),
  ).toBeVisible();
  const pausedAt = await clock.innerText();
  await context.setOffline(false);
  await page.reload({ waitUntil: "networkidle" });
  await expect(clock).toHaveText(pausedAt);
  await expect(page.getByTestId("stop-agent-btn")).toContainText("Resume");
  await page.getByTestId("stop-agent-btn").click();
  await expect(page.getByTestId("stop-agent-btn")).toContainText("Stop");
  await expect(clock).toHaveText(pausedAt);
  expect(errors).toEqual([]);
});
