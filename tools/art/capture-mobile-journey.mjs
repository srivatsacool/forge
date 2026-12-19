import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const OUT_DIR = path.join(ROOT, "reports/frontend/art");
const PORT = 5181;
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

async function checkVisibleInViewport(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return { found: false, visibleInViewport: false, rect: null };
    const r = el.getBoundingClientRect();
    const ok = r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight + 1 && r.left >= 0 && r.right <= window.innerWidth + 1;
    return {
      found: true,
      visibleInViewport: ok,
      rect: { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) },
    };
  }, selector);
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const proc = spawn("pnpm.cmd", ["dev", "--port", String(PORT), "--strictPort"], {
    cwd: ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    shell: true,
  });
  await waitForServer(BASE_URL);

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const consoleErrors = [];
  const pageErrors = [];
  try {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));

    // 1. Factory -> tag single persistent canvas -> click Packaging beacon
    await page.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector(".forge-kpi-bar", { timeout: 30000 });
    await page.waitForTimeout(2000);
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (c) c.setAttribute("data-renderer-token", "mob-gl");
    });
    await page.screenshot({ path: path.join(OUT_DIR, "01-factory-390x844.png"), fullPage: false });

    // 2. Click Packaging beacon -> Component
    const beacon = page.locator('[data-testid="packaging-beacon"], button:has-text("Packaging")').first();
    await beacon.click();
    await page.waitForURL("**/factory/component/film", { timeout: 12000 });
    await page.waitForSelector('[data-testid="investigate-shortage-btn"]', { timeout: 12000 });
    await page.waitForTimeout(2200);
    const compCta = await checkVisibleInViewport(page, '[data-testid="investigate-shortage-btn"]');
    await page.screenshot({ path: path.join(OUT_DIR, "02-component-390x844.png"), fullPage: false });

    // 3. Click Investigate shortage -> Supply Map
    await page.locator('[data-testid="investigate-shortage-btn"]').click();
    await page.waitForURL("**/supply-map**", { timeout: 10000 });
    await page.waitForSelector('[data-testid="find-alternatives-btn"]', { timeout: 12000 });
    await page.waitForTimeout(2000);
    const mapCta = await checkVisibleInViewport(page, '[data-testid="find-alternatives-btn"]');
    await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-390x844.png"), fullPage: false });

    // 4. Click Find alternatives -> Decisions
    await page.locator('[data-testid="find-alternatives-btn"]').click();
    await page.waitForURL("**/decisions/**", { timeout: 10000 });
    await page.waitForSelector('[data-testid="explore-futures-btn"]', { timeout: 12000 });
    await page.waitForTimeout(2000);
    const decHold = await checkVisibleInViewport(page, '[data-testid="hold-order-btn"]');
    const decExplore = await checkVisibleInViewport(page, '[data-testid="explore-futures-btn"]');
    await page.screenshot({ path: path.join(OUT_DIR, "04-decisions-390x844.png"), fullPage: false });

    // 5. Click Explore futures -> Futures
    await page.locator('[data-testid="explore-futures-btn"]').click();
    await page.waitForURL("**/futures/**", { timeout: 10000 });
    await page.waitForSelector('[data-testid="future-card-A"]', { timeout: 12000 });
    await page.waitForTimeout(2000);
    const sameCanvas = await page.evaluate(() => ({
      count: document.querySelectorAll("canvas").length,
      sameToken: document.querySelector("canvas")?.getAttribute("data-renderer-token") === "mob-gl",
    }));
    await page.screenshot({ path: path.join(OUT_DIR, "05-futures-390x844.png"), fullPage: false });

    // 6. Verify viewOffset clears cleanly when resizing back to desktop Supply Map
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.getByRole("button", { name: "Supply map", exact: true }).click();
    await page.waitForURL("**/supply-map**", { timeout: 10000 });
    await page.waitForTimeout(1600);
    await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-desktop-after-mobile.png"), fullPage: false });

    const out = {
      capturedAt: new Date().toISOString(),
      sameCanvas,
      ctas: {
        componentInvestigate: compCta,
        supplyMapFindAlternatives: mapCta,
        decisionsHold: decHold,
        decisionsExploreFutures: decExplore,
      },
      consoleErrors,
      pageErrors,
    };
    await fs.writeFile(path.join(OUT_DIR, "verification-mobile-journey.json"), JSON.stringify(out, null, 2));
    console.log(JSON.stringify(out, null, 2));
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
