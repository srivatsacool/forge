import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const REF_MAP = "D:/Brain/07_Research/FORGE-Orca/references/03-supply-map.png";
const OUT_DIR = path.join(ROOT, "reports/frontend/art");
const BASE_URL = "http://127.0.0.1:5173";

async function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function startDevServer() {
  try {
    const res = await fetch(BASE_URL);
    if (res.ok) return { proc: null, reused: true };
  } catch {
    // start fresh
  }
  const proc = spawn("pnpm.cmd", ["dev"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
  });
  await waitForServer(BASE_URL);
  return { proc, reused: false };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const { proc, reused } = await startDevServer();
  console.log(reused ? "Reused existing pnpm dev server" : "Started pnpm dev server");

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1672, height: 941 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(String(err));
    });
    page.on("requestfailed", (req) => {
      if (req.failure()?.errorText !== "net::ERR_ABORTED") {
        failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`);
      }
    });

    // 1. Start at Component view (/factory/component/film), tag single WebGL canvas, click Investigate shortage ->
    console.log("Opening /factory/component/film...");
    await page.goto(`${BASE_URL}/factory/component/film`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector('[data-testid="investigate-shortage-btn"]', { timeout: 30000 });
    await page.waitForTimeout(1600);
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (c) c.setAttribute("data-renderer-token", "single-gl");
    });

    console.log("Navigating from Component CTA to /supply-map...");
    await page.locator('[data-testid="investigate-shortage-btn"]').click();
    await page.waitForURL("**/supply-map**", { timeout: 8000 });
    await page.waitForSelector('[data-testid="risk-intelligence-panel"]', { timeout: 10000 });
    await page.waitForSelector('[data-testid="depot-label-flexora"]', { timeout: 10000 });
    await page.waitForTimeout(2200);

    const sameCanvasFromComponent = await page.evaluate(
      () => document.querySelector("canvas")?.getAttribute("data-renderer-token") === "single-gl",
    );

    const perf1672 = await page.evaluate(() => window.__FORGE_PERF__);
    const clock1672 = (await page.locator(".forge-clock").innerText()).trim();
    const initialSupplier = (
      await page.locator('[data-testid="risk-supplier-name"]').innerText()
    ).trim();
    const initialHeadline = (
      await page.locator('[data-testid="risk-headline"]').innerText()
    ).trim();

    // Capture canonical 1672x941 at frozen Day 1 · 08:05
    console.log("Capturing 03-supply-map at 1672x941...");
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-1672x941.png"),
      fullPage: false,
    });

    // Capture 1920x1080
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(1800);
    const perf1920 = await page.evaluate(() => window.__FORGE_PERF__);
    const clock1920 = (await page.locator(".forge-clock").innerText()).trim();
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-1920x1080.png"),
      fullPage: false,
    });

    // Capture 1366x768 & verify Risk panel does not overlap + zoom button
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(1400);
    const clock1366 = (await page.locator(".forge-clock").innerText()).trim();
    const panel1366 = await page.locator('[data-testid="risk-intelligence-panel"]').boundingBox();
    const zoomIn1366 = await page.locator('[data-testid="camera-zoom-in"]').boundingBox();
    const no1366ZoomOverlap = Boolean(
      panel1366 && zoomIn1366 && panel1366.y + panel1366.height <= zoomIn1366.y + 1,
    );
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-1366x768.png"),
      fullPage: false,
    });

    // Capture narrow desktop 1024x768 & phone 390x844
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(1100);
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-1024x768.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1100);
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-390x844.png"),
      fullPage: false,
    });

    // Restore 1672x941 for deep interaction tests
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.waitForTimeout(1000);

    // 2. Test clicking WrapNest & PolyTrail pins
    console.log("Testing WrapNest & PolyTrail pin selection...");
    await page.locator('[data-testid="depot-label-wrapnest"]').click();
    await page.waitForTimeout(300);
    const wrapNestName = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();
    const wrapNestBadge = (await page.locator('[data-testid="risk-level-badge"]').innerText()).trim();

    await page.locator('[data-testid="depot-label-polytrail"]').click();
    await page.waitForTimeout(300);
    const polyTrailName = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();
    const polyTrailBadge = (await page.locator('[data-testid="risk-level-badge"]').innerText()).trim();

    // 3. Test All 15 filter -> verify 15 distinct selectable supplier pins!
    console.log("Testing All 15 depots filter...");
    await page.locator('[data-testid="filter-all-15"]').click();
    await page.waitForTimeout(600);
    const allSupplierPins = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll('[data-testid^="depot-label-"]'));
      return els.map((el) => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute("data-testid"),
          x: Math.round(r.x),
          y: Math.round(r.y),
        };
      });
    });
    const uniquePositions = new Set(allSupplierPins.map((p) => `${Math.round(p.x / 8)},${Math.round(p.y / 8)}`)).size;

    // Select a non-film supplier (AxisMotion) while in All 15 mode
    await page.locator('[data-testid="depot-label-axismotion"]').click();
    await page.waitForTimeout(300);
    const axisSelectedName = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();

    // Capture All 15 proof screenshot
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-all15.png"),
      fullPage: false,
    });

    // Switch back to 3 active & select Flexora
    await page.locator('[data-testid="filter-3-depots"]').click();
    await page.waitForTimeout(400);
    await page.locator('[data-testid="depot-label-flexora"]').click();
    await page.waitForTimeout(300);

    // 4. Verify Find alternatives -> navigates to /decisions/film, then Back restores Supply Map!
    console.log("Testing Find alternatives -> /decisions/film & Back...");
    await page.locator('[data-testid="find-alternatives-btn"]').click();
    await page.waitForURL("**/decisions/film", { timeout: 6000 });
    const decisionsUrl = page.url();
    await page.goBack({ waitUntil: "domcontentloaded" });
    await page.waitForURL("**/supply-map**", { timeout: 6000 });
    await page.waitForSelector('[data-testid="risk-intelligence-panel"]', { timeout: 10000 });
    await page.waitForTimeout(600);

    // Verify Reload preserves route cleanly
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="risk-intelligence-panel"]', { timeout: 15000 });
    await page.waitForTimeout(1000);
    const afterReloadSupplier = (
      await page.locator('[data-testid="risk-supplier-name"]').innerText()
    ).trim();

    // 5. Weather flood before/after test via real Operator Tools -> Inject event -> Bridge closure: Open
    console.log("Testing weather flood clear via Operator Inject drawer...");
    const bridgeBadgeBefore = await page.locator('[data-testid="bridge-hazard-badge"]').count();
    await page.locator('[data-testid="operator-tools-btn"]').click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Inject event" }).click();
    await page.waitForTimeout(300);
    await page.locator("select").first().selectOption("weather");
    await page.waitForTimeout(200);
    await page.locator('select[name="yes"]').selectOption("no");
    await page.getByRole("button", { name: "Preview event" }).click();
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "Apply event" }).click();
    await page.waitForTimeout(600);
    // Close operator drawer
    await page.keyboard.press("Escape");
    await page.waitForTimeout(700);

    const bridgeBadgeAfter = await page.locator('[data-testid="bridge-hazard-badge"]').count();
    const flexoraHeadlineAfterClear = (
      await page.locator('[data-testid="risk-headline"]').innerText()
    ).trim();
    const flexoraBadgeAfterClear = (
      await page.locator('[data-testid="risk-level-badge"]').innerText()
    ).trim();

    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-clear-weather.png"),
      fullPage: false,
    });

    // 6. Test Offline navigation (zero network requests needed after load)
    console.log("Testing offline navigation...");
    await context.setOffline(true);
    await page.locator('[data-testid="depot-label-wrapnest"]').click();
    await page.waitForTimeout(250);
    const offlineSelected = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();
    await page.getByRole("button", { name: "Factory", exact: true }).click();
    await page.waitForURL("**/factory", { timeout: 6000 });
    await page.waitForTimeout(400);
    await page.getByRole("button", { name: "Supply map", exact: true }).click();
    await page.waitForURL("**/supply-map**", { timeout: 6000 });
    await page.waitForTimeout(400);
    await context.setOffline(false);

    // 8. Test Reduced Motion
    console.log("Testing reduced motion...");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="risk-intelligence-panel"]', { timeout: 15000 });
    await page.waitForTimeout(800);
    const reducedMotionLoaded = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();

    // 9. Craft Anything same-size pixel compare vs 03-supply-map.png
    const craftPayload = JSON.stringify({
      before: { path: REF_MAP },
      after: { path: path.join(OUT_DIR, "03-supply-map-1672x941.png") },
      common_area: true,
      tolerance: 16,
    });
    let craftCompare = null;
    try {
      const out = execFileSync(
        "C:/Program Files/Craft Anything/craft-anything-cli.exe",
        ["web-pixels-compare", "--json", "-"],
        { input: craftPayload, encoding: "utf8" },
      );
      craftCompare = JSON.parse(out);
      await fs.writeFile(
        path.join(OUT_DIR, "compare-03-supply-map.json"),
        JSON.stringify(craftCompare, null, 2),
      );
    } catch (err) {
      craftCompare = { error: String(err) };
    }

    const report = {
      capturedAt: new Date().toISOString(),
      clocks: { clock1672, clock1920, clock1366 },
      sameCanvasFromComponent,
      no1366ZoomOverlap,
      perf1672,
      perf1920,
      selection: {
        initialSupplier,
        initialHeadline,
        wrapNestName,
        wrapNestBadge,
        polyTrailName,
        polyTrailBadge,
        all15Count: allSupplierPins.length,
        all15UniquePositions: uniquePositions,
        axisSelectedName,
        decisionsUrl,
        afterReloadSupplier,
      },
      weatherInjection: {
        bridgeBadgeBefore,
        bridgeBadgeAfter,
        flexoraHeadlineAfterClear,
        flexoraBadgeAfterClear,
      },
      offlineSelected,
      reducedMotionLoaded,
      craftCompare,
      consoleErrors,
      pageErrors,
      failedRequests,
    };

    await fs.writeFile(
      path.join(OUT_DIR, "verification-03-supply-map.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
    if (proc && !reused) {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
      } catch {
        // already exited
      }
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
