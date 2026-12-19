import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const REF_COMPONENT = "D:/Brain/07_Research/FORGE-Orca/references/02-component.png";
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

    // 1. Open Factory at frozen Day 1 · 08:05, tag canvas instance
    console.log("Opening /factory...");
    await page.goto(`${BASE_URL}/factory`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="packaging-beacon"]', { timeout: 30000 });
    await page.waitForTimeout(1800);
    await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (c) c.setAttribute("data-renderer-token", "single-gl");
    });

    // 2. Click Packaging beacon -> camera flies -> /factory/component/film
    console.log("Navigating via Packaging beacon...");
    await page.locator('[data-testid="packaging-beacon"]').click();
    await page.waitForURL("**/factory/component/film", { timeout: 6000 });
    await page.waitForSelector('[data-testid="component-inspector"]', { timeout: 10000 });
    await page.waitForTimeout(2000);

    const sameCanvasAfterBeacon = await page.evaluate(
      () => document.querySelector("canvas")?.getAttribute("data-renderer-token") === "single-gl",
    );

    await page.waitForFunction(
      () => Boolean(window.__FORGE_PERF__?.bgTargetSize),
      { timeout: 10000 },
    );
    const perf1672 = await page.evaluate(() => window.__FORGE_PERF__);
    const clock1672 = (await page.locator(".forge-clock").innerText()).trim();

    // Capture canonical 1672x941
    console.log("Capturing 02-component at 1672x941...");
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-1672x941.png"),
      fullPage: false,
    });

    // Capture 1920x1080
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(1800);
    const perf1920 = await page.evaluate(() => window.__FORGE_PERF__);
    const clock1920 = (await page.locator(".forge-clock").innerText()).trim();
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-1920x1080.png"),
      fullPage: false,
    });

    // Capture 1366x768 & verify inspector does NOT overlap + zoom button!
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(1400);
    const clock1366 = (await page.locator(".forge-clock").innerText()).trim();
    const panel1366 = await page.locator('[data-testid="component-inspector"]').boundingBox();
    const zoomIn1366 = await page.locator('[data-testid="camera-zoom-in"]').boundingBox();
    const no1366ZoomOverlap = Boolean(
      panel1366 && zoomIn1366 && panel1366.y + panel1366.height <= zoomIn1366.y + 1,
    );
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-1366x768.png"),
      fullPage: false,
    });

    // Capture 1024x768 & phone 390x844
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.waitForTimeout(1100);
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-1024x768.png"),
      fullPage: false,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(1100);
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-390x844.png"),
      fullPage: false,
    });

    // Restore 1672x941 for deep interaction tests
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.waitForTimeout(1000);

    // 3. Test true slider endpoints: 0 (Assemble), 0.85 (Explode), and 1.0 (Max) + verify 3D leader anchor shift!
    const getPaintAnchorX = () =>
      page.evaluate(() => {
        const line = document.querySelector(".forge-leader-svg line");
        return line ? parseFloat(line.getAttribute("x2") || "0") : 0;
      });

    const paintAnchorAt085 = await getPaintAnchorX();

    await page.locator('[data-testid="explode-assemble-btn"]').click();
    await page.waitForTimeout(900);
    const sliderAt0 = await page.locator('[data-testid="explode-slider"]').inputValue();
    const paintAnchorAt0 = await getPaintAnchorX();
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-assembled.png"),
      fullPage: false,
    });

    await page.locator('[data-testid="explode-max-btn"]').click();
    await page.waitForTimeout(900);
    const sliderAt1 = await page.locator('[data-testid="explode-slider"]').inputValue();
    const paintAnchorAt1 = await getPaintAnchorX();
    await page.screenshot({
      path: path.join(OUT_DIR, "02-component-max.png"),
      fullPage: false,
    });

    await page.locator('[data-testid="explode-full-btn"]').click();
    await page.waitForTimeout(800);

    // 4. Test ACTUAL 3D MESH POINTER CLICKS (volute -> paint, motor -> unmanaged kit, film roll -> film)
    // Click on orange volute mesh surface (read live projected paint dot coords!)
    const volutePt = await page.evaluate(() => {
      const circles = Array.from(document.querySelectorAll(".forge-leader-svg circle"));
      const c = circles[0]; // paint anchor on volute
      return {
        x: (parseFloat(c?.getAttribute("cx") || "12") / 100) * 1672,
        y: (parseFloat(c?.getAttribute("cy") || "48") / 100) * 941,
      };
    });
    await page.mouse.click(volutePt.x, volutePt.y);
    await page.waitForTimeout(350);
    const meshClickVoluteUrl = page.url();

    // Click on film roll mesh surface (read live projected film dot coords!)
    const filmPt = await page.evaluate(() => {
      const circles = Array.from(document.querySelectorAll(".forge-leader-svg circle"));
      const c = circles[circles.length - 1]; // film anchor on roll
      return {
        x: (parseFloat(c?.getAttribute("cx") || "60") / 100) * 1672,
        y: (parseFloat(c?.getAttribute("cy") || "72") / 100) * 941,
      };
    });
    await page.mouse.click(filmPt.x, filmPt.y);
    await page.waitForTimeout(350);
    const meshClickFilmUrl = page.url();

    // Check unmanaged kit route (/factory/component/motor) hides sourcing buttons
    await page.goto(`${BASE_URL}/factory/component/motor`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="component-inspector"]');
    await page.waitForTimeout(400);
    const unmanagedNoteVisible = await page.locator('[data-testid="unmanaged-kit-note"]').isVisible();
    const unmanagedHasSourcingBtn =
      (await page.locator('[data-testid="investigate-shortage-btn"]').count()) > 0 ||
      (await page.locator('[data-testid="open-suppliers-btn"]').count()) > 0;

    // Return to /factory/component/film and test foreground zoom (+ / Home)
    await page.goto(`${BASE_URL}/factory/component/film`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="component-inspector"]');
    await page.waitForTimeout(1000);
    const fgZBefore = (await page.evaluate(() => window.__FORGE_PERF__))?.cameraZoom ?? 0;
    await page.locator('[data-testid="camera-zoom-in"]').click();
    await page.waitForTimeout(700);
    const fgZAfterIn = (await page.evaluate(() => window.__FORGE_PERF__))?.cameraZoom ?? 0;
    await page.locator('[data-testid="camera-home"]').click();
    await page.waitForTimeout(700);
    const fgZAfterHome = (await page.evaluate(() => window.__FORGE_PERF__))?.cameraZoom ?? 0;

    // 5. Craft Anything web-pixels-compare against references/02-component.png
    let craftCompare = null;
    try {
      const craftExe = "C:\\Program Files\\Craft Anything\\craft-anything-cli.exe";
      const payload = JSON.stringify({
        before: { path: REF_COMPONENT },
        after: { path: path.join(OUT_DIR, "02-component-1672x941.png") },
        common_area: true,
        tolerance: 16,
      });
      const out = execFileSync(craftExe, ["web-pixels-compare", "--json", "-"], {
        input: payload,
        encoding: "utf8",
      });
      craftCompare = JSON.parse(out);
      await fs.writeFile(
        path.join(OUT_DIR, "compare-02-component.json"),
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
      clocksFrozen: {
        clock1672,
        clock1920,
        clock1366,
        all0805:
          clock1672 === "Day 1 · 08:05" &&
          clock1920 === "Day 1 · 08:05" &&
          clock1366 === "Day 1 · 08:05",
      },
      singleRendererChecks: {
        sameCanvasAfterBeacon,
      },
      perf1672,
      perf1920,
      responsiveChecks: {
        panel1366Bottom: panel1366 ? Math.round(panel1366.y + panel1366.height) : null,
        zoomIn1366Top: zoomIn1366 ? Math.round(zoomIn1366.y) : null,
        no1366ZoomOverlap,
      },
      sliderChecks: {
        sliderAt0,
        sliderAt1,
        paintAnchorAt0,
        paintAnchorAt085,
        paintAnchorAt1,
        anchorsSeparatedMonotonically:
          paintAnchorAt0 > paintAnchorAt085 && paintAnchorAt085 > paintAnchorAt1,
      },
      meshPointerChecks: {
        volutePt,
        meshClickVoluteUrl,
        filmPt,
        meshClickFilmUrl,
      },
      unmanagedKitChecks: {
        unmanagedNoteVisible,
        unmanagedHasSourcingBtn,
      },
      foregroundZoomChecks: {
        fgZBefore,
        fgZAfterIn,
        fgZAfterHome,
        zoomMovedHeroCamera: fgZAfterIn < fgZBefore && Math.abs(fgZAfterHome - fgZBefore) < 0.25,
      },
      craftCompareSummary: craftCompare?.summary ?? craftCompare?.error ?? null,
      craftCompareMetrics: craftCompare?.result ?? null,
    };

    await fs.writeFile(
      path.join(OUT_DIR, "verification-02-component.json"),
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
