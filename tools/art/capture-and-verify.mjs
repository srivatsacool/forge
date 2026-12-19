import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const REF_FACTORY = "D:/Brain/07_Research/FORGE-Orca/references/01-factory.png";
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

    // 1. Capture Contact Sheet (?artsheet=1)
    console.log("Capturing asset contact sheet...");
    await page.goto(`${BASE_URL}/?artsheet=1`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector("canvas", { timeout: 30000 });
    await page.waitForTimeout(3000);
    await page.screenshot({
      path: path.join(OUT_DIR, "contact-sheet.png"),
      fullPage: false,
    });

    // 2. Capture Primary Factory 1672x941 (exact reference size)
    console.log("Capturing 01-factory at 1672x941...");
    await page.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="packaging-beacon"]', { timeout: 30000 });
    await page.waitForTimeout(2400);

    await page.waitForFunction(() => Boolean(window.__FORGE_PERF__), { timeout: 10000 });
    const perf1672 = await page.evaluate(() => window.__FORGE_PERF__);

    // Measure packaging beacon screen position %
    const beaconBox = await page.locator('[data-testid="packaging-beacon"]').boundingBox();
    const beaconCenterXPct = beaconBox
      ? Number((((beaconBox.x + beaconBox.width / 2) / 1672) * 100).toFixed(1))
      : null;

    await page.screenshot({
      path: path.join(OUT_DIR, "01-factory-1672x941.png"),
      fullPage: false,
    });

    // 3. Verify HUD text, accessible meter, operator tools, rewind & interactivity
    const kpiText = await page.locator('[data-testid="factory-kpi-bar"]').innerText();
    const activityText = await page.locator('[data-testid="agent-activity-panel"]').innerText();
    const clockText = await page.locator(".forge-clock").innerText();
    const hasMeter = (await page.locator("meter").count()) > 0;
    const hasReadonlyRange = (await page.locator('input[type="range"][readonly]').count()) > 0;
    const hasOperatorBtn = await page.locator('[data-testid="operator-tools-btn"]').isVisible();

    // Test Operator Tools opens coordinator operator dialog -> close -> Rewind opens audit dialog (no silent reset)
    await page.locator('[data-testid="operator-tools-btn"]').click();
    await page.waitForTimeout(250);
    const operatorDialogOpened = await page.locator("dialog.operator[open]").isVisible().catch(() => false);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    await page.locator('[data-testid="rewind-audit-btn"]').click();
    await page.waitForTimeout(250);
    const auditDialogOpened = await page.locator("dialog.operator[open]").isVisible().catch(() => false);
    const clockAfterRewindClick = await page.locator(".forge-clock").innerText();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);

    // Test Stop agent vs Pause clock independence
    await page.locator('[data-testid="stop-agent-btn"]').click();
    await page.waitForTimeout(250);
    const stopBtnAfterStop = await page.locator('[data-testid="stop-agent-btn"]').innerText();
    await page.locator('[data-testid="play-pause-btn"]').click();
    await page.waitForTimeout(250);
    const playPauseAriaAfterPlay = await page
      .locator('[data-testid="play-pause-btn"]')
      .getAttribute("aria-label");
    // Restore paused + resume agent
    await page.locator('[data-testid="play-pause-btn"]').click();
    await page.locator('[data-testid="stop-agent-btn"]').click();
    await page.waitForTimeout(250);

    // Check camera zoom controls
    const zoomBefore = (await page.evaluate(() => window.__FORGE_PERF__))?.cameraZoom ?? 0;
    await page.locator('[data-testid="camera-zoom-in"]').click();
    await page.waitForTimeout(900);
    const zoomAfterIn = (await page.evaluate(() => window.__FORGE_PERF__))?.cameraZoom ?? 0;
    await page.locator('[data-testid="camera-home"]').click();
    await page.waitForTimeout(900);
    const zoomAfterHome = (await page.evaluate(() => window.__FORGE_PERF__))?.cameraZoom ?? 0;

    // Check Layers & Credits drawer + Escape close
    await page.locator('[data-testid="layers-btn"]').click();
    await page.waitForTimeout(200);
    const layersVisible = await page.getByRole("dialog", { name: /layers/i }).isVisible();
    await page.getByRole("button", { name: /3D Credits/i }).click();
    await page.waitForTimeout(400);
    const creditsVisible = await page.getByRole("dialog", { name: /credits/i }).isVisible();
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const creditsClosedOnEscape = !(await page.getByRole("dialog", { name: /credits/i }).isVisible());

    // Check Packaging beacon click -> flies camera then navigates to /factory/component/film
    await page.locator('[data-testid="packaging-beacon"]').click();
    await page.waitForURL("**/factory/component/film", { timeout: 5000 });
    const beaconNavUrl = page.url();
    const operatorBtnOnSecondary = await page
      .locator('[data-testid="operator-tools-btn"]')
      .isVisible();

    // Return to factory and test Inspect station CTA
    await page.getByRole("button", { name: "Return to Factory", exact: true }).click();
    await page.waitForURL("**/factory", { timeout: 5000 });
    await page.waitForSelector('[data-testid="inspect-station-btn"]');
    await page.waitForTimeout(600);
    await page.locator('[data-testid="inspect-station-btn"]').click();
    await page.waitForURL("**/factory/component/film", { timeout: 5000 });
    const inspectBtnNavUrl = page.url();

    // Capture 1920x1080, 1440x900, and 1366x768 review screenshots
    await page.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="packaging-beacon"]', { timeout: 20000 });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(2200);
    const perf1920 = await page.evaluate(() => window.__FORGE_PERF__);
    await page.screenshot({
      path: path.join(OUT_DIR, "01-factory-1920x1080.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(1400);
    await page.screenshot({
      path: path.join(OUT_DIR, "01-factory-1440x900.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(1400);
    await page.screenshot({
      path: path.join(OUT_DIR, "01-factory-1366x768.png"),
      fullPage: false,
    });

    // 4. Run Craft Anything web-pixels-compare
    let craftCompare = null;
    try {
      const craftExe = "C:\\Program Files\\Craft Anything\\craft-anything-cli.exe";
      const payload = JSON.stringify({
        before: { path: REF_FACTORY },
        after: { path: path.join(OUT_DIR, "01-factory-1672x941.png") },
        common_area: true,
        tolerance: 16,
      });
      const out = execFileSync(craftExe, ["web-pixels-compare", "--json", "-"], {
        input: payload,
        encoding: "utf8",
      });
      craftCompare = JSON.parse(out);
      await fs.writeFile(
        path.join(OUT_DIR, "compare-01-factory.json"),
        JSON.stringify(craftCompare, null, 2),
      );
    } catch (err) {
      craftCompare = { error: String(err) };
    }

    const summary = {
      capturedAt: new Date().toISOString(),
      consoleErrors,
      pageErrors,
      failedRequests,
      perf1672,
      perf1920,
      framingChecks: {
        beaconCenterXPct,
      },
      hudChecks: {
        kpiText: kpiText.replace(/\s+/g, " ").trim(),
        clockText: clockText.trim(),
        clockAfterRewindClick: clockAfterRewindClick.trim(),
        rewindDidNotResetClock: clockAfterRewindClick.trim() === clockText.trim(),
        hasMeter,
        hasReadonlyRange,
        hasOperatorBtn,
        operatorDialogOpened,
        auditDialogOpened,
        operatorBtnOnSecondary,
        activityHasShiftStarted: activityText.includes("Shift started"),
        activityHasFilmLow: activityText.includes("Packaging film low"),
      },
      interactionChecks: {
        stopBtnAfterStop: stopBtnAfterStop.trim(),
        playPauseAriaAfterPlay,
        zoomBefore,
        zoomAfterIn,
        zoomAfterHome,
        zoomWorked: zoomAfterIn > zoomBefore && Math.abs(zoomAfterHome - zoomBefore) < 2,
        layersVisible,
        creditsVisible,
        creditsClosedOnEscape,
        beaconNavUrl,
        inspectBtnNavUrl,
      },
      craftCompareSummary: craftCompare?.summary ?? craftCompare?.error ?? null,
      craftCompareMetrics: craftCompare?.result ?? null,
    };

    await fs.writeFile(
      path.join(OUT_DIR, "verification-results.json"),
      JSON.stringify(summary, null, 2),
    );
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
    if (proc && proc.pid) {
      try {
        execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
          stdio: "ignore",
        });
      } catch {
        try {
          proc.kill();
        } catch {
          // ignore
        }
      }
    }
  }
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
