import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const REF_FUTURES = "D:/Brain/07_Research/FORGE-Orca/references/05-futures.png";
const OUT_DIR = path.join(ROOT, "reports/frontend/art");
const PORT = 5179;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function waitForServer(url, timeoutMs = 30000) {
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
  const proc = spawn("pnpm.cmd", ["dev", "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
  });
  await waitForServer(BASE_URL);
  return proc;
}

async function readCardMetrics(page, id) {
  return {
    cost: (await page.locator(`[data-testid="future-cost-${id}"]`).innerText()).trim(),
    shipped: (await page.locator(`[data-testid="future-shipped-${id}"]`).innerText()).trim(),
    delay: (await page.locator(`[data-testid="future-delay-${id}"]`).innerText()).trim(),
  };
}

async function checkFactoryBudget(page) {
  await page.getByRole("button", { name: "Factory", exact: true }).click();
  await page.waitForURL("**/factory", { timeout: 8000 });
  await page.waitForSelector(".forge-kpi-bar", { timeout: 10000 });
  await page.waitForTimeout(400);
  const kpi = (await page.locator(".forge-kpi-bar").innerText()).replace(/\s+/g, " ").trim();
  return { kpi, intact: kpi.includes("₹2,00,000") };
}

async function inspectMobileHeader(page) {
  return page.evaluate(() => {
    const header = document.querySelector(".forge-header");
    const hRect = header ? header.getBoundingClientRect() : { right: 0 };
    const controls = Array.from(
      document.querySelectorAll(
        ".forge-brand, .forge-nav-btn, .forge-status-pill, .forge-operator-btn, .forge-clock, .forge-stop-btn",
      ),
    );
    const issues = [];
    for (const el of controls) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        issues.push(`hidden:${el.className}`);
      } else if (r.right > window.innerWidth + 1 || r.left < -1) {
        issues.push(`offscreen:${el.className}(${Math.round(r.left)}..${Math.round(r.right)})`);
      }
      if (el.classList.contains("forge-nav-btn") && r.height > 46) {
        issues.push(`wrapped:${el.textContent}`);
      }
    }
    return {
      docOverflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
      headerBottom: Math.round(hRect.right > 0 ? header.getBoundingClientRect().bottom : 0),
      issues,
    };
  });
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const proc = await startDevServer();
  console.log(`Started private Vite dev server at ${BASE_URL}`);

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const consoleErrors = [];
  const passiveWarnings = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    // ── A. Desktop 1717x916 exact reference capture & checks ──
    const ctxDesk = await browser.newContext({
      viewport: { width: 1717, height: 916 },
      deviceScaleFactor: 1,
    });
    const page = await ctxDesk.newPage();
    page.on("console", (msg) => {
      const txt = msg.text();
      if (msg.type() === "error") consoleErrors.push(txt);
      if (/passive event listener/i.test(txt)) passiveWarnings.push(txt);
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("requestfailed", (req) => {
      if (req.failure()?.errorText !== "net::ERR_ABORTED") {
        failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`);
      }
    });

    await page.goto(`${BASE_URL}/decisions/film`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="explore-futures-btn"]', { timeout: 30000 });
    await page.waitForTimeout(1400);
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (c) c.setAttribute("data-renderer-token", "single-gl");
    });

    await page.locator('[data-testid="explore-futures-btn"]').click();
    await page.waitForURL("**/futures/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="future-card-B"]', { timeout: 12000 });
    await page.waitForTimeout(2200);

    const canvasInfo = await page.evaluate(() => ({
      count: document.querySelectorAll("canvas").length,
      sameToken: document.querySelector("canvas")?.getAttribute("data-renderer-token") === "single-gl",
    }));

    const perf1717 = await page.evaluate(() => window.__FORGE_PERF__);
    const day5 = {
      subtitle: (await page.locator('[data-testid="futures-subtitle"]').innerText()).trim(),
      topClock: (await page.locator(".forge-clock").innerText()).trim(),
      A: await readCardMetrics(page, "A"),
      B: await readCardMetrics(page, "B"),
      C: await readCardMetrics(page, "C"),
    };
    console.log("Capturing 05-futures-1717x916.png...");
    await page.screenshot({ path: path.join(OUT_DIR, "05-futures-1717x916.png"), fullPage: false });

    // Real pointer wheel zoom check (must NOT trigger passive listener error!)
    const vpBox = await page.locator('[data-testid="future-viewport-B"]').boundingBox();
    if (vpBox) {
      await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + vpBox.height / 2);
      await page.mouse.wheel(0, -180);
      await page.waitForTimeout(450);
    }
    const zoomAfterWheel = await page.evaluate(() => window.__FORGE_PERF__?.cameraZoom);

    // Scrubber check at Day 1, Day 3, Restart
    await page.locator('[data-testid="futures-day-1"]').click();
    await page.waitForTimeout(350);
    const day1Ship = (await page.locator('[data-testid="future-shipped-A"]').innerText()).trim();
    await page.locator('[data-testid="futures-day-3"]').click();
    await page.waitForTimeout(450);
    const day3 = {
      A: await readCardMetrics(page, "A"),
      B: await readCardMetrics(page, "B"),
      C: await readCardMetrics(page, "C"),
    };
    await page.locator('[data-testid="futures-restart-btn"]').click();
    await page.waitForTimeout(350);
    const restartSub = (await page.locator('[data-testid="futures-subtitle"]').innerText()).trim();
    await page.locator('[data-testid="futures-day-5"]').click();
    await page.waitForTimeout(350);

    // 1366x768 desktop check
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(1600);
    const perf1366 = await page.evaluate(() => window.__FORGE_PERF__);
    console.log("Capturing 05-futures-1366x768.png...");
    await page.screenshot({ path: path.join(OUT_DIR, "05-futures-1366x768.png"), fullPage: false });

    // Branch A handoff + confirm Factory budget ₹2,00,000 intact
    await page.locator('[data-testid="future-select-A"]').click();
    await page.locator('[data-testid="select-future-btn"]').click();
    await page.waitForURL("**/decisions/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="confirmation-sheet"]', { timeout: 8000 });
    const branchABudget = await checkFactoryBudget(page);

    // Branch B handoff + confirm Factory budget ₹2,00,000 intact
    await page.getByRole("button", { name: "Futures", exact: true }).click();
    await page.waitForURL("**/futures/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="future-select-B"]', { timeout: 10000 });
    await page.locator('[data-testid="future-select-B"]').click();
    await page.locator('[data-testid="select-future-btn"]').click();
    await page.waitForURL("**/decisions/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="confirmation-sheet"]', { timeout: 8000 });
    const branchBBudget = await checkFactoryBudget(page);

    // Branch C ("wait", NOT "hold"!) -> verify Waiting status + scheduled reassessment banner + manual Hold still separate + ₹2,00,000 intact!
    await page.getByRole("button", { name: "Futures", exact: true }).click();
    await page.waitForURL("**/futures/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="future-select-C"]', { timeout: 10000 });
    await page.locator('[data-testid="future-select-C"]').click();
    await page.locator('[data-testid="select-future-btn"]').click();
    await page.waitForURL("**/decisions/film", { timeout: 8000 });
    await page.waitForSelector('[data-testid="decisions-reassess-banner"]', { timeout: 8000 });
    const branchCStatus = (await page.locator('[data-testid="decisions-status-pill"]').innerText()).trim();
    const branchCReassessBanner = (await page.locator('[data-testid="decisions-reassess-banner"]').innerText()).trim();
    await page.screenshot({ path: path.join(OUT_DIR, "04-decisions-waiting-1366x768.png"), fullPage: false });
    // Verify manual Hold remains distinct and removes the reassessment timer
    await page.locator('[data-testid="hold-order-btn"]').click();
    await page.waitForTimeout(500);
    const afterManualHoldStatus = (await page.locator('[data-testid="decisions-status-pill"]').innerText()).trim();
    const afterManualHoldBannerCount = await page.locator('[data-testid="decisions-reassess-banner"]').count();
    const branchCBudget = await checkFactoryBudget(page);

    await ctxDesk.close();

    // ── B. Full 390x844 Mobile Pass (ALL 5 screens in one persistent WebGL context) ──
    const ctxMob = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
    });
    const mPage = await ctxMob.newPage();
    mPage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[390] ${msg.text()}`);
    });
    mPage.on("pageerror", (err) => pageErrors.push(`[390] ${String(err)}`));

    const mobileChecks = {};

    await mPage.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await mPage.waitForSelector(".forge-kpi-bar", { timeout: 30000 });
    await mPage.waitForTimeout(2000);
    mobileChecks.factory = await inspectMobileHeader(mPage);
    await mPage.screenshot({ path: path.join(OUT_DIR, "01-factory-390x844.png"), fullPage: false });

    await mPage.getByRole("button", { name: "Factory", exact: true }).click();
    await mPage.evaluate(() => window.history.pushState({}, "", "/factory/component/film"));
    await mPage.goto(`${BASE_URL}/factory/component/film`, { waitUntil: "domcontentloaded" });
    await mPage.waitForSelector('[data-testid="component-hud"], .forge-component-panel', { timeout: 20000 });
    await mPage.waitForTimeout(2000);
    mobileChecks.component = await inspectMobileHeader(mPage);
    await mPage.screenshot({ path: path.join(OUT_DIR, "02-component-390x844.png"), fullPage: false });

    await mPage.getByRole("button", { name: "Supply map", exact: true }).click();
    await mPage.waitForURL("**/supply-map**", { timeout: 10000 });
    await mPage.waitForTimeout(2200);
    mobileChecks.supplyMap = await inspectMobileHeader(mPage);
    await mPage.screenshot({ path: path.join(OUT_DIR, "03-supply-map-390x844.png"), fullPage: false });

    await mPage.getByRole("button", { name: "Decisions", exact: true }).click();
    await mPage.waitForURL("**/decisions/**", { timeout: 10000 });
    await mPage.waitForTimeout(2000);
    mobileChecks.decisions = await inspectMobileHeader(mPage);
    await mPage.screenshot({ path: path.join(OUT_DIR, "04-decisions-390x844.png"), fullPage: false });

    await mPage.getByRole("button", { name: "Futures", exact: true }).click();
    await mPage.waitForURL("**/futures/**", { timeout: 10000 });
    await mPage.waitForSelector('[data-testid="future-card-A"]', { timeout: 12000 });
    await mPage.waitForTimeout(2200);
    mobileChecks.futures = await inspectMobileHeader(mPage);
    await mPage.screenshot({ path: path.join(OUT_DIR, "05-futures-390x844.png"), fullPage: false });

    await ctxMob.close();

    // ── C. Craft Anything exact 1717x916 pixel compare vs 05-futures.png ──
    const craftPayload = JSON.stringify({
      before: { path: REF_FUTURES },
      after: { path: path.join(OUT_DIR, "05-futures-1717x916.png") },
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
        path.join(OUT_DIR, "compare-05-futures-1717x916.json"),
        JSON.stringify(craftCompare, null, 2),
      );
    } catch (err) {
      craftCompare = { error: String(err) };
    }

    const report = {
      capturedAt: new Date().toISOString(),
      port: PORT,
      canvasInfo,
      perf1717,
      perf1366,
      zoomAfterWheel,
      day5,
      day1Ship,
      day3,
      restartSub,
      handoffs: {
        branchABudget,
        branchBBudget,
        branchCStatus,
        branchCReassessBanner,
        afterManualHoldStatus,
        afterManualHoldBannerCount,
        branchCBudget,
      },
      mobileChecks,
      craftCompare,
      passiveWarnings,
      consoleErrors,
      pageErrors,
      failedRequests,
    };

    await fs.writeFile(
      path.join(OUT_DIR, "verification-05-futures-v2.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await browser.close();
    try {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // already exited
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
