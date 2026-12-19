import { expect, test } from "@playwright/test";

test.describe("Step 4 Regional Supply Map (WebGL)", () => {
  test("transitions offline from component to supply map on single canvas and survives Back/Forward/reload", async ({
    page,
    context,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });

    await page.goto("/factory/component/film");
    await expect(page.getByTestId("investigate-shortage-btn")).toBeVisible({
      timeout: 25000,
    });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);

    const canvas = await page.locator("canvas").elementHandle();
    await context.setOffline(true);

    await page.getByTestId("investigate-shortage-btn").click();
    await expect(page).toHaveURL(/\/supply-map$/);
    await expect(page.locator("canvas")).toHaveCount(1);
    expect(await canvas?.evaluate((c) => c.isConnected)).toBe(true);

    await expect(page.getByLabel("Simulated factory clock")).toHaveText(
      "Day 1 · 08:05",
    );

    const riskPanel = page.getByTestId("risk-intelligence-panel");
    await expect(riskPanel).toBeVisible();
    await expect(page.getByTestId("risk-supplier-name")).toHaveText("Flexora");
    await expect(page.getByTestId("risk-level-badge")).toHaveText("High risk");
    await expect(page.getByTestId("risk-headline")).toHaveText(
      "Bridge flooded",
    );
    await expect(page.getByTestId("risk-prev-eta")).toHaveText("1 day");
    await expect(page.getByTestId("risk-revised-eta")).toHaveText("4 days");
    await expect(page.getByTestId("risk-stock-cover")).toHaveText("2 days");
    await expect(page.getByTestId("risk-supply-gap")).toHaveText(
      "2-day supply gap",
    );
    await expect(page.getByTestId("bridge-hazard-badge")).toBeVisible();

    // Select WrapNest & PolyTrail via world-anchored depot buttons
    await page.getByTestId("depot-label-wrapnest").click();
    await expect(page.getByTestId("risk-supplier-name")).toHaveText(
      "WrapNest",
    );
    await expect(page.getByTestId("risk-level-badge")).toHaveText("Low risk");
    await expect(page.getByTestId("risk-revised-eta")).toHaveText("2 days");

    await page.getByTestId("depot-label-polytrail").click();
    await expect(page.getByTestId("risk-supplier-name")).toHaveText(
      "PolyTrail",
    );
    await expect(page.getByTestId("risk-level-badge")).toHaveText(
      "Medium risk",
    );
    await expect(page.getByTestId("risk-revised-eta")).toHaveText("4 days");

    // Browser Back -> /factory/component/film, Forward -> /supply-map, Reload offline
    await page.goBack();
    await expect(page).toHaveURL(/\/factory\/component\/film$/);
    await expect(page.getByTestId("material-onhand")).toHaveText("160 m");

    await page.goForward();
    await expect(page).toHaveURL(/\/supply-map$/);
    await expect(riskPanel).toBeVisible();

    await page.reload();
    await expect(page).toHaveURL(/\/supply-map$/);
    await expect(riskPanel).toBeVisible({ timeout: 25000 });
    await expect(page.getByLabel("Simulated factory clock")).toHaveText(
      "Day 1 · 08:05",
    );
    expect(errors).toEqual([]);
  });

  test("toggles All 15 depots, inspects cross-material supplier, and navigates via Find alternatives", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/supply-map");
    await expect(page.getByTestId("depot-label-flexora")).toBeVisible({
      timeout: 25000,
    });

    const depotLabels = page.locator('[data-testid^="depot-label-"]');
    await expect(depotLabels).toHaveCount(3);

    await page.getByTestId("filter-all-15").click();
    await expect(page.getByTestId("filter-all-15")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(depotLabels).toHaveCount(15);

    await page.getByTestId("depot-label-axismotion").click();
    await expect(page.getByTestId("risk-supplier-name")).toHaveText(
      "AxisMotion",
    );
    await expect(page.getByTestId("risk-level-badge")).toHaveText("Low risk");
    await expect(page.getByTestId("risk-revised-eta")).toHaveText("1 day");

    await page.getByTestId("filter-3-depots").click();
    await expect(page.getByTestId("filter-3-depots")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(depotLabels).toHaveCount(3);
    await expect(page.getByTestId("risk-supplier-name")).toHaveText("Flexora");

    await page.getByTestId("find-alternatives-btn").click();
    await expect(page).toHaveURL(/\/decisions\/film$/);
    expect(errors).toEqual([]);
  });

  test("live weather injection updates map route and Risk intelligence dynamically", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/supply-map");
    await expect(page.getByTestId("risk-headline")).toHaveText(
      "Bridge flooded",
      { timeout: 25000 },
    );
    await expect(page.getByTestId("bridge-hazard-badge")).toBeVisible();

    await page.getByTestId("operator-tools-btn").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Inject event" }).click();
    await dialog
      .getByRole("combobox", { name: "Event", exact: true })
      .selectOption("weather");
    await dialog
      .getByRole("combobox", { name: "New state", exact: true })
      .selectOption("no");
    await dialog.getByRole("button", { name: "Preview event" }).click();
    await dialog.getByRole("button", { name: "Apply event" }).click();
    await expect(dialog.getByRole("status")).toContainText(/cleared/i);

    await dialog.getByRole("button", { name: "Close operator tools" }).click();

    await expect(page.getByTestId("risk-headline")).toHaveText(
      "Direct route open",
    );
    await expect(page.getByTestId("risk-revised-eta")).toHaveText("1 day");
    await expect(page.getByTestId("depot-label-flexora")).toContainText("1 day");
    await expect(page.getByTestId("risk-level-badge")).toHaveText(
      "Medium risk",
    );
    await expect(page.getByTestId("risk-intelligence-panel")).toContainText(
      "Recent Flexora deliveries arrived late.",
    );
    await expect(page.getByTestId("bridge-hazard-badge")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("unmanaged material motor renders no invented vendors", async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto("/supply-map?material=motor");
    await expect(page.getByTestId("risk-intelligence-panel")).toBeVisible({
      timeout: 25000,
    });
    await expect(page.getByTestId("risk-level-badge")).toHaveText(
      "Unmanaged kit",
    );
    await expect(page.getByTestId("risk-headline")).toHaveText(
      "Internal kit stocked",
    );
    await expect(page.locator('[data-testid^="depot-label-"]')).toHaveCount(0);
    await expect(page.getByTestId("find-alternatives-btn")).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe("Step 4 Regional Supply Map (Non-WebGL fallback)", () => {
  test.use({ serviceWorkers: "block" });

  test("renders accessible non-WebGL route table with filter and navigation", async ({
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

    await page.goto("/supply-map");
    const fallback = page.getByTestId("non-webgl-supply-map");
    await expect(fallback).toBeVisible();
    await expect(fallback).toContainText("Flexora");
    await expect(fallback).toContainText("WrapNest");
    await expect(fallback).toContainText("PolyTrail");
    await expect(fallback).toContainText("Blocked");

    // Toggle all 15 in non-WebGL table
    await fallback.getByRole("button", { name: "Show all 15" }).click();
    await expect(fallback.locator("tbody tr")).toHaveCount(15);
    await expect(fallback).toContainText("AxisMotion");

    // Select a supplier row
    await fallback.getByRole("button", { name: "WrapNest" }).click();
    await expect(
      fallback.locator('tbody tr[aria-selected="true"]'),
    ).toContainText("WrapNest");

    // Navigate via Find alternatives
    await fallback.getByRole("button", { name: "Find alternatives" }).click();
    await expect(page).toHaveURL(/\/decisions\/film$/);
  });
});
