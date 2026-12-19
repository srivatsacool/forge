import { expect, test, type Page } from "@playwright/test";

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

async function openScenario(page: Page, label: string) {
  await page.getByRole("button", { name: /simulation status/i }).click();
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/factory$/);
}

async function spaNavigate(page: Page, path: string) {
  await page.evaluate((p) => {
    window.history.pushState({}, "", p);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

const sheet = (page: Page) => page.getByTestId("decisions-review-sheet");
const row = (page: Page, id: string) => page.getByTestId(`decision-row-${id}`);

test("portrait Decisions keeps the third map pin and late-arrival text visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/decisions/film");
  const pin = page.getByTestId("decision-map-pin-polytrail");
  await expect(pin).toBeInViewport();
  await pin.click();
  await expect(row(page, "polytrail")).toHaveAttribute("aria-checked", "true");
  const timeline = page.getByTestId("coverage-timeline");
  const arrival = timeline.getByText("Late arrival", { exact: true });
  await arrival.scrollIntoViewIfNeeded();
  await expect(arrival).toBeInViewport({ ratio: 1 });
  const bounds = await timeline.boundingBox();
  const label = await arrival.boundingBox();
  expect(label!.x).toBeGreaterThanOrEqual(bounds!.x);
  expect(label!.x + label!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
});

test.describe("Step 4 Decisions (WebGL)", () => {
  test("Supply Map to Decisions on one canvas, row switching and Hold -> Approve -> Submit", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto("/supply-map");
    await expect(page.getByTestId("find-alternatives-btn")).toBeVisible({
      timeout: 25000,
    });
    const canvas = await page.locator("canvas").elementHandle();

    await page.getByRole("button", { name: "Find alternatives" }).click();
    await expect(page).toHaveURL(/\/decisions\/film$/);
    await expect(page.locator("canvas")).toHaveCount(1);
    expect(await canvas?.evaluate((c) => c.isConnected)).toBe(true);

    const s = sheet(page);
    await expect(s).toBeVisible();
    await expect(s.getByRole("heading", { level: 1 })).toHaveText(
      "Choose a supplier",
    );
    await expect(page.getByTestId("decisions-status-pill")).toHaveText(
      "Awaiting review",
    );
    await expect(page.getByTestId("decisions-subtitle")).toContainText(
      "Packaging film / 3 × 100 m rolls",
    );

    await expect(row(page, "flexora")).toContainText("Flexora");
    await expect(row(page, "flexora")).toContainText("₹3,600");
    await expect(row(page, "flexora")).toContainText("4 days");
    await expect(row(page, "flexora")).toContainText("High risk");
    await expect(row(page, "wrapnest")).toContainText("₹3,750");
    await expect(row(page, "wrapnest")).toContainText("2 days");
    await expect(row(page, "wrapnest")).toContainText("Recommended");
    await expect(row(page, "polytrail")).toContainText("₹3,150");
    await expect(row(page, "polytrail")).toContainText("4 days");
    await expect(row(page, "polytrail")).toContainText("Too late");

    const analysis = page.getByTestId("decisions-analysis-text");
    await expect(analysis).toContainText(
      "WrapNest costs ₹150 more than Flexora and arrives as stock runs out.",
    );

    // Invalid choices change the analysis but never enable approval/submission.
    await row(page, "flexora").click();
    await expect(row(page, "flexora")).toHaveAttribute("aria-checked", "true");
    const before = await analysis.innerText();
    await row(page, "polytrail").click();
    await expect(row(page, "polytrail")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(analysis).not.toHaveText(before);
    await expect(page.getByTestId("coverage-timeline")).toBeVisible();

    await page.getByTestId("open-confirm-sheet-btn").click();
    await expect(page.getByTestId("confirm-submit-btn")).toBeDisabled();
    await page
      .getByRole("button", { name: /back|close/i })
      .first()
      .click();
    await expect(s.getByRole("heading", { level: 1 })).toHaveText(
      "Choose a supplier",
    );

    // Recommended path.
    await row(page, "wrapnest").click();
    await expect(row(page, "wrapnest")).toHaveAttribute("aria-checked", "true");
    await expect(analysis).toContainText(
      "WrapNest costs ₹150 more than Flexora",
    );

    await page.getByTestId("hold-order-btn").click();
    await expect(page.getByTestId("decisions-status-pill")).toHaveText("Held");

    await page.getByTestId("open-confirm-sheet-btn").click();
    await expect(s.getByRole("heading", { level: 1 })).toHaveText(
      "Review & confirm order",
    );
    const kpi = page.getByTestId("factory-kpi-bar");
    await page.getByTestId("confirm-approve-btn").click();
    await expect(page.getByTestId("confirm-approval-status")).toContainText(
      "08:35",
    );
    await expect(page.getByTestId("confirm-approve-btn")).toContainText(
      "Approved",
    );
    const submit = page.getByTestId("confirm-submit-btn");
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(submit).toBeDisabled();
    await expect(submit).toContainText("Order submitted");
    await expect(page.getByTestId("decisions-status-pill")).not.toHaveText(
      "Held",
    );
    await spaNavigate(page, "/factory");
    await expect(kpi).toContainText("1,96,250");
    expect(errors).toEqual([]);
  });

  test("rejects with a reason, then reviews the Steel +22% spike", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto("/decisions/film");
    await expect(sheet(page)).toBeVisible({ timeout: 25000 });

    await page.getByTestId("open-confirm-sheet-btn").click();
    await page.getByTestId("toggle-reject-btn").click();
    const confirmReject = page.getByTestId("confirm-reject-btn");
    await page.getByTestId("reject-reason-input").fill("   ");
    await confirmReject.click();
    await expect(page.getByTestId("decisions-status-pill")).not.toHaveText(
      "Rejected",
    );
    await page
      .getByTestId("reject-reason-input")
      .fill("Quality audit pending on WrapNest");
    await confirmReject.click();
    await expect(page.getByTestId("decisions-status-pill")).toHaveText(
      "Rejected",
    );

    await openScenario(page, "Steel shock (+22%)");
    await spaNavigate(page, "/decisions/steel");
    await expect(page.locator("canvas")).toHaveCount(1);
    await expect(sheet(page)).toContainText("AlloyBridge");
    await expect(sheet(page)).toContainText("FerroPeak");
    await expect(sheet(page)).toContainText("₹4,200");
    await expect(sheet(page)).toContainText("+22%");
    await expect(page.getByTestId("decisions-status-pill")).toHaveText(
      /review/i,
    );
    expect(errors).toEqual([]);
  });

  test("gasket duplicate prevention, paint unit verification and unmanaged motor kit", async ({
    page,
  }) => {
    const errors = trackErrors(page);
    await page.goto("/decisions/film");
    await expect(sheet(page)).toBeVisible({ timeout: 25000 });

    await openScenario(page, "Duplicate gasket PO");
    await spaNavigate(page, "/decisions/gasket");
    const banner = page.getByTestId("gasket-monitor-banner");
    await expect(banner).toContainText("po-manual");
    await expect(banner).toContainText("₹4,800");
    await expect(banner).toContainText("No duplicate order needed");
    await expect(
      page.getByRole("button", { name: /submit order/i }),
    ).toHaveCount(0);

    await openScenario(page, "Paint unit ambiguity");
    await spaNavigate(page, "/decisions/paint");
    const box = page.getByTestId("paint-clarify-box");
    await expect(box).toBeVisible();
    await expect(page.locator('[data-testid^="decision-row-"]')).toHaveCount(0);
    await box.getByRole("radio", { name: /40 L/ }).check();
    await page.getByTestId("paint-resolve-btn").click();
    await expect(box).toBeVisible();
    await page
      .getByTestId("paint-verify-reason")
      .fill("Receiving slip shows 40 x 1 L cans");
    await page.getByTestId("paint-resolve-btn").click();
    await expect(page.getByTestId("decisions-feedback")).toBeVisible();
    await expect(box).toHaveCount(0);
    await expect(page.locator('[data-testid^="decision-row-"]')).toHaveCount(3);

    await spaNavigate(page, "/decisions/motor");
    const unmanaged = page.getByTestId("decisions-unmanaged-box");
    await expect(unmanaged).toContainText("100-unit internal kit covered");
    await expect(unmanaged).toContainText("No external vendor quotes");
    await expect(page.locator('[data-testid^="decision-row-"]')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe("Step 4 Decisions (non-WebGL fallback)", () => {
  test.use({ serviceWorkers: "block" });

  test("renders the interactive review sheet without errors", async ({
    page,
  }) => {
    const errors = trackErrors(page);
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
    await page.goto("/decisions/film");
    await expect(
      page.getByRole("main", { name: "Supplier decisions view" }),
    ).toBeVisible({
      timeout: 25000,
    });
    await expect(sheet(page)).toBeVisible();
    await expect(row(page, "wrapnest")).toContainText("Recommended");
    await row(page, "polytrail").click();
    await expect(row(page, "polytrail")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await row(page, "wrapnest").click();
    await expect(page.getByTestId("open-confirm-sheet-btn")).toBeEnabled();
    expect(errors).toEqual([]);
  });
});
