/* global AbortSignal, URL, console, document, fetch, performance, process, window */
import { chromium } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_BASE_URL = "http://127.0.0.1:4173";
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "reports", "frontend", "cycles-probe");
const DEFAULT_WARMUP = 1;
const DEFAULT_CYCLES = 10;
const DEFAULT_SETTLE_MS = 900;

const ROUTES = ["factory", "component", "supply-map", "decisions", "futures", "factory-return"];

const GROWTH_RULES = {
  geometries: {
    label: "WebGL geometries (renderer.info.memory.geometries)",
    unit: "count",
    absMinDelta: 5,
    relMinPct: 5,
    minSlopePerCycle: 0.5,
    minSecondHalfDelta: 2,
    plateauMinDelta: 1,
  },
  textures: {
    label: "WebGL textures (renderer.info.memory.textures)",
    unit: "count",
    absMinDelta: 3,
    relMinPct: 5,
    minSlopePerCycle: 0.25,
    minSecondHalfDelta: 1,
    plateauMinDelta: 1,
  },
  domNodes: {
    label: "DOM Nodes (CDP Performance.getMetrics Nodes)",
    unit: "count",
    absMinDelta: 150,
    relMinPct: 10,
    minSlopePerCycle: 15,
    minSecondHalfDelta: 50,
    plateauMinDelta: 40,
  },
  jsEventListeners: {
    label: "JS Event Listeners (CDP Performance.getMetrics JSEventListeners)",
    unit: "count",
    absMinDelta: 100,
    relMinPct: 15,
    minSlopePerCycle: 10,
    minSecondHalfDelta: 40,
    plateauMinDelta: 25,
  },
  jsHeapUsedBytes: {
    label: "JS Heap Used (CDP Performance.getMetrics JSHeapUsedSize after GC)",
    unit: "bytes",
    absMinDelta: 15 * 1024 * 1024,
    relMinPct: 20,
    minSlopePerCycle: 1.5 * 1024 * 1024,
    minSecondHalfDelta: 5 * 1024 * 1024,
    plateauMinDelta: 2 * 1024 * 1024,
    consistentGrowth: {
      minSamples: 6,
      absMinDelta: 3 * 1024 * 1024,
      relMinPct: 15,
      minSlopePerCycle: 350 * 1024,
      minSecondHalfDelta: 1.25 * 1024 * 1024,
      minMonotonicRatio: 0.7,
    },
  },
};

function printUsage() {
  console.log(`FORGE Step 7 10x transition & reset leak verifier

Usage:
  node tests/verify-cycles.mjs [options]

Options:
  --url <url>          Already running local preview URL (default: ${DEFAULT_BASE_URL})
  --out-dir <path>     Output directory (default: reports/frontend/cycles-probe)
  --warmup <n>         Warmup cycles excluded from baseline (default: ${DEFAULT_WARMUP})
  --cycles <n>         Measured complete cycles (default: ${DEFAULT_CYCLES})
  --settle-ms <ms>     Wait after route ready before sampling (default: ${DEFAULT_SETTLE_MS})
  --channel <name>     Chromium channel (default: chrome)
  --headed             Run browser headed instead of headless
  --help               Show this help text

Outputs:
  <out-dir>/cycles-diagnostics.json

Notes:
  Does not start or stop servers, modify production code, or touch dist/.
  Fails on missing checks, WebGL context loss, canvas replacement, reload,
  exceptions, failed requests, HTTP >= 400, reset failure, or sustained
  unbounded resource growth (distinguishing retained cache plateaus).`);
}

function parseNonNegInt(raw, flag) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`${flag} must be a non-negative integer (got "${raw}").`);
  }
  return n;
}

function parseArgs(argv) {
  const opts = {
    url: process.env.FORGE_BASE_URL || DEFAULT_BASE_URL,
    outDir: DEFAULT_OUT_DIR,
    warmup: DEFAULT_WARMUP,
    cycles: DEFAULT_CYCLES,
    settleMs: DEFAULT_SETTLE_MS,
    channel: "chrome",
    headed: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--url") opts.url = next().replace(/\/+$/, "");
    else if (arg === "--out-dir") opts.outDir = path.resolve(next());
    else if (arg === "--warmup") opts.warmup = parseNonNegInt(next(), "--warmup");
    else if (arg === "--cycles") {
      const c = parseNonNegInt(next(), "--cycles");
      if (c < 1) throw new Error("--cycles must be >= 1.");
      opts.cycles = c;
    } else if (arg === "--settle-ms") {
      opts.settleMs = parseNonNegInt(next(), "--settle-ms");
    } else if (arg === "--channel") opts.channel = next().trim();
    else if (arg === "--headed") opts.headed = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  return opts;
}

async function checkServerReachable(baseUrl) {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol in --url "${baseUrl}".`);
  }
  let res;
  try {
    res = await fetch(baseUrl, { signal: AbortSignal.timeout(5000) });
  } catch (err) {
    throw new Error(
      `Preview server not reachable at ${baseUrl}. Start it before running verify-cycles. (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  if (!res.ok) {
    throw new Error(`Preview server at ${baseUrl} responded with HTTP ${res.status}.`);
  }
  return {
    status: res.status,
    host: parsed.host,
    isLoopback:
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1",
  };
}

function linearSlope(values) {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  return denom === 0 ? 0 : (n * sumXY - sumX * sumY) / denom;
}

function analyzeSeries(warmupVal, cycleValues, rule) {
  const valid = cycleValues.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (valid.length < 2) {
    return {
      label: rule.label,
      unit: rule.unit,
      available: false,
      classification: "unavailable",
      values: cycleValues,
      warmupValue: warmupVal ?? null,
    };
  }
  const cycle1 = valid[0];
  const cycleFinal = valid[valid.length - 1];
  const midIdx = Math.floor((valid.length - 1) / 2);
  const midVal = valid[midIdx];
  const min = Math.min(...valid);
  const max = Math.max(...valid);
  const deltaFromCycle1 = cycleFinal - cycle1;
  const deltaPctFromCycle1 =
    cycle1 > 0 ? Number(((deltaFromCycle1 / cycle1) * 100).toFixed(2)) : null;
  const firstHalfDelta = midVal - cycle1;
  const secondHalfDelta = cycleFinal - midVal;
  const slopePerCycle = Number(linearSlope(valid).toFixed(3));
  let monotonicIncreases = 0;
  for (let i = 1; i < valid.length; i += 1) {
    if (valid[i] > valid[i - 1]) monotonicIncreases += 1;
  }

  const meetsAbs = deltaFromCycle1 >= rule.absMinDelta;
  const meetsRel =
    deltaPctFromCycle1 === null ? true : deltaPctFromCycle1 >= rule.relMinPct;
  const meetsSlope = slopePerCycle >= rule.minSlopePerCycle;
  const meetsSecondHalf = secondHalfDelta >= rule.minSecondHalfDelta;
  const monotonicRatio =
    valid.length > 1 ? monotonicIncreases / (valid.length - 1) : 0;

  const cg = rule.consistentGrowth;
  const meetsConsistentLinear = Boolean(
    cg &&
      valid.length >= cg.minSamples &&
      deltaFromCycle1 >= cg.absMinDelta &&
      (deltaPctFromCycle1 === null || deltaPctFromCycle1 >= cg.relMinPct) &&
      slopePerCycle >= cg.minSlopePerCycle &&
      secondHalfDelta >= cg.minSecondHalfDelta &&
      monotonicRatio >= cg.minMonotonicRatio,
  );

  let classification = "stable";
  let growthReason = null;
  if (meetsAbs && meetsRel && meetsSlope && meetsSecondHalf) {
    classification = "suspected_unbounded_growth";
    growthReason = "large_sustained_growth";
  } else if (meetsConsistentLinear) {
    classification = "suspected_unbounded_growth";
    growthReason = "consistent_linear_growth";
  } else if (
    deltaFromCycle1 >= rule.plateauMinDelta ||
    (typeof warmupVal === "number" && cycle1 - warmupVal >= rule.plateauMinDelta)
  ) {
    classification = "retained_cache_plateau";
  }

  return {
    label: rule.label,
    unit: rule.unit,
    available: true,
    classification,
    growthReason,
    warmupValue: warmupVal ?? null,
    cycle1,
    cycleMid: midVal,
    cycleFinal,
    min,
    max,
    deltaFromCycle1,
    deltaPctFromCycle1,
    firstHalfDelta,
    secondHalfDelta,
    slopePerCycle,
    monotonicIncreases,
    monotonicRatio: Number(monotonicRatio.toFixed(2)),
    sampleCount: valid.length,
    values: valid,
    thresholds: {
      absMinDelta: rule.absMinDelta,
      relMinPct: rule.relMinPct,
      minSlopePerCycle: rule.minSlopePerCycle,
      minSecondHalfDelta: rule.minSecondHalfDelta,
      consistentGrowth: rule.consistentGrowth ?? null,
    },
  };
}

async function sampleCdpMetrics(cdp, collectGc) {
  if (!cdp) {
    return { available: false, source: "unavailable", gcRequested: false };
  }
  let gcRequested = false;
  if (collectGc) {
    try {
      await cdp.send("HeapProfiler.collectGarbage");
      gcRequested = true;
    } catch {
      gcRequested = false;
    }
  }
  try {
    const res = await cdp.send("Performance.getMetrics");
    const map = {};
    for (const m of res.metrics || []) {
      map[m.name] = m.value;
    }
    return {
      available: true,
      source: "Chrome CDP Performance.getMetrics",
      gcRequested,
      jsHeapUsedBytes: typeof map.JSHeapUsedSize === "number" ? Math.round(map.JSHeapUsedSize) : null,
      jsHeapTotalBytes: typeof map.JSHeapTotalSize === "number" ? Math.round(map.JSHeapTotalSize) : null,
      domNodes: typeof map.Nodes === "number" ? Math.round(map.Nodes) : null,
      jsEventListeners: typeof map.JSEventListeners === "number" ? Math.round(map.JSEventListeners) : null,
      documents: typeof map.Documents === "number" ? Math.round(map.Documents) : null,
      layoutCount: typeof map.LayoutCount === "number" ? Math.round(map.LayoutCount) : null,
      recalcStyleCount: typeof map.RecalcStyleCount === "number" ? Math.round(map.RecalcStyleCount) : null,
    };
  } catch (err) {
    return {
      available: false,
      source: "Chrome CDP Performance.getMetrics (failed)",
      gcRequested,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function readTelemetryAndCanvas(page, tracker, initBaseline) {
  if (initBaseline) {
    const handle = await page.locator("canvas").first().elementHandle().catch(() => null);
    if (handle) {
      tracker.baselineHandle = handle;
      tracker.baselineEstablished = true;
      tracker.baselineLoadCount = tracker.loadCount;
      await page.evaluate((token) => {
        const c = document.querySelector("canvas");
        window.__forgeCycleToken = token;
        window.__forgeCycleCanvas = c || null;
        window.__forgeCycleContextLost = false;
        window.__forgeCycleContextLostEvents = 0;
        if (c) {
          c.addEventListener("webglcontextlost", () => {
            window.__forgeCycleContextLost = true;
            window.__forgeCycleContextLostEvents += 1;
          });
        }
      }, tracker.runToken);
    }
  }

  let baselineConnected = null;
  if (tracker.baselineHandle) {
    try {
      baselineConnected = await tracker.baselineHandle.evaluate((el) => el.isConnected);
    } catch {
      baselineConnected = false;
    }
  }

  const snap = await page.evaluate((expectedToken) => {
    const canvases = Array.from(document.querySelectorAll("canvas"));
    const first = canvases[0] || null;
    const tokenMatches = window.__forgeCycleToken === expectedToken;
    const baseline = tokenMatches ? window.__forgeCycleCanvas || null : null;
    const perf = window.__FORGE_PERF__ || null;
    return {
      url: window.location.href,
      canvasCount: canvases.length,
      hasCanvas: Boolean(first),
      tokenMatches,
      sameRef: Boolean(baseline && first && first === baseline),
      webglContextLost: Boolean(window.__forgeCycleContextLost),
      webglContextLostEvents: Number(window.__forgeCycleContextLostEvents || 0),
      perf: perf ? JSON.parse(JSON.stringify(perf)) : null,
      clockText: (document.querySelector(".forge-clock")?.textContent || "")
        .replace(/\s+/g, " ")
        .trim(),
      kpiText: (document.querySelector('[data-testid="factory-kpi-bar"]')?.textContent || "")
        .replace(/\s+/g, " ")
        .trim(),
      hasPlaceholder: Boolean(
        document.querySelector('[data-testid="secondary-screen-fallback"]'),
      ),
      hasNonWebglFallback: Boolean(
        document.querySelector('[data-testid="non-webgl-fallback"], [data-testid="non-webgl-supply-map"]'),
      ),
      hasFuturesHud: Boolean(document.querySelector('[data-testid="futures-hud"]')),
    };
  }, tracker.runToken);

  const unexpectedReload = !initBaseline && tracker.loadCount > tracker.baselineLoadCount;
  const baselineLost = Boolean(tracker.baselineHandle) && baselineConnected !== true;
  const canvasReplaced =
    !initBaseline &&
    (unexpectedReload || !snap.tokenMatches || !snap.sameRef || baselineLost);

  return {
    ...snap,
    baselineConnected,
    unexpectedReload,
    canvasReplaced,
    sameCanvas: initBaseline ? snap.hasCanvas : !canvasReplaced,
  };
}

async function waitForRouteSettled(page, routeId, settleMs, expectedPerfMode) {
  await page.waitForTimeout(settleMs);
  await page
    .waitForFunction(
      (mode) => {
        const p = window.__FORGE_PERF__;
        if (!p) return false;
        if (mode === "futures") return p.mode === "futures";
        return typeof p.geometries === "number" && typeof p.textures === "number";
      },
      expectedPerfMode,
      { timeout: 5000 },
    )
    .catch(() => null);
  return routeId;
}

async function waitVisible(page, selector, timeout = 12000) {
  await page.locator(selector).first().waitFor({ state: "visible", timeout });
}

async function resetToDefaultScenario(page) {
  const statusBtn = page.getByRole("button", { name: /simulation status/i });
  await statusBtn.click({ timeout: 12000 });
  const defaultPreset = page.getByRole("button", {
    name: "Film disruption (Default)",
    exact: true,
  });
  await defaultPreset.waitFor({ state: "visible", timeout: 8000 });
  await defaultPreset.click({ timeout: 12000 });
  await page.keyboard.press("Escape");
  await page.waitForURL(/\/factory(?:[?#]|$)/, { timeout: 12000 });
  await waitVisible(page, '[data-testid="factory-kpi-bar"]', 12000);

  const confirm = await page.evaluate(() => {
    const clock = (document.querySelector(".forge-clock")?.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    const kpi = (document.querySelector('[data-testid="factory-kpi-bar"]')?.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    const playPauseAria =
      document.querySelector('[data-testid="play-pause-btn"]')?.getAttribute("aria-label") ||
      null;
    return { clock, kpi, playPauseAria };
  });

  const ok =
    /Day\s*1.*08:05/i.test(confirm.clock) &&
    confirm.kpi.includes("0 / 100") &&
    confirm.kpi.includes("2,00,000") &&
    (confirm.playPauseAria === null || /play\s+simulation/i.test(confirm.playPauseAria));

  return { ok, ...confirm };
}

async function runSingleCycle({
  page,
  cdp,
  tracker,
  cycleIndex,
  isWarmup,
  settleMs,
  peakHeapRef,
}) {
  const label = isWarmup ? "warmup" : `cycle-${cycleIndex}`;
  const cycleStart = performance.now();
  const cycleRecord = {
    index: cycleIndex,
    label,
    isWarmup,
    status: "pending",
    durationMs: 0,
    reset: null,
    routes: {},
    cdpEndOfCycle: null,
    errors: [],
    warnings: [],
  };

  const trackHeap = (routeId, metrics) => {
    if (
      metrics?.available &&
      typeof metrics.jsHeapUsedBytes === "number" &&
      metrics.jsHeapUsedBytes > peakHeapRef.bytes
    ) {
      peakHeapRef.bytes = metrics.jsHeapUsedBytes;
      peakHeapRef.cycle = label;
      peakHeapRef.route = routeId;
      peakHeapRef.gcRequested = metrics.gcRequested;
    }
  };

  const recordRoute = async (routeId, initBaseline, perfMode, transitionMs, collectGc) => {
    await waitForRouteSettled(page, routeId, settleMs, perfMode);
    const snap = await readTelemetryAndCanvas(page, tracker, initBaseline);
    const cdpMetrics = await sampleCdpMetrics(cdp, collectGc);
    trackHeap(routeId, cdpMetrics);

    const routeErrors = [];
    if (!snap.hasCanvas || snap.canvasCount !== 1) {
      routeErrors.push(`${routeId}: expected 1 canvas, found ${snap.canvasCount}.`);
    }
    if (snap.hasNonWebglFallback) {
      routeErrors.push(`${routeId}: non-WebGL fallback rendered.`);
    }
    if (snap.hasPlaceholder) {
      routeErrors.push(`${routeId}: secondary-screen-fallback placeholder rendered.`);
    }
    if (snap.unexpectedReload) {
      routeErrors.push(`${routeId}: unexpected document reload detected.`);
    }
    if (snap.canvasReplaced) {
      routeErrors.push(`${routeId}: WebGL canvas replaced or disconnected.`);
    }
    if (snap.webglContextLost) {
      routeErrors.push(`${routeId}: WebGL context lost (${snap.webglContextLostEvents}).`);
    }
    if (!snap.perf) {
      routeErrors.push(`${routeId}: window.__FORGE_PERF__ unavailable.`);
    }
    if (routeId === "futures" && !snap.hasFuturesHud) {
      routeErrors.push("futures: [data-testid=\"futures-hud\"] missing.");
    }

    cycleRecord.routes[routeId] = {
      url: snap.url,
      transitionMs: Math.round(transitionMs),
      canvasCount: snap.canvasCount,
      sameCanvas: snap.sameCanvas,
      webglContextLost: snap.webglContextLost,
      clockText: snap.clockText,
      telemetry: snap.perf
        ? {
            fps: snap.perf.fps ?? null,
            drawCalls: snap.perf.drawCalls ?? null,
            triangles: snap.perf.triangles ?? null,
            geometries: snap.perf.geometries ?? null,
            textures: snap.perf.textures ?? null,
            mode: snap.perf.mode ?? null,
            viewports: snap.perf.viewports ?? null,
          }
        : null,
      cdp: cdpMetrics,
      errors: routeErrors,
    };
    cycleRecord.errors.push(...routeErrors);
  };

  try {
    // 1. Actual UI reset to default scenario (except very first warmup load before first reset? No, reset every cycle!)
    const tReset = performance.now();
    const resetResult = await resetToDefaultScenario(page);
    const resetMs = performance.now() - tReset;
    cycleRecord.reset = { ...resetResult, durationMs: Math.round(resetMs) };
    if (!resetResult.ok) {
      cycleRecord.errors.push(
        `Reset confirmation failed (clock="${resetResult.clock}", kpi="${resetResult.kpi}", playPauseAria="${resetResult.playPauseAria}").`,
      );
    }
    await recordRoute("factory", isWarmup && cycleIndex === 0, "default", resetMs, false);

    // 2. Factory -> Packaging film component
    const tComp = performance.now();
    const beacon = page.locator('[data-testid="packaging-beacon"]');
    if (await beacon.isVisible().catch(() => false)) {
      await beacon.click({ timeout: 12000 });
    } else {
      await page.locator('[data-testid="inspect-station-btn"]').click({ timeout: 12000 });
    }
    await page.waitForURL(/\/factory\/component\/film(?:[?#]|$)/, { timeout: 12000 });
    await waitVisible(page, '[data-testid="component-inspector"]', 12000);
    await recordRoute("component", false, "default", performance.now() - tComp, false);

    // 3. Component -> Supply Map
    const tMap = performance.now();
    await page.locator('[data-testid="investigate-shortage-btn"]').click({ timeout: 12000 });
    await page.waitForURL(/\/supply-map(?:[?#]|$)/, { timeout: 12000 });
    await waitVisible(page, '[data-testid="risk-intelligence-panel"]', 12000);
    await recordRoute("supply-map", false, "default", performance.now() - tMap, false);

    // 4. Supply Map -> Decisions
    const tDec = performance.now();
    await page.locator('[data-testid="find-alternatives-btn"]').click({ timeout: 12000 });
    await page.waitForURL(/\/decisions\/film(?:[?#]|$)/, { timeout: 12000 });
    await waitVisible(page, '[data-testid="decisions-review-sheet"]', 12000);
    await recordRoute("decisions", false, "default", performance.now() - tDec, false);

    // 5. Decisions -> Futures
    const tFut = performance.now();
    await page.locator('[data-testid="explore-futures-btn"]').click({ timeout: 12000 });
    await page.waitForURL(/\/futures\/film(?:[?#]|$)/, { timeout: 12000 });
    await waitVisible(
      page,
      '[data-testid="futures-hud"], [data-testid="secondary-screen-fallback"]',
      15000,
    ).catch(() => null);
    await recordRoute("futures", false, "futures", performance.now() - tFut, false);

    // 6. Futures -> Factory (nav tab) + post-GC CDP measurement
    const tBack = performance.now();
    await page
      .locator("header nav")
      .getByRole("button", { name: "Factory", exact: true })
      .click({ timeout: 12000 });
    await page.waitForURL(/\/factory(?:[?#]|$)/, { timeout: 12000 });
    await waitVisible(page, '[data-testid="factory-kpi-bar"]', 12000);
    await recordRoute("factory-return", false, "default", performance.now() - tBack, true);

    cycleRecord.cdpEndOfCycle = cycleRecord.routes["factory-return"]?.cdp ?? null;
  } catch (err) {
    cycleRecord.errors.push(err instanceof Error ? err.message : String(err));
  }

  cycleRecord.durationMs = Math.round(performance.now() - cycleStart);
  cycleRecord.status = cycleRecord.errors.length === 0 ? "passed" : "failed";
  return cycleRecord;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  await fs.mkdir(opts.outDir, { recursive: true });
  const serverInfo = await checkServerReachable(opts.url);
  const startedAt = new Date().toISOString();
  console.log(
    `[verify-cycles] url=${opts.url} warmup=${opts.warmup} cycles=${opts.cycles} settleMs=${opts.settleMs} outDir=${opts.outDir}`,
  );

  const browser = await chromium.launch({
    channel: opts.channel,
    headless: !opts.headed,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const pageErrors = [];
  const consoleErrors = [];
  const failedRequests = [];
  const abortedRequests = [];
  const httpErrors = [];
  const cycles = [];
  const peakHeapRef = { bytes: 0, cycle: null, route: null, gcRequested: false };
  const tracker = {
    runToken: crypto.randomUUID(),
    baselineHandle: null,
    baselineEstablished: false,
    baselineLoadCount: 0,
    loadCount: 0,
  };
  let initialLoadMs = null;
  let cdpAvailable = false;

  try {
    const context = await browser.newContext({
      viewport: { width: 1672, height: 941 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();

    let cdp = null;
    try {
      cdp = await context.newCDPSession(page);
      await cdp.send("Performance.enable");
      cdpAvailable = true;
    } catch {
      cdp = null;
      cdpAvailable = false;
    }

    let currentPhase = "startup";
    page.on("pageerror", (err) => {
      pageErrors.push({ phase: currentPhase, message: err.message });
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push({ phase: currentPhase, text: msg.text() });
      }
    });
    page.on("requestfailed", (req) => {
      const errorText = req.failure()?.errorText || "unknown";
      const entry = {
        phase: currentPhase,
        url: req.url(),
        method: req.method(),
        resourceType: req.resourceType(),
        errorText,
      };
      if (errorText === "net::ERR_ABORTED") abortedRequests.push(entry);
      else failedRequests.push(entry);
    });
    page.on("response", (res) => {
      const req = res.request();
      if (
        tracker.baselineEstablished &&
        req.isNavigationRequest() &&
        req.frame() === page.mainFrame()
      ) {
        tracker.loadCount += 1;
      }
      if (res.status() >= 400) {
        httpErrors.push({
          phase: currentPhase,
          url: res.url(),
          status: res.status(),
          resourceType: req.resourceType(),
        });
      }
    });

    // Initial load of /factory
    const t0 = performance.now();
    await page.goto(`${opts.url}/factory`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await waitVisible(page, 'canvas, [data-testid="non-webgl-fallback"]', 30000);
    await waitVisible(page, '[data-testid="factory-kpi-bar"]', 25000);
    initialLoadMs = Math.round(performance.now() - t0);

    // Run warmup cycle(s) then measured cycles.
    const total = opts.warmup + opts.cycles;
    for (let i = 0; i < total; i += 1) {
      const isWarmup = i < opts.warmup;
      const cycleIndex = isWarmup ? i : i - opts.warmup + 1;
      currentPhase = isWarmup ? `warmup-${i}` : `cycle-${cycleIndex}`;
      const rec = await runSingleCycle({
        page,
        cdp,
        tracker,
        cycleIndex,
        isWarmup,
        settleMs: opts.settleMs,
        peakHeapRef,
      });
      cycles.push(rec);

      const ret = rec.routes["factory-return"];
      const geom = ret?.telemetry?.geometries ?? "?";
      const tex = ret?.telemetry?.textures ?? "?";
      const heapMb =
        typeof ret?.cdp?.jsHeapUsedBytes === "number"
          ? `${(ret.cdp.jsHeapUsedBytes / (1024 * 1024)).toFixed(1)}MB`
          : "n/a";
      const nodes = ret?.cdp?.domNodes ?? "?";
      console.log(
        `[verify-cycles] ${rec.label} -> ${rec.status} (${rec.durationMs}ms) | geom=${geom} tex=${tex} heap=${heapMb} nodes=${nodes} errs=${rec.errors.length}`,
      );
    }

    if (tracker.baselineHandle) {
      await tracker.baselineHandle.dispose().catch(() => null);
      tracker.baselineHandle = null;
    }
    await context.close();
  } finally {
    await browser.close();
  }

  // Analyze growth over measured cycles (excluding warmup).
  const warmupCycle = cycles.find((c) => c.isWarmup) ?? null;
  const measuredCycles = cycles.filter((c) => !c.isWarmup);

  const endOfCycleGrowth = {
    geometries: analyzeSeries(
      warmupCycle?.routes["factory-return"]?.telemetry?.geometries,
      measuredCycles.map((c) => c.routes["factory-return"]?.telemetry?.geometries),
      GROWTH_RULES.geometries,
    ),
    textures: analyzeSeries(
      warmupCycle?.routes["factory-return"]?.telemetry?.textures,
      measuredCycles.map((c) => c.routes["factory-return"]?.telemetry?.textures),
      GROWTH_RULES.textures,
    ),
    domNodes: analyzeSeries(
      warmupCycle?.routes["factory-return"]?.cdp?.domNodes,
      measuredCycles.map((c) => c.routes["factory-return"]?.cdp?.domNodes),
      GROWTH_RULES.domNodes,
    ),
    jsEventListeners: analyzeSeries(
      warmupCycle?.routes["factory-return"]?.cdp?.jsEventListeners,
      measuredCycles.map((c) => c.routes["factory-return"]?.cdp?.jsEventListeners),
      GROWTH_RULES.jsEventListeners,
    ),
    jsHeapUsedBytes: analyzeSeries(
      warmupCycle?.routes["factory-return"]?.cdp?.jsHeapUsedBytes,
      measuredCycles.map((c) => c.routes["factory-return"]?.cdp?.jsHeapUsedBytes),
      GROWTH_RULES.jsHeapUsedBytes,
    ),
  };

  const perRouteGrowth = {};
  for (const routeId of ROUTES) {
    perRouteGrowth[routeId] = {
      geometries: analyzeSeries(
        warmupCycle?.routes[routeId]?.telemetry?.geometries,
        measuredCycles.map((c) => c.routes[routeId]?.telemetry?.geometries),
        GROWTH_RULES.geometries,
      ),
      textures: analyzeSeries(
        warmupCycle?.routes[routeId]?.telemetry?.textures,
        measuredCycles.map((c) => c.routes[routeId]?.telemetry?.textures),
        GROWTH_RULES.textures,
      ),
    };
  }

  const suspectedGrowthSet = new Set();
  const retainedPlateausSet = new Set();
  const unavailableMetrics = [];
  for (const [k, v] of Object.entries(endOfCycleGrowth)) {
    if (v.classification === "suspected_unbounded_growth") suspectedGrowthSet.add(`factory-return.${k}`);
    else if (v.classification === "retained_cache_plateau") retainedPlateausSet.add(`factory-return.${k}`);
    else if (v.classification === "unavailable") unavailableMetrics.push(`factory-return.${k}`);
  }
  for (const [routeId, metrics] of Object.entries(perRouteGrowth)) {
    for (const [k, v] of Object.entries(metrics)) {
      if (v.classification === "suspected_unbounded_growth") suspectedGrowthSet.add(`${routeId}.${k}`);
      else if (v.classification === "retained_cache_plateau") retainedPlateausSet.add(`${routeId}.${k}`);
      else if (v.classification === "unavailable") unavailableMetrics.push(`${routeId}.${k}`);
    }
  }
  const suspectedGrowth = Array.from(suspectedGrowthSet);
  const retainedPlateaus = Array.from(retainedPlateausSet);

  const cdpMissingCycles = measuredCycles
    .filter((c) => !c.cdpEndOfCycle?.available)
    .map((c) => c.label);
  const missingTelemetryChecks = [];
  if (!cdpAvailable) missingTelemetryChecks.push("cdp-session-unavailable");
  if (cdpMissingCycles.length > 0) {
    missingTelemetryChecks.push(`cdp-metrics-missing:${cdpMissingCycles.join(",")}`);
  }
  for (const m of unavailableMetrics) {
    missingTelemetryChecks.push(`metric-unavailable:${m}`);
  }

  const avgTransitionMsByRoute = {};
  for (const routeId of ROUTES) {
    const times = measuredCycles
      .map((c) => c.routes[routeId]?.transitionMs)
      .filter((t) => typeof t === "number");
    avgTransitionMsByRoute[routeId] =
      times.length > 0
        ? Math.round(times.reduce((a, b) => a + b, 0) / times.length)
        : null;
  }

  const unexpectedReloads = Math.max(0, tracker.loadCount - tracker.baselineLoadCount);
  const failedCycles = cycles.filter((c) => c.status !== "passed").map((c) => c.label);
  const passed =
    failedCycles.length === 0 &&
    pageErrors.length === 0 &&
    consoleErrors.length === 0 &&
    failedRequests.length === 0 &&
    httpErrors.length === 0 &&
    unexpectedReloads === 0 &&
    suspectedGrowth.length === 0 &&
    missingTelemetryChecks.length === 0 &&
    measuredCycles.length === opts.cycles;

  const report = {
    schemaVersion: 1,
    tool: "tests/verify-cycles.mjs",
    measurementLabels: {
      rendererMemory: "window.__FORGE_PERF__ (Three.js renderer.info.memory geometries/textures)",
      heapAndDom: cdpAvailable
        ? "Chrome CDP Performance.getMetrics (JSHeapUsedSize sampled after HeapProfiler.collectGarbage at end of each cycle)"
        : "Unavailable (CDP session could not attach)",
      loadAndTransitions: "Wall-clock performance.now() in Node Playwright runner",
      growthDistinction:
        "Warmup cycle is excluded from baseline. retained_cache_plateau means values rose early or moderately then flattened in the second half; suspected_unbounded_growth means values exceeded absolute/relative deltas AND linear slope AND continued growing in the second half.",
    },
    startedAt,
    completedAt: new Date().toISOString(),
    config: {
      url: opts.url,
      outDir: opts.outDir,
      warmup: opts.warmup,
      cycles: opts.cycles,
      settleMs: opts.settleMs,
      channel: opts.channel,
      headed: opts.headed,
    },
    server: serverInfo,
    summary: {
      passed,
      initialLoadMs,
      avgTransitionMsByRoute,
      peakJsHeapUsedBytes: peakHeapRef.bytes || null,
      peakJsHeapUsedMB: peakHeapRef.bytes
        ? Number((peakHeapRef.bytes / (1024 * 1024)).toFixed(2))
        : null,
      peakJsHeapLocation: peakHeapRef.cycle
        ? {
            cycle: peakHeapRef.cycle,
            route: peakHeapRef.route,
            gcRequested: peakHeapRef.gcRequested,
          }
        : null,
      cdpAvailable,
      missingTelemetryChecks,
      unexpectedReloads,
      failedCycles,
      suspectedGrowth,
      retainedPlateaus,
      pageErrorCount: pageErrors.length,
      consoleErrorCount: consoleErrors.length,
      failedRequestCount: failedRequests.length,
      abortedRequestCount: abortedRequests.length,
      httpErrorCount: httpErrors.length,
    },
    growthAnalysis: {
      endOfCycle: endOfCycleGrowth,
      perRoute: perRouteGrowth,
    },
    errors: {
      pageErrors,
      consoleErrors,
      failedRequests,
      abortedRequests,
      httpErrors,
    },
    cycles,
  };

  const outPath = path.join(opts.outDir, "cycles-diagnostics.json");
  await fs.writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(`[verify-cycles] Diagnostics written to ${outPath}`);
  console.log(
    `[verify-cycles] passed=${passed} failedCycles=${failedCycles.length} suspectedGrowth=${suspectedGrowth.length} retainedPlateaus=${retainedPlateaus.length} missingTelemetry=${missingTelemetryChecks.length}`,
  );
  if (suspectedGrowth.length > 0) {
    console.log(`[verify-cycles] SUSPECTED GROWTH: ${suspectedGrowth.join(", ")}`);
  }
  if (missingTelemetryChecks.length > 0) {
    console.log(`[verify-cycles] MISSING TELEMETRY: ${missingTelemetryChecks.join(", ")}`);
  }

  if (!passed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(`[verify-cycles] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
