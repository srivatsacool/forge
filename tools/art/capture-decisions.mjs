import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const REF_DECISIONS = "D:/Brain/07_Research/FORGE-Orca/references/04-decisions.png";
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

async function switchPreset(page, presetButtonLabel) {
  await page.locator(".forge-status-pill").click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: presetButtonLabel }).click();
  await page.waitForTimeout(700);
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
      viewport: { width: 1920, height: 1080 },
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

    // 1. Open /supply-map at 1920x1080 first to measure improved batched Supply Map FPS & draw calls
    console.log("Measuring batched /supply-map at 1920x1080...");
    await page.goto(`${BASE_URL}/supply-map`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector('[data-testid="find-alternatives-btn"]', { timeout: 30000 });
    await page.waitForTimeout(2200);
    const supplyMapPerf1920 = await page.evaluate(() => window.__FORGE_PERF__);
    await page.screenshot({
      path: path.join(OUT_DIR, "03-supply-map-1920x1080.png"),
      fullPage: false,
    });

    // Tag persistent WebGL canvas before transitioning to /decisions/film
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.waitForTimeout(1400);
    const supplyMapPerf1672 = await page.evaluate(() => window.__FORGE_PERF__);
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (c) c.setAttribute("data-renderer-token", "single-gl");
    });

    // 2. Click Find alternatives -> transitions cleanly to /decisions/film inside single WebGLRenderer
    console.log("Clicking Find alternatives -> /decisions/film...");
    await page.locator('[data-testid="find-alternatives-btn"]').click();
    await page.waitForURL("**/decisions/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="decisions-review-sheet"]', { timeout: 10000 });
    await page.waitForTimeout(2000);

    const sameCanvasFromSupplyMap = await page.evaluate(
      () => document.querySelector("canvas")?.getAttribute("data-renderer-token") === "single-gl",
    );

    const decisionsPerf1672 = await page.evaluate(() => window.__FORGE_PERF__);
    const clock1672 = (await page.locator(".forge-clock").innerText()).trim();
    const initialStatus = (await page.locator('[data-testid="decisions-status-pill"]').innerText()).trim();
    const initialSubtitle = (await page.locator('[data-testid="decisions-subtitle"]').innerText()).trim();
    const initialAnalysis = (await page.locator('[data-testid="decisions-analysis-text"]').innerText()).trim();

    console.log("Capturing 04-decisions at 1672x941...");
    await page.screenshot({
      path: path.join(OUT_DIR, "04-decisions-1672x941.png"),
      fullPage: false,
    });

    // 1920x1080
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(1800);
    const decisionsPerf1920 = await page.evaluate(() => window.__FORGE_PERF__);
    const clock1920 = (await page.locator(".forge-clock").innerText()).trim();
    await page.screenshot({
      path: path.join(OUT_DIR, "04-decisions-1920x1080.png"),
      fullPage: false,
    });

    // 1366x768
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(1400);
    const clock1366 = (await page.locator(".forge-clock").innerText()).trim();
    await page.screenshot({
      path: path.join(OUT_DIR, "04-decisions-1366x768.png"),
      fullPage: false,
    });

    // 1024x768 & 390x844
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(1100);
    await page.screenshot({
      path: path.join(OUT_DIR, "04-decisions-1024x768.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1100);
    await page.screenshot({
      path: path.join(OUT_DIR, "04-decisions-390x844.png"),
      fullPage: false,
    });

    // Restore 1672x941 for deep interaction & workflow verification
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.waitForTimeout(1000);

    // 3. Row selection & left-map pin sync
    console.log("Testing supplier row selection & map pin sync...");
    await page.locator('[data-testid="decision-row-flexora"]').click();
    await page.waitForTimeout(250);
    const flexoraAnalysis = (await page.locator('[data-testid="decisions-analysis-text"]').innerText()).trim();

    await page.locator('[data-testid="decision-row-polytrail"]').click();
    await page.waitForTimeout(250);
    const polytrailAnalysis = (await page.locator('[data-testid="decisions-analysis-text"]').innerText()).trim();

    // Click WrapNest compact map pin on left canvas -> verifies left map syncs right sheet
    await page.locator('[data-testid="decision-map-pin-wrapnest"]').click();
    await page.waitForTimeout(250);
    const wrapnestChecked = await page
      .locator('[data-testid="decision-row-wrapnest"]')
      .getAttribute("aria-checked");

    // 4. Test Hold order
    console.log("Testing Hold order...");
    await page.locator('[data-testid="hold-order-btn"]').click();
    await page.waitForTimeout(400);
    const statusAfterHold = (await page.locator('[data-testid="decisions-status-pill"]').innerText()).trim();

    // 5. Open Confirmation sheet -> Capture -> Approve -> Submit -> verify double-submit blocked
    console.log("Testing Confirmation sheet, Approve & Submit...");
    await page.locator('[data-testid="open-confirm-sheet-btn"]').click();
    await page.waitForSelector('[data-testid="confirmation-sheet"]', { timeout: 6000 });
    await page.waitForTimeout(400);
    await page.screenshot({
      path: path.join(OUT_DIR, "04-decisions-confirm-sheet.png"),
      fullPage: false,
    });

    await page.locator('[data-testid="confirm-approve-btn"]').click();
    await page.waitForTimeout(450);
    const approvalStatusAfterApprove = (
      await page.locator('[data-testid="confirm-approval-status"]').innerText()
    ).trim();

    await page.locator('[data-testid="confirm-submit-btn"]').click();
    await page.waitForTimeout(500);
    const submitFeedback = (await page.locator('[data-testid="decisions-feedback"]').innerText()).trim();
    const submitDisabledAfterSubmit = await page
      .locator('[data-testid="confirm-submit-btn"]')
      .isDisabled();

    // 6. Test Reject with reason on fresh film scenario
    console.log("Testing Reject with reason...");
    await switchPreset(page, "Film disruption (Default)");
    await page.goto(`${BASE_URL}/decisions/film`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="open-confirm-sheet-btn"]', { timeout: 10000 });
    await page.locator('[data-testid="open-confirm-sheet-btn"]').click();
    await page.locator('[data-testid="toggle-reject-btn"]').click();
    await page.locator('[data-testid="reject-reason-input"]').fill("Holding for renegotiation");
    await page.locator('[data-testid="confirm-reject-btn"]').click();
    await page.waitForTimeout(450);
    const statusAfterReject = (await page.locator('[data-testid="decisions-status-pill"]').innerText()).trim();

    // 7. Test Steel shock (+22%) scenario
    console.log("Testing Steel shock (+22%) scenario...");
    await switchPreset(page, "Steel shock (+22%)");
    await page.goto(`${BASE_URL}/decisions/steel`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="decisions-review-sheet"]', { timeout: 10000 });
    await page.waitForTimeout(500);
    const steelStatus = (await page.locator('[data-testid="decisions-status-pill"]').innerText()).trim();
    const steelAnalysis = (await page.locator('[data-testid="decisions-analysis-text"]').innerText()).trim();

    // 8. Test Gasket duplicate PO monitor scenario
    console.log("Testing Gasket duplicate PO monitor scenario...");
    await switchPreset(page, "Duplicate gasket PO");
    await page.goto(`${BASE_URL}/decisions/gasket`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="gasket-monitor-banner"]', { timeout: 10000 });
    await page.waitForTimeout(400);
    const gasketBanner = (await page.locator('[data-testid="gasket-monitor-banner"]').innerText()).trim();
    const gasketHoldDisabled = await page.locator('[data-testid="hold-order-btn"]').isDisabled();

    // 9. Test Paint unit verification scenario
    console.log("Testing Paint unit ambiguity resolution...");
    await switchPreset(page, "Paint unit ambiguity");
    await page.goto(`${BASE_URL}/decisions/paint`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="paint-clarify-box"]', { timeout: 10000 });
    await page.locator('[data-testid="paint-verify-reason"]').fill("Verified 40 x 1L cans in receiving log");
    await page.locator('[data-testid="paint-resolve-btn"]').click();
    await page.waitForTimeout(500);
    const paintClarifyGone = (await page.locator('[data-testid="paint-clarify-box"]').count()) === 0;
    const paintQuotesCount = await page.locator('[data-testid^="decision-row-"]').count();

    // 10. Test Unmanaged material (motor) without invented vendors
    console.log("Testing unmanaged kit (/decisions/motor)...");
    await page.goto(`${BASE_URL}/decisions/motor`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="decisions-unmanaged-box"]', { timeout: 10000 });
    const motorUnmanagedVisible = await page.locator('[data-testid="decisions-unmanaged-box"]').isVisible();

    // 11. Restore default film & test Explore futures -> /futures/film
    console.log("Testing Explore futures -> /futures/film...");
    await switchPreset(page, "Film disruption (Default)");
    await page.goto(`${BASE_URL}/decisions/film`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="explore-futures-btn"]', { timeout: 10000 });
    await page.locator('[data-testid="explore-futures-btn"]').click();
    await page.waitForURL("**/futures/film", { timeout: 6000 });
    const futuresUrl = page.url();

    // 12. Craft Anything same-size pixel compare vs 04-decisions.png
    const craftPayload = JSON.stringify({
      before: { path: REF_DECISIONS },
      after: { path: path.join(OUT_DIR, "04-decisions-1672x941.png") },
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
        path.join(OUT_DIR, "compare-04-decisions.json"),
        JSON.stringify(craftCompare, null, 2),
      );
    } catch (err) {
      craftCompare = { error: String(err) };
    }

    const report = {
      capturedAt: new Date().toISOString(),
      clocks: { clock1672, clock1920, clock1366 },
      sameCanvasFromSupplyMap,
      supplyMapPerf1672,
      supplyMapPerf1920,
      decisionsPerf1672,
      decisionsPerf1920,
      workflows: {
        initialStatus,
        initialSubtitle,
        initialAnalysis,
        flexoraAnalysis,
        polytrailAnalysis,
        wrapnestChecked,
        statusAfterHold,
        approvalStatusAfterApprove,
        submitFeedback,
        submitDisabledAfterSubmit,
        statusAfterReject,
        steelStatus,
        steelAnalysis,
        gasketBanner,
        gasketHoldDisabled,
        paintClarifyGone,
        paintQuotesCount,
        motorUnmanagedVisible,
        futuresUrl,
      },
      craftCompare,
      consoleErrors,
      pageErrors,
      failedRequests,
    };

    await fs.writeFile(
      path.join(OUT_DIR, "verification-04-decisions.json"),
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
