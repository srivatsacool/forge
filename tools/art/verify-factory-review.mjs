import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const OUT_DIR = path.join(ROOT, "reports/frontend/factory-review");
const REF_FACTORY = "D:/Brain/07_Research/FORGE-Orca/references/01-factory.png";
const REF_COMPONENT = "D:/Brain/07_Research/FORGE-Orca/references/02-component.png";
const PORT = 5183;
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

async function runCraftCompare(refPath, actualPath, outJsonPath) {
  const payload = JSON.stringify({
    before: { path: refPath },
    after: { path: actualPath },
    common_area: true,
    tolerance: 16,
  });
  try {
    const out = execFileSync(
      "C:/Program Files/Craft Anything/craft-anything-cli.exe",
      ["web-pixels-compare", "--json", "-"],
      { input: payload, encoding: "utf8" },
    );
    const parsed = JSON.parse(out);
    await fs.writeFile(outJsonPath, JSON.stringify(parsed, null, 2));
    return parsed.result ?? parsed;
  } catch (err) {
    return { error: String(err) };
  }
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const proc = spawn("pnpm.cmd", ["dev", "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
  });
  await waitForServer(BASE_URL);
  console.log(`Started private Vite dev server at ${BASE_URL}`);

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  try {
    const ctx = await browser.newContext({
      viewport: { width: 1672, height: 941 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("requestfailed", (req) => {
      if (req.failure()?.errorText !== "net::ERR_ABORTED") {
        failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`);
      }
    });

    // 1. Factory 1672x941 + telemetry
    await page.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector(".forge-kpi-bar", { timeout: 30000 });
    await page.waitForTimeout(2600);
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (c) c.setAttribute("data-renderer-token", "single-gl");
    });
    const factoryPerf1672 = await page.evaluate(() => window.__FORGE_PERF__);
    await page.screenshot({ path: path.join(OUT_DIR, "01-factory-1672x941.png"), fullPage: false });

    // Factory 1920x1080 perf check
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(2400);
    const factoryPerf1920 = await page.evaluate(() => window.__FORGE_PERF__);
    await page.screenshot({ path: path.join(OUT_DIR, "01-factory-1920x1080.png"), fullPage: false });

    // Back to 1672x941, navigate via Packaging beacon -> Component
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.waitForTimeout(1000);
    const beacon = page.locator('button:has-text("Packaging")').first();
    await beacon.click();
    await page.waitForURL("**/factory/component/film", { timeout: 12000 });
    await page.waitForSelector('[data-testid="investigate-shortage-btn"]', { timeout: 12000 });
    await page.waitForTimeout(2400);

    const sameCanvasOnComponent = await page.evaluate(
      () => document.querySelector("canvas")?.getAttribute("data-renderer-token") === "single-gl",
    );
    const componentPerf1672 = await page.evaluate(() => window.__FORGE_PERF__);
    await page.screenshot({ path: path.join(OUT_DIR, "02-component-1672x941.png"), fullPage: false });

    // Verify component zoom (real wheel) and label picking
    const zoomBefore = await page.evaluate(() => window.__FORGE_PERF__?.cameraZoom);
    await page.mouse.move(540, 460);
    await page.mouse.wheel(0, -160);
    await page.waitForTimeout(500);
    const zoomAfter = await page.evaluate(() => window.__FORGE_PERF__?.cameraZoom);

    // Click Assemble (explode = 0)
    await page.getByRole("button", { name: "Assemble", exact: true }).click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(OUT_DIR, "02-component-assembled-1672x941.png"), fullPage: false });

    // Click Explode + pick Steel base label
    await page.getByRole("button", { name: "Explode", exact: true }).click();
    await page.waitForTimeout(900);
    const steelLabel = page.getByRole("button", { name: /Steel base/i }).first();
    const steelVisible = await steelLabel.isVisible();
    if (steelVisible) await steelLabel.click();
    await page.waitForTimeout(450);
    const panelTitleAfterSteelPick = (await page.locator(".forge-component-panel h2, .forge-component-panel h1").first().innerText()).trim();

    await ctx.close();

    // 2. 390x844 mobile Factory & Component captures
    const ctxMob = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
    });
    const mPage = await ctxMob.newPage();
    mPage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`[390] ${msg.text()}`);
    });
    mPage.on("pageerror", (err) => pageErrors.push(`[390] ${String(err)}`));

    await mPage.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await mPage.waitForSelector(".forge-kpi-bar", { timeout: 30000 });
    await mPage.waitForTimeout(2000);
    await mPage.screenshot({ path: path.join(OUT_DIR, "01-factory-390x844.png"), fullPage: false });

    await mPage.goto(`${BASE_URL}/factory/component/film`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await mPage.waitForSelector('[data-testid="investigate-shortage-btn"]', { timeout: 15000 });
    await mPage.waitForTimeout(2200);
    await mPage.screenshot({ path: path.join(OUT_DIR, "02-component-390x844.png"), fullPage: false });

    await ctxMob.close();

    // 3. Craft Anything visual comparisons
    const compareFactory = await runCraftCompare(
      REF_FACTORY,
      path.join(OUT_DIR, "01-factory-1672x941.png"),
      path.join(OUT_DIR, "compare-01-factory.json"),
    );
    const compareComponent = await runCraftCompare(
      REF_COMPONENT,
      path.join(OUT_DIR, "02-component-1672x941.png"),
      path.join(OUT_DIR, "compare-02-component.json"),
    );

    const summary = {
      capturedAt: new Date().toISOString(),
      port: PORT,
      sameCanvasOnComponent,
      factoryPerf1672,
      factoryPerf1920,
      componentPerf1672,
      componentInteractions: { zoomBefore, zoomAfter, steelVisible, panelTitleAfterSteelPick },
      compareFactory,
      compareComponent,
      consoleErrors,
      pageErrors,
      failedRequests,
    };
    await fs.writeFile(path.join(OUT_DIR, "verification.json"), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await browser.close();
    try {
      execFileSync("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // exited
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
