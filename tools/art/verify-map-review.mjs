import { chromium } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";

const ROOT = "D:/Brain/07_Research/forge";
const REF_MAP = "D:/Brain/07_Research/FORGE-Orca/references/03-supply-map.png";
const REF_DECISIONS = "D:/Brain/07_Research/FORGE-Orca/references/04-decisions.png";
const OUT_DIR = path.join(ROOT, "reports/frontend/map-review");
const PORT = 5194;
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
    await new Promise((r) => setTimeout(r, 350));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function startPrivateViteServer() {
  const viteBin = path.join(ROOT, "node_modules/vite/bin/vite.js");
  const proc = spawn(
    process.execPath,
    [viteBin, "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    {
      cwd: ROOT,
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
  proc.stderr?.on("data", () => {});
  await waitForServer(BASE_URL);
  return proc;
}

async function samplePerfSustained(page, settleMs = 1200, measureMs = 1800) {
  await page.waitForTimeout(settleMs);
  const rafFps = await page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        let frames = 0;
        const start = performance.now();
        function tick(now) {
          frames++;
          if (now - start >= ms) {
            resolve(Math.round((frames * 1000) / Math.max(1, now - start)));
          } else {
            requestAnimationFrame(tick);
          }
        }
        requestAnimationFrame(tick);
      }),
    measureMs,
  );
  const p = await page.evaluate(() => {
    const perf = window.__FORGE_PERF__;
    return perf
      ? {
          fps: perf.fps,
          drawCalls: perf.drawCalls,
          triangles: perf.triangles,
          geometries: perf.geometries,
          textures: perf.textures,
          cameraZoom: perf.cameraZoom,
          webglRenderer: perf.webglRenderer,
          mode: perf.mode,
        }
      : null;
  });
  return p ? { ...p, rafFps } : null;
}

async function measurePinVisibility(page, testIds, viewportW, viewportH, panelSelectors = []) {
  return page.evaluate(
    ({ ids, vw, vh, pSels }) => {
      const panelBoxes = pSels
        .map((sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return null;
          return { sel, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        })
        .filter(Boolean);

      return ids.map((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return { id, present: false, visible: false, inViewport: false, occludedBy: [] };
        const r = el.getBoundingClientRect();
        const inViewport = r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh;
        const style = window.getComputedStyle(el);
        const visible = style.display !== "none" && style.visibility !== "hidden" && r.width > 0 && r.height > 0;
        const occludedBy = [];
        for (const pb of panelBoxes) {
          const overlaps = !(
            r.right <= pb.left + 2 ||
            r.left >= pb.right - 2 ||
            r.bottom <= pb.top + 2 ||
            r.top >= pb.bottom - 2
          );
          if (overlaps) occludedBy.push(pb.sel);
        }
        return {
          id,
          present: true,
          visible,
          inViewport,
          rect: {
            x: Math.round(r.left),
            y: Math.round(r.top),
            w: Math.round(r.width),
            h: Math.round(r.height),
          },
          occludedBy,
        };
      });
    },
    { ids: testIds, vw: viewportW, vh: viewportH, pSels: panelSelectors },
  );
}

function tryPixelCompare(beforePath, afterPath) {
  const craftCandidates = [
    "C:/Program Files/Craft Anything/craft-anything-cli.exe",
    "craft-anything-cli",
  ];
  for (const bin of craftCandidates) {
    try {
      const payload = JSON.stringify({
        before: { path: beforePath },
        after: { path: afterPath },
        common_area: true,
        tolerance: 16,
      });
      const out = execFileSync(bin, ["web-pixels-compare", "--json", "-"], {
        input: payload,
        encoding: "utf8",
        timeout: 20000,
      });
      return JSON.parse(out);
    } catch {
      // try next
    }
  }
  return null;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const proc = await startPrivateViteServer();
  console.log(`Started private loopback Vite server on ${BASE_URL}`);

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  let exitCode = 0;

  try {
    const context = await browser.newContext({
      viewport: { width: 1672, height: 941 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("requestfailed", (req) => {
      if (req.failure()?.errorText !== "net::ERR_ABORTED") {
        failedRequests.push(`${req.url()} :: ${req.failure()?.errorText}`);
      }
    });

    // ── 1. Supply Map at 1672x941 ─────────────────────────────────
    await page.goto(`${BASE_URL}/supply-map`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="risk-intelligence-panel"]', { timeout: 30000 });
    await page.waitForSelector('[data-testid="depot-label-flexora"]', { timeout: 15000 });
    const mapPerf1672 = await samplePerfSustained(page, 2400);
    const mapPins1672 = await measurePinVisibility(
      page,
      ["depot-label-flexora", "depot-label-wrapnest", "depot-label-polytrail"],
      1672,
      941,
      ['[data-testid="risk-intelligence-panel"]', ".forge-top-bar", ".forge-bottom-bar"],
    );
    await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-1672x941.png"), fullPage: false });
    console.log("Map 1672x941:", JSON.stringify(mapPerf1672));

    // ── 2. Supply Map supplier switching (WrapNest & PolyTrail) ───
    await page.locator('[data-testid="depot-label-wrapnest"]').click();
    await page.waitForTimeout(700);
    const switchedToWrapNest = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();
    await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-wrapnest-1672x941.png"), fullPage: false });

    await page.locator('[data-testid="depot-label-polytrail"]').click();
    await page.waitForTimeout(700);
    const switchedToPolyTrail = (await page.locator('[data-testid="risk-supplier-name"]').innerText()).trim();

    // ── 3. Toggle All 15 depots & back to Active 3 ────────────────
    const all15Btn = page.getByRole("button", { name: /All 15/i });
    let all15Count = 0;
    let mapPerfAll15 = null;
    if ((await all15Btn.count()) > 0) {
      await all15Btn.click();
      await page.waitForTimeout(1400);
      all15Count = await page.locator('[data-testid^="depot-label-"]').count();
      mapPerfAll15 = await samplePerfSustained(page, 1600);
      await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-all15-1672x941.png"), fullPage: false });

      const active3Btn = page.getByRole("button", { name: /3 active/i });
      if ((await active3Btn.count()) > 0) {
        await active3Btn.click();
        await page.waitForTimeout(900);
      }
    }
    const activeCountAfterToggle = await page.locator('[data-testid^="depot-label-"]').count();
    await page.locator('[data-testid="depot-label-flexora"]').click();
    await page.waitForTimeout(600);

    // ── 4. Supply Map at 1920x1080 ────────────────────────────────
    await page.setViewportSize({ width: 1920, height: 1080 });
    const mapPerf1920 = await samplePerfSustained(page, 2400);
    await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-1920x1080.png"), fullPage: false });
    console.log("Map 1920x1080:", JSON.stringify(mapPerf1920));

    // ── 5. Supply Map at 390x844 (mobile) ─────────────────────────
    await page.setViewportSize({ width: 390, height: 844 });
    const mapPerf390 = await samplePerfSustained(page, 1800);
    const mapPins390 = await measurePinVisibility(
      page,
      ["depot-label-flexora", "depot-label-wrapnest", "depot-label-polytrail"],
      390,
      844,
      ['[data-testid="risk-intelligence-panel"]', ".forge-top-bar", ".forge-bottom-bar"],
    );
    await page.screenshot({ path: path.join(OUT_DIR, "03-supply-map-390x844.png"), fullPage: false });
    console.log("Map 390x844 pins:", JSON.stringify(mapPins390));

    // ── 6. Decisions at 1672x941 ──────────────────────────────────
    await page.setViewportSize({ width: 1672, height: 941 });
    await page.goto(`${BASE_URL}/decisions/film`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="decisions-review-sheet"]', { timeout: 30000 });
    const decPerf1672 = await samplePerfSustained(page, 2400);
    const decPins1672 = await measurePinVisibility(
      page,
      ["decision-map-pin-flexora", "decision-map-pin-wrapnest", "decision-map-pin-polytrail"],
      1672,
      941,
      ['[data-testid="decisions-review-sheet"]', ".forge-top-bar"],
    );
    await page.screenshot({ path: path.join(OUT_DIR, "04-decisions-1672x941.png"), fullPage: false });
    console.log("Decisions 1672x941:", JSON.stringify(decPerf1672));

    // Test supplier row switching on Decisions
    const flexRow = page.getByRole("radio", { name: /Flexora/i }).or(page.locator('[data-testid="supplier-row-flexora"]'));
    let decSwitched = false;
    if ((await flexRow.count()) > 0) {
      await flexRow.first().click();
      await page.waitForTimeout(700);
      decSwitched = true;
      await page.screenshot({ path: path.join(OUT_DIR, "04-decisions-flexora-1672x941.png"), fullPage: false });
    }

    // ── 7. Decisions at 1920x1080 ─────────────────────────────────
    await page.setViewportSize({ width: 1920, height: 1080 });
    const decPerf1920 = await samplePerfSustained(page, 2400);
    await page.screenshot({ path: path.join(OUT_DIR, "04-decisions-1920x1080.png"), fullPage: false });
    console.log("Decisions 1920x1080:", JSON.stringify(decPerf1920));

    // ── 8. Decisions at 390x844 (mobile) ──────────────────────────
    await page.setViewportSize({ width: 390, height: 844 });
    const decPerf390 = await samplePerfSustained(page, 1800);
    const decPins390 = await measurePinVisibility(
      page,
      ["decision-map-pin-flexora", "decision-map-pin-wrapnest", "decision-map-pin-polytrail"],
      390,
      844,
      ['[data-testid="decisions-review-sheet"]', ".forge-top-bar"],
    );
    await page.screenshot({ path: path.join(OUT_DIR, "04-decisions-390x844.png"), fullPage: false });
    console.log("Decisions 390x844 pins:", JSON.stringify(decPins390));

    // ── Diagnostic pixel compare against reference PNGs ───────────
    const cmpMap = tryPixelCompare(REF_MAP, path.join(OUT_DIR, "03-supply-map-1672x941.png"));
    const cmpDec = tryPixelCompare(REF_DECISIONS, path.join(OUT_DIR, "04-decisions-1672x941.png"));

    const report = {
      timestamp: new Date().toISOString(),
      port: PORT,
      perf: {
        map1672: mapPerf1672,
        mapAll15_1672: mapPerfAll15,
        map1920: mapPerf1920,
        map390: mapPerf390,
        decisions1672: decPerf1672,
        decisions1920: decPerf1920,
        decisions390: decPerf390,
      },
      interactions: {
        switchedToWrapNest,
        switchedToPolyTrail,
        all15Count,
        activeCountAfterToggle,
        decisionsSupplierSwitched: decSwitched,
      },
      pins: {
        map1672: mapPins1672,
        map390: mapPins390,
        decisions1672: decPins1672,
        decisions390: decPins390,
      },
      pixelCompare: {
        supplyMap: cmpMap?.result ?? null,
        decisions: cmpDec?.result ?? null,
      },
      errors: {
        consoleErrors,
        pageErrors,
        failedRequests,
      },
    };

    await fs.writeFile(path.join(OUT_DIR, "metrics.json"), JSON.stringify(report, null, 2), "utf8");
    console.log("Wrote reports/frontend/map-review/metrics.json");
    console.log("Errors:", consoleErrors.length, "page:", pageErrors.length, "req:", failedRequests.length);
  } catch (err) {
    console.error(err);
    exitCode = 1;
  } finally {
    await browser.close();
    proc.kill("SIGTERM");
    try {
      execFileSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // already exited
    }
    process.exit(exitCode);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
