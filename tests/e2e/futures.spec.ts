import { expect, test, type Page } from "@playwright/test";

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`console.error: ${m.text()}`);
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

async function readPerfZoom(page: Page): Promise<number> {
  return page.evaluate(() => {
    const perf = (
      window as Window & { __FORGE_PERF__?: { cameraZoom?: number } }
    ).__FORGE_PERF__;
    return typeof perf?.cameraZoom === "number" ? perf.cameraZoom : NaN;
  });
}

async function expectBranchMetrics(
  page: Page,
  id: "A" | "B" | "C",
  expected: { cost?: string; shipped: string; delay: string },
) {
  if (expected.cost) {
    await expect(page.getByTestId(`future-cost-${id}`)).toHaveText(
      expected.cost,
    );
  }
  await expect(page.getByTestId(`future-shipped-${id}`)).toHaveText(
    expected.shipped,
  );
  await expect(page.getByTestId(`future-delay-${id}`)).toHaveText(
    expected.delay,
  );
}

async function expectLiveFactoryUntouched(page: Page) {
  await spaNavigate(page, "/factory");
  const kpi = page.getByTestId("factory-kpi-bar");
  await expect(kpi).toBeVisible();
  await expect(kpi).toContainText("0 / 100");
  await expect(kpi).toContainText("₹2,00,000");
}

test.describe("Step 5 Parallel Futures (WebGL)", () => {
  test("navigates from Decisions on one canvas, verifies Day 5/3 metrics, playback, sync, wheel/drag, and back/reload", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await page.goto("/decisions/film");
    await expect(page.getByTestId("explore-futures-btn")).toBeVisible({
      timeout: 25000,
    });
    const canvas = await page.locator("canvas").elementHandle();

    await page.getByTestId("explore-futures-btn").click();
    await expect(page).toHaveURL(/\/futures\/film$/);
    await expect(page.getByTestId("futures-hud")).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(1);
    expect(await canvas?.evaluate((c) => c.isConnected)).toBe(true);

    // Day 5 seeded Film forecast metrics & timeline state.
    await expect(page.getByTestId("futures-subtitle")).toContainText(
      "Packaging film",
    );
    await expect(page.getByTestId("futures-subtitle")).toContainText(
      "Day 5 forecast",
    );
    await expect(page.getByTestId("futures-scrubber")).toHaveValue("100");
    await expect(page.getByTestId("futures-day-5")).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expectBranchMetrics(page, "A", {
      cost: "₹3,150",
      shipped: "60 / 100",
      delay: "2 days",
    });
    await expectBranchMetrics(page, "B", {
      cost: "₹3,750",
      shipped: "100 / 100",
      delay: "None",
    });
    await expectBranchMetrics(page, "C", {
      cost: "₹3,750",
      shipped: "80 / 100",
      delay: "1 day",
    });

    await page.waitForFunction(
      () => {
        const perf = (
          window as Window & {
            __FORGE_PERF__?: { mode?: string; viewports?: number };
          }
        ).__FORGE_PERF__;
        return perf?.mode === "futures" && perf?.viewports === 3;
      },
      undefined,
      { timeout: 10000 },
    );

    // Restart returns to Day 1 · 08:05 baseline.
    await page.getByTestId("futures-restart-btn").click();
    await expect(page.getByTestId("futures-scrubber")).toHaveValue("0");
    await expectBranchMetrics(page, "A", { shipped: "0 / 100", delay: "None" });
    await expectBranchMetrics(page, "B", { shipped: "0 / 100", delay: "None" });
    await expectBranchMetrics(page, "C", { shipped: "0 / 100", delay: "None" });

    // Scrub/jump to Day 3 and verify exact slot outcomes.
    await page.getByTestId("futures-day-3").click();
    await expect(page.getByTestId("futures-day-3")).toHaveAttribute(
      "aria-current",
      "step",
    );
    await expect(page.getByTestId("futures-subtitle")).toContainText(
      "Day 3 forecast",
    );
    await expectBranchMetrics(page, "A", {
      shipped: "40 / 100",
      delay: "1 day",
    });
    await expectBranchMetrics(page, "B", {
      shipped: "60 / 100",
      delay: "None",
    });
    await expectBranchMetrics(page, "C", {
      shipped: "40 / 100",
      delay: "1 day",
    });

    // Playback advances scrubber, then pause freezes it.
    const scrubber = page.getByTestId("futures-scrubber");
    const playBtn = page.getByTestId("futures-play-btn");
    const beforePlay = Number(await scrubber.inputValue());
    await playBtn.click();
    await expect(playBtn).toHaveAttribute("aria-pressed", "true");
    await expect
      .poll(async () => Number(await scrubber.inputValue()), { timeout: 6000 })
      .toBeGreaterThan(beforePlay + 1);
    await playBtn.click();
    await expect(playBtn).toHaveAttribute("aria-pressed", "false");

    // Jump back to Day 5.
    await page.getByTestId("futures-day-5").click();
    await expect(page.getByTestId("futures-scrubber")).toHaveValue("100");
    await expectBranchMetrics(page, "A", {
      shipped: "60 / 100",
      delay: "2 days",
    });
    await expectBranchMetrics(page, "B", {
      shipped: "100 / 100",
      delay: "None",
    });
    await expectBranchMetrics(page, "C", {
      shipped: "80 / 100",
      delay: "1 day",
    });

    // Synced wheel zoom on pane B drives shared cameraZoom (pane 0).
    const syncBtn = page.getByTestId("synced-views-btn");
    await expect(syncBtn).toHaveAttribute("aria-pressed", "true");
    const vpA = page.getByTestId("future-viewport-A");
    const vpB = page.getByTestId("future-viewport-B");
    const boxB = await vpB.boundingBox();
    expect(boxB).not.toBeNull();
    const zoomInitial = await readPerfZoom(page);
    await page.mouse.move(boxB!.x + boxB!.width / 2, boxB!.y + boxB!.height / 2);
    await page.mouse.wheel(0, -240);
    await expect
      .poll(() => readPerfZoom(page), { timeout: 5000 })
      .toBeGreaterThan(zoomInitial);

    // Unsync: wheel zoom on pane B must visibly change pane B without moving pane A's cameraZoom.
    await syncBtn.click();
    await expect(syncBtn).toHaveAttribute("aria-pressed", "false");
    const zoomUnsyncedBefore = await readPerfZoom(page);
    const vpBBeforeUnsynced = await vpB.screenshot();
    await page.mouse.wheel(0, -240);
    await expect
      .poll(async () => !(await vpB.screenshot()).equals(vpBBeforeUnsynced), {
        timeout: 5000,
      })
      .toBe(true);
    await expect(readPerfZoom(page)).resolves.toBe(zoomUnsyncedBefore);

    // Re-sync and drag pane A horizontally; rendered pixels must change.
    await syncBtn.click();
    await expect(syncBtn).toHaveAttribute("aria-pressed", "true");
    const boxA = await vpA.boundingBox();
    expect(boxA).not.toBeNull();
    const beforeDragPng = await vpA.screenshot();
    await page.mouse.move(boxA!.x + boxA!.width * 0.3, boxA!.y + boxA!.height / 2);
    await page.mouse.down();
    await page.mouse.move(boxA!.x + boxA!.width * 0.75, boxA!.y + boxA!.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    await expect
      .poll(async () => !(await vpA.screenshot()).equals(beforeDragPng), {
        timeout: 5000,
      })
      .toBe(true);

    // Browser Back/Forward preserve the single persistent canvas.
    await page.goBack();
    await expect(page).toHaveURL(/\/decisions\/film$/);
    expect(await canvas?.evaluate((c) => c.isConnected)).toBe(true);
    await page.goForward();
    await expect(page).toHaveURL(/\/futures\/film$/);
    await expect(page.getByTestId("futures-hud")).toBeVisible();
    expect(await canvas?.evaluate((c) => c.isConnected)).toBe(true);

    // Hard reload renders cleanly at Day 5 with one canvas.
    await page.reload();
    await expect(page.getByTestId("futures-hud")).toBeVisible({
      timeout: 25000,
    });
    await expect(page.locator("canvas")).toHaveCount(1);
    await expectBranchMetrics(page, "B", {
      cost: "₹3,750",
      shipped: "100 / 100",
      delay: "None",
    });

    expect(errors).toEqual([]);
  });

  test("Branch A (PolyTrail) returns with late-order restriction and zero live spend", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await page.goto("/futures/film");
    await expect(page.getByTestId("future-select-A")).toBeVisible({
      timeout: 25000,
    });
    await page.getByTestId("future-select-A").click();
    await expect(page.getByTestId("future-select-A")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByTestId("select-future-btn").click();

    await expect(page).toHaveURL(/\/decisions\/film$/);
    const confirm = page.getByTestId("confirmation-sheet");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("PolyTrail");
    await expect(confirm).toContainText("₹3,150");
    await expect(confirm).toContainText(/shortage gap/i);

    // Late arrival cannot be submitted or approved without documented exception reason.
    await expect(page.getByTestId("confirm-submit-btn")).toBeDisabled();
    const reasonInput = confirm.getByPlaceholder(/late ETA/i);
    await expect(reasonInput).toBeVisible();
    await page.getByTestId("confirm-approve-btn").click();
    await expect(page.getByTestId("decisions-feedback")).toContainText(
      /documented reason/i,
    );
    await expect(page.getByTestId("confirm-submit-btn")).toBeDisabled();

    await expectLiveFactoryUntouched(page);
    expect(errors).toEqual([]);
  });

  test("Branch B (WrapNest) returns with confirmation sheet and zero live spend", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await page.goto("/futures/film");
    await expect(page.getByTestId("future-select-B")).toBeVisible({
      timeout: 25000,
    });
    await page.getByTestId("future-select-B").click();
    await expect(page.getByTestId("future-select-B")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByTestId("select-future-btn").click();

    await expect(page).toHaveURL(/\/decisions\/film$/);
    const confirm = page.getByTestId("confirmation-sheet");
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText("WrapNest");
    await expect(confirm).toContainText("₹3,750");
    await expect(confirm).toContainText(/0d buffer/i);
    await expect(page.getByTestId("confirm-approve-btn")).toBeEnabled();
    await expect(page.getByTestId("confirm-submit-btn")).toBeDisabled();
    await expect(page.getByTestId("decisions-status-pill")).not.toHaveText(
      /ordered/i,
    );

    await expectLiveFactoryUntouched(page);
    expect(errors).toEqual([]);
  });

  test("Branch C (Wait 24h) sets Waiting status with Day 2 08:05 reassessment in audit and zero spend", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await page.goto("/futures/film");
    await expect(page.getByTestId("future-select-C")).toBeVisible({
      timeout: 25000,
    });
    await page.getByTestId("future-select-C").click();
    await expect(page.getByTestId("future-select-C")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByTestId("select-future-btn").click();

    await expect(page).toHaveURL(/\/decisions\/film$/);
    await expect(page.getByTestId("decisions-status-pill")).toHaveText(
      "Waiting",
    );

    // Confirm scheduled reassessment entry in Audit timeline.
    await page.getByTestId("operator-tools-btn").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: /Audit timeline/i }).click();
    await expect(dialog).toContainText(
      /Waiting 24h before reordering Packaging film/i,
    );
    await expect(dialog).toContainText(/Day 2\s*·\s*08:05/i);
    await page.keyboard.press("Escape");

    await expectLiveFactoryUntouched(page);
    expect(errors).toEqual([]);
  });

  test("blocks invalid comparisons for unverified paint, covered gasket, and unmanaged motor kit", async ({
    page,
  }) => {
    const errors = trackErrors(page);

    await page.goto("/factory");
    await expect(page.getByTestId("packaging-beacon")).toBeVisible({
      timeout: 25000,
    });

    // Paint ambiguity.
    await openScenario(page, "Paint unit ambiguity");
    await spaNavigate(page, "/futures/paint");
    const blocked = page.getByTestId("futures-blocked-card");
    await expect(blocked).toBeVisible();
    await expect(blocked).toContainText(/units are unresolved/i);
    await page.getByTestId("futures-blocked-cta").click();
    await expect(page).toHaveURL(/\/decisions\/paint$/);

    // Duplicate gasket PO (already covered).
    await openScenario(page, "Duplicate gasket PO");
    await spaNavigate(page, "/futures/gasket");
    await expect(blocked).toBeVisible();
    await expect(blocked).toContainText(/already covered/i);
    await page.getByTestId("futures-blocked-cta").click();
    await expect(page).toHaveURL(/\/decisions\/gasket$/);

    // Unmanaged internal kit.
    await spaNavigate(page, "/futures/motor");
    await expect(blocked).toBeVisible();
    await expect(blocked).toContainText(/internal kit/i);
    await page.getByTestId("futures-blocked-cta").click();
    await expect(page).toHaveURL(/\/factory\/component\/motor$/);

    expect(errors).toEqual([]);
  });
});

test.describe("Step 5 Parallel Futures (non-WebGL fallback)", () => {
  test.use({ serviceWorkers: "block" });

  test("renders interactive branch cards, scrubber, and selection without WebGL", async ({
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

    await page.goto("/futures/film");
    const hud = page.getByTestId("futures-hud");
    await expect(hud).toBeVisible({ timeout: 25000 });
    await expect(hud).toHaveClass(/is-nonwebgl/);
    await expect(page.getByTestId("synced-views-btn")).toHaveCount(0);

    await expect(page.getByTestId("future-fallback-A")).toBeVisible();
    await expect(page.getByTestId("future-fallback-B")).toBeVisible();
    await expect(page.getByTestId("future-fallback-C")).toBeVisible();
    await expectBranchMetrics(page, "A", {
      cost: "₹3,150",
      shipped: "60 / 100",
      delay: "2 days",
    });
    await expectBranchMetrics(page, "B", {
      cost: "₹3,750",
      shipped: "100 / 100",
      delay: "None",
    });

    // Interactive card selection and scrubber update fallback bars.
    await page.getByTestId("future-fallback-A").click();
    await expect(page.getByTestId("future-select-A")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await page.getByTestId("futures-day-3").click();
    await expect(page.getByTestId("future-fallback-B")).toContainText(
      "60 / 100",
    );
    await expectBranchMetrics(page, "A", {
      shipped: "40 / 100",
      delay: "1 day",
    });

    await page.getByTestId("futures-day-5").click();
    await expectBranchMetrics(page, "B", {
      shipped: "100 / 100",
      delay: "None",
    });

    await page.getByTestId("select-future-btn").click();
    await expect(page).toHaveURL(/\/decisions\/film$/);
    await expect(page.getByTestId("confirmation-sheet")).toContainText(
      "PolyTrail",
    );

    expect(errors).toEqual([]);
  });
});
