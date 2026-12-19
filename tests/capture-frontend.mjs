/* global AbortSignal, Buffer, URL, console, document, fetch, process, window */
import { chromium } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const DEFAULT_BASE_URL = "http://127.0.0.1:4173";
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, "reports", "frontend");
const DEFAULT_REFS_DIR = path.resolve(REPO_ROOT, "..", "FORGE-Orca", "references");

const REQUIRED_VIEWPORTS = [
  "1672x941",
  "1717x916",
  "1920x1080",
  "1366x768",
  "1440x900",
  "390x844",
];

// Native viewport captured to the output root for tests/compare.ps1 (no resizing or cropping).
const ROOT_CAPTURE_VIEWPORT = {
  factory: "1672x941",
  component: "1672x941",
  "supply-map": "1672x941",
  decisions: "1672x941",
  futures: "1717x916",
};

const JOURNEY_SCREENS = [
  {
    id: "factory",
    fileName: "01-factory.png",
    routePattern: /\/factory(?:[?#]|$)/,
    expectedRoute: "/factory",
  },
  {
    id: "component",
    fileName: "02-component.png",
    routePattern: /\/factory\/component\/film(?:[?#]|$)/,
    expectedRoute: "/factory/component/film",
  },
  {
    id: "supply-map",
    fileName: "03-supply-map.png",
    routePattern: /\/supply-map(?:[?#]|$)/,
    expectedRoute: "/supply-map",
  },
  {
    id: "decisions",
    fileName: "04-decisions.png",
    routePattern: /\/decisions\/film(?:[?#]|$)/,
    expectedRoute: "/decisions/film",
  },
  {
    id: "futures",
    fileName: "05-futures.png",
    routePattern: /\/futures\/film(?:[?#]|$)/,
    expectedRoute: "/futures/film",
  },
];

const VALID_THROUGH = new Set(JOURNEY_SCREENS.map((s) => s.id));

const EXPECTED_FUTURES_FILM_DAY5 = {
  A: { cost: "₹3,150", shipped: "60 / 100", delay: "2 days" },
  B: { cost: "₹3,750", shipped: "100 / 100", delay: "None" },
  C: { cost: "₹3,750", shipped: "80 / 100", delay: "1 day" },
};

function printUsage() {
  console.log(`FORGE Step 7 frontend capture & diagnostics runner

Usage:
  node tests/capture-frontend.mjs [options]

Options:
  --url <url>          Already running local preview/dev URL (default: ${DEFAULT_BASE_URL})
  --out-dir <path>     Output directory (default: reports/frontend)
  --refs-dir <path>    Reference PNG directory (default: ../FORGE-Orca/references)
  --viewports <list>   Comma-separated WxH list (default: ${REQUIRED_VIEWPORTS.join(",")})
  --through <screen>   Last screen to capture: factory|component|supply-map|decisions|futures (default: futures)
  --partial            Allow partial smoke run (subset of screens or viewports)
  --settle-ms <ms>     Wait after screen ready before capture (default: 2200)
  --channel <name>     Chromium channel (default: chrome)
  --headed             Run browser headed instead of headless
  --help               Show this help text

Output layout (no resizing or cropping):
  <out-dir>/01-factory.png     native 1672x941 (for tests/compare.ps1)
  <out-dir>/02-component.png   native 1672x941 (for tests/compare.ps1)
  <out-dir>/03-supply-map.png  native 1672x941 (for tests/compare.ps1)
  <out-dir>/04-decisions.png   native 1672x941 (for tests/compare.ps1)
  <out-dir>/05-futures.png     native 1717x916 (for tests/compare.ps1)
  <out-dir>/1672x941/05-futures.png  retained 1672x941 Futures capture
  <out-dir>/1717x916/01..04-*.png    other native 1717x916 captures
  <out-dir>/<WxH>/01..05-*.png       all other viewports (1920x1080, 1366x768, 1440x900, 390x844)
  <out-dir>/capture-diagnostics.json diagnostics report

Notes:
  Full mode requires all 5 screens through futures and all 6 viewports above,
  and validates every root PNG against the corresponding reference PNG dimensions.
  This script does not start or stop servers, rebuild dist, run Craft comparison,
  or claim Step 7 gate acceptance.`);
}

function parseViewport(token) {
  const match = /^(\d+)x(\d+)$/i.exec(token.trim());
  if (!match) {
    throw new Error(`Invalid viewport "${token}". Expected WxH (e.g. 1672x941).`);
  }
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid viewport dimensions "${token}".`);
  }
  return { width, height, key: `${width}x${height}` };
}

function parseArgs(argv) {
  const opts = {
    url: process.env.FORGE_BASE_URL || DEFAULT_BASE_URL,
    outDir: DEFAULT_OUT_DIR,
    refsDir: DEFAULT_REFS_DIR,
    viewports: REQUIRED_VIEWPORTS.map(parseViewport),
    through: "futures",
    partial: false,
    settleMs: 2200,
    channel: "chrome",
    headed: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextValue = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      i += 1;
      return argv[i];
    };

    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--url") {
      opts.url = nextValue().replace(/\/+$/, "");
    } else if (arg === "--out-dir") {
      opts.outDir = path.resolve(nextValue());
    } else if (arg === "--refs-dir") {
      opts.refsDir = path.resolve(nextValue());
    } else if (arg === "--viewports") {
      const raw = nextValue();
      const parsed = raw
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean)
        .map(parseViewport);
      if (parsed.length === 0) {
        throw new Error("--viewports must include at least one WxH entry.");
      }
      const seen = new Set();
      opts.viewports = parsed.filter((vp) => {
        if (seen.has(vp.key)) return false;
        seen.add(vp.key);
        return true;
      });
    } else if (arg === "--through") {
      const target = nextValue().trim().toLowerCase();
      if (!VALID_THROUGH.has(target)) {
        throw new Error(
          `Invalid --through value "${target}". Expected one of: ${Array.from(VALID_THROUGH).join(", ")}.`,
        );
      }
      opts.through = target;
    } else if (arg === "--partial") {
      opts.partial = true;
    } else if (arg === "--settle-ms") {
      const value = Number(nextValue());
      if (!Number.isFinite(value) || value < 0) {
        throw new Error("--settle-ms must be a non-negative number.");
      }
      opts.settleMs = Math.round(value);
    } else if (arg === "--channel") {
      opts.channel = nextValue().trim();
    } else if (arg === "--headed") {
      opts.headed = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

function getScreenOutputPath(outDir, viewportKey, screen) {
  const isRootTarget = ROOT_CAPTURE_VIEWPORT[screen.id] === viewportKey;
  if (isRootTarget) {
    return path.join(outDir, screen.fileName);
  }
  return path.join(outDir, viewportKey, screen.fileName);
}

function readPngHeaderFromBuffer(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 33 || !buf.subarray(0, 8).equals(sig)) {
    return null;
  }
  const chunkType = buf.subarray(12, 16).toString("ascii");
  if (chunkType !== "IHDR") return null;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
    bitDepth: buf.readUInt8(24),
    colorType: buf.readUInt8(25),
    compression: buf.readUInt8(26),
    filter: buf.readUInt8(27),
    interlace: buf.readUInt8(28),
  };
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function inspectPngBuffer(buf) {
  const header = readPngHeaderFromBuffer(buf);
  if (!header) return null;

  const base = {
    width: header.width,
    height: header.height,
    bytes: buf.length,
    bitDepth: header.bitDepth,
    colorType: header.colorType,
    meanLuma: null,
    stdLuma: null,
    darkPixelRatio: null,
    uniqueSampleColors: null,
    looksBlank: null,
  };

  // Decode standard non-interlaced 8-bit RGB (2) or RGBA (6) PNGs written by Chromium.
  const bpp = header.colorType === 6 ? 4 : header.colorType === 2 ? 3 : 0;
  if (
    header.bitDepth !== 8 ||
    header.interlace !== 0 ||
    header.compression !== 0 ||
    header.filter !== 0 ||
    bpp === 0
  ) {
    return base;
  }

  try {
    const idatParts = [];
    let offset = 8;
    while (offset + 8 <= buf.length) {
      const length = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      if (dataEnd > buf.length) break;
      if (type === "IDAT") {
        idatParts.push(buf.subarray(dataStart, dataEnd));
      } else if (type === "IEND") {
        break;
      }
      offset = dataEnd + 4;
    }

    const raw = zlib.inflateSync(Buffer.concat(idatParts));
    const stride = header.width * bpp;
    const expected = header.height * (stride + 1);
    if (raw.length < expected) return base;

    let prevRow = Buffer.alloc(stride);
    const curRow = Buffer.alloc(stride);
    const stepX = Math.max(1, Math.floor(header.width / 80));
    const stepY = Math.max(1, Math.floor(header.height / 60));

    let count = 0;
    let sum = 0;
    let sumSq = 0;
    let darkCount = 0;
    const unique = new Set();

    for (let y = 0; y < header.height; y += 1) {
      const rowStart = y * (stride + 1);
      const filterType = raw[rowStart];
      const src = rowStart + 1;
      for (let x = 0; x < stride; x += 1) {
        const val = raw[src + x];
        const left = x >= bpp ? curRow[x - bpp] : 0;
        const up = prevRow[x];
        const upLeft = x >= bpp ? prevRow[x - bpp] : 0;
        if (filterType === 0) curRow[x] = val;
        else if (filterType === 1) curRow[x] = (val + left) & 0xff;
        else if (filterType === 2) curRow[x] = (val + up) & 0xff;
        else if (filterType === 3) curRow[x] = (val + ((left + up) >> 1)) & 0xff;
        else if (filterType === 4) curRow[x] = (val + paethPredictor(left, up, upLeft)) & 0xff;
        else return base;
      }

      if (y % stepY === 0) {
        for (let x = 0; x < header.width; x += stepX) {
          const px = x * bpp;
          const r = curRow[px];
          const g = curRow[px + 1];
          const b = curRow[px + 2];
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          count += 1;
          sum += luma;
          sumSq += luma * luma;
          if (luma < 8) darkCount += 1;
          unique.add((r >> 3) * 1024 + (g >> 3) * 32 + (b >> 3));
        }
      }

      prevRow = Buffer.from(curRow);
    }

    if (count > 0) {
      const mean = sum / count;
      const variance = Math.max(0, sumSq / count - mean * mean);
      const std = Math.sqrt(variance);
      const darkRatio = darkCount / count;
      base.meanLuma = Number(mean.toFixed(2));
      base.stdLuma = Number(std.toFixed(2));
      base.darkPixelRatio = Number(darkRatio.toFixed(4));
      base.uniqueSampleColors = unique.size;
      base.looksBlank = std < 1.5 || unique.size <= 2 || darkRatio > 0.99;
    }
  } catch {
    // Keep header metadata only when pixel decoding is unavailable.
  }

  return base;
}

async function readReferenceMetadata(refsDir) {
  const metadata = {};
  for (const screen of JOURNEY_SCREENS) {
    const refPath = path.join(refsDir, screen.fileName);
    const expectedViewport = ROOT_CAPTURE_VIEWPORT[screen.id];
    const [expW, expH] = expectedViewport.split("x").map(Number);
    try {
      const buf = await fs.readFile(refPath);
      const header = readPngHeaderFromBuffer(buf);
      metadata[screen.fileName] = {
        path: refPath,
        exists: true,
        width: header?.width ?? null,
        height: header?.height ?? null,
        expectedRootViewport: expectedViewport,
        matchesRootViewport: header?.width === expW && header?.height === expH,
      };
    } catch {
      metadata[screen.fileName] = {
        path: refPath,
        exists: false,
        width: null,
        height: null,
        expectedRootViewport: expectedViewport,
        matchesRootViewport: false,
      };
    }
  }
  return metadata;
}

async function checkServerReachable(baseUrl) {
  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error(`Invalid --url "${baseUrl}".`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported protocol in --url "${baseUrl}". Use http:// or https://.`);
  }
  let res;
  try {
    res = await fetch(baseUrl, { signal: AbortSignal.timeout(5000) });
  } catch (err) {
    throw new Error(
      `Preview server is not reachable at ${baseUrl}. Start the local preview server before running this script. (${err instanceof Error ? err.message : String(err)})`,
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

async function readLayoutAndOverflow(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const doc = document.documentElement;
    const body = document.body;
    const docScrollWidth = doc.scrollWidth;
    const docScrollHeight = doc.scrollHeight;
    const bodyScrollWidth = body ? body.scrollWidth : 0;
    const bodyScrollHeight = body ? body.scrollHeight : 0;

    const header = document.querySelector("header.forge-header, header");
    const clippedHeaderItems = [];
    if (header) {
      const hr = header.getBoundingClientRect();
      const items = header.querySelectorAll("button, a, .forge-clock, .forge-status-pill");
      for (const el of items) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > Math.min(vw, hr.right) + 2 || r.left < -2) {
          clippedHeaderItems.push({
            text: (el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 60),
            left: Math.round(r.left),
            right: Math.round(r.right),
            viewportWidth: vw,
            headerRight: Math.round(hr.right),
          });
        }
      }
    }

    const overflowContainers = [];
    const candidates = document.querySelectorAll("main, aside, section, header, nav");
    for (const el of candidates) {
      const cs = window.getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden") continue;
      if (el.scrollWidth > el.clientWidth + 2) {
        overflowContainers.push({
          tag: el.tagName.toLowerCase(),
          className: String(el.className || "").slice(0, 60),
          testId: el.getAttribute("data-testid"),
          clientWidth: el.clientWidth,
          scrollWidth: el.scrollWidth,
        });
      }
    }

    return {
      innerWidth: vw,
      innerHeight: vh,
      docScrollWidth,
      docScrollHeight,
      bodyScrollWidth,
      bodyScrollHeight,
      horizontalOverflowPx: Math.max(0, docScrollWidth - vw, bodyScrollWidth - vw),
      verticalOverflowPx: Math.max(0, docScrollHeight - vh, bodyScrollHeight - vh),
      hasHorizontalOverflow:
        docScrollWidth > vw + 1 || bodyScrollWidth > vw + 1,
      hasVerticalOverflow:
        docScrollHeight > vh + 1 || bodyScrollHeight > vh + 1,
      clippedHeaderItems,
      overflowContainers: overflowContainers.slice(0, 12),
    };
  });
}

async function readClockState(page) {
  return page.evaluate(() => {
    const clockEl = document.querySelector(".forge-clock");
    const clockText = clockEl ? clockEl.textContent.replace(/\s+/g, " ").trim() : null;
    const playPause = document.querySelector('[data-testid="play-pause-btn"]');
    const playPauseAria = playPause ? playPause.getAttribute("aria-label") : null;
    const pausedByAria =
      typeof playPauseAria === "string"
        ? /play\s+simulation/i.test(playPauseAria)
        : null;
    return {
      clockText,
      atSeededOpening: clockText ? /Day\s*1.*08:05/i.test(clockText) : null,
      playPauseAria,
      pausedByAria,
    };
  });
}

async function readRendererTelemetry(page) {
  return page.evaluate(() => {
    const perf = window.__FORGE_PERF__;
    if (!perf || typeof perf !== "object") {
      return { available: false, snapshot: null };
    }
    return {
      available: true,
      snapshot: JSON.parse(JSON.stringify(perf)),
    };
  });
}

async function checkCanvasIdentity(page, tracker, isFirstScreen) {
  if (isFirstScreen) {
    const handle = await page.locator("canvas").first().elementHandle().catch(() => null);
    if (handle) {
      tracker.baselineHandle = handle;
      tracker.baselineEstablished = true;
      tracker.baselineLoadCount = tracker.loadCount;
      await page.evaluate((token) => {
        const c = document.querySelector("canvas");
        window.__forgeCaptureRunToken = token;
        window.__forgeCaptureCanvas = c || null;
        window.__forgeCaptureContextLost = false;
        if (c) {
          c.addEventListener("webglcontextlost", () => {
            window.__forgeCaptureContextLost = true;
          });
        }
      }, tracker.runToken);
    }
  }

  let handleConnected = null;
  if (tracker.baselineHandle) {
    try {
      handleConnected = await tracker.baselineHandle.evaluate((el) => el.isConnected);
    } catch {
      handleConnected = false;
    }
  }

  const pageCanvas = await page.evaluate((expectedToken) => {
    const canvases = Array.from(document.querySelectorAll("canvas"));
    const firstCanvas = canvases[0] || null;
    const rect = firstCanvas ? firstCanvas.getBoundingClientRect() : null;
    const tokenMatches = window.__forgeCaptureRunToken === expectedToken;
    const baseline = tokenMatches ? window.__forgeCaptureCanvas || null : null;
    const sameRef = Boolean(baseline && firstCanvas && firstCanvas === baseline);
    const webglContextLost = Boolean(window.__forgeCaptureContextLost);

    return {
      canvasCount: canvases.length,
      hasCanvas: Boolean(firstCanvas),
      tokenMatches,
      sameRef,
      webglContextLost,
      box: rect
        ? {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          }
        : null,
      bufferWidth: firstCanvas ? firstCanvas.width : null,
      bufferHeight: firstCanvas ? firstCanvas.height : null,
    };
  }, tracker.runToken);

  const unexpectedReload =
    !isFirstScreen && tracker.loadCount > tracker.baselineLoadCount;
  const baselineLost = Boolean(tracker.baselineHandle) && handleConnected !== true;
  const sameCanvas =
    !unexpectedReload &&
    pageCanvas.tokenMatches &&
    pageCanvas.sameRef &&
    !baselineLost;
  const canvasReplaced =
    !isFirstScreen &&
    (unexpectedReload ||
      !pageCanvas.tokenMatches ||
      !pageCanvas.sameRef ||
      baselineLost);

  return {
    canvasCount: pageCanvas.canvasCount,
    hasCanvas: pageCanvas.hasCanvas,
    sameCanvas: isFirstScreen ? pageCanvas.hasCanvas : sameCanvas,
    baselineConnected: handleConnected,
    tokenMatches: pageCanvas.tokenMatches,
    unexpectedReload,
    reloadCountSinceBaseline: Math.max(0, tracker.loadCount - tracker.baselineLoadCount),
    canvasReplaced,
    webglContextLost: pageCanvas.webglContextLost,
    box: pageCanvas.box,
    bufferWidth: pageCanvas.bufferWidth,
    bufferHeight: pageCanvas.bufferHeight,
  };
}

async function inspectFuturesDetails(page, viewport) {
  const details = {
    hudVisible: false,
    blockedCardVisible: false,
    subtitle: null,
    subtitleAtDay5: false,
    scrubberValue: null,
    day5AriaCurrent: null,
    timelineAtDay5: false,
    cards: {},
    viewports: {},
    restingPaintedViewports: null,
    perPaneChecks: {},
    errors: [],
    warnings: [],
  };

  details.hudVisible = await page
    .locator('[data-testid="futures-hud"]')
    .isVisible()
    .catch(() => false);
  if (!details.hudVisible) {
    details.errors.push('Missing [data-testid="futures-hud"] container on Futures route.');
    return details;
  }

  details.blockedCardVisible = await page
    .locator('[data-testid="futures-blocked-card"]')
    .isVisible()
    .catch(() => false);
  if (details.blockedCardVisible) {
    const blockedText = await page
      .locator('[data-testid="futures-blocked-card"]')
      .innerText()
      .catch(() => "");
    details.errors.push(`Futures comparison blocked: ${blockedText.replace(/\s+/g, " ").trim()}`);
    return details;
  }

  details.subtitle = await page
    .locator('[data-testid="futures-subtitle"]')
    .innerText()
    .then((t) => t.replace(/\s+/g, " ").trim())
    .catch(() => null);
  details.subtitleAtDay5 = Boolean(
    details.subtitle && /Packaging film/i.test(details.subtitle) && /Day 5 forecast/i.test(details.subtitle),
  );
  if (!details.subtitleAtDay5) {
    details.errors.push(
      `Expected Futures subtitle to contain "Packaging film" and "Day 5 forecast", got "${details.subtitle}".`,
    );
  }

  details.scrubberValue = await page
    .locator('[data-testid="futures-scrubber"]')
    .inputValue()
    .catch(() => null);
  details.day5AriaCurrent = await page
    .locator('[data-testid="futures-day-5"]')
    .getAttribute("aria-current")
    .catch(() => null);
  details.timelineAtDay5 =
    Number(details.scrubberValue) === 100 && details.day5AriaCurrent === "step";
  if (!details.timelineAtDay5) {
    details.errors.push(
      `Expected Futures timeline at Day 5 (scrubber=100, day-5 aria-current="step"), got scrubber=${details.scrubberValue}, aria-current=${details.day5AriaCurrent}.`,
    );
  }

  // Wait for Futures triptych renderer telemetry before verifying mode/viewports.
  await page
    .waitForFunction(
      () => window.__FORGE_PERF__?.mode === "futures",
      undefined,
      { timeout: 4000 },
    )
    .catch(() => null);

  const restingPerf = await readRendererTelemetry(page);
  details.restingPaintedViewports =
    typeof restingPerf.snapshot?.viewports === "number"
      ? restingPerf.snapshot.viewports
      : null;

  if (!restingPerf.available) {
    details.errors.push("Renderer telemetry window.__FORGE_PERF__ unavailable on Futures route.");
  } else if (restingPerf.snapshot?.mode !== "futures") {
    details.errors.push(
      `Expected window.__FORGE_PERF__.mode === "futures", got "${String(restingPerf.snapshot?.mode)}".`,
    );
  } else if (viewport.width >= 900) {
    if (details.restingPaintedViewports !== 3) {
      details.errors.push(
        `Expected 3 painted Futures scissor viewports on ${viewport.key}, got ${String(details.restingPaintedViewports)}.`,
      );
    }
    const perPaneDraws = restingPerf.snapshot?.perPaneDraws;
    const perPaneTris = restingPerf.snapshot?.perPaneTriangles;
    for (let i = 0; i < 3; i += 1) {
      const id = ["A", "B", "C"][i];
      const draws = Array.isArray(perPaneDraws) ? perPaneDraws[i] : null;
      const tris = Array.isArray(perPaneTris) ? perPaneTris[i] : null;
      details.perPaneChecks[id] = { draws, triangles: tris, checkedViaScroll: false };
      if (!draws || draws <= 0 || !tris || tris <= 0) {
        details.errors.push(
          `Futures pane ${id} did not report rendered geometry (draws=${String(draws)}, triangles=${String(tris)}).`,
        );
      }
    }
  } else if (
    details.restingPaintedViewports === null ||
    details.restingPaintedViewports < 1
  ) {
    details.errors.push(
      `Expected at least 1 painted Futures viewport at resting scroll on ${viewport.key}, got ${String(details.restingPaintedViewports)}.`,
    );
  }

  for (const id of ["A", "B", "C"]) {
    const expected = EXPECTED_FUTURES_FILM_DAY5[id];
    const cardLoc = page.locator(`[data-testid="future-card-${id}"]`);
    const cardCount = await cardLoc.count().catch(() => 0);
    if (cardCount !== 1) {
      details.cards[id] = { present: false };
      details.errors.push(`Expected 1 [data-testid="future-card-${id}"], found ${cardCount}.`);
      continue;
    }

    const cost = await page
      .locator(`[data-testid="future-cost-${id}"]`)
      .innerText()
      .then((t) => t.replace(/\s+/g, " ").trim())
      .catch(() => null);
    const shipped = await page
      .locator(`[data-testid="future-shipped-${id}"]`)
      .innerText()
      .then((t) => t.replace(/\s+/g, " ").trim())
      .catch(() => null);
    const delay = await page
      .locator(`[data-testid="future-delay-${id}"]`)
      .innerText()
      .then((t) => t.replace(/\s+/g, " ").trim())
      .catch(() => null);

    const costOk = cost === expected.cost;
    const shippedOk = shipped === expected.shipped;
    const delayOk = delay === expected.delay;

    details.cards[id] = {
      present: true,
      cost,
      shipped,
      delay,
      expected,
      matches: costOk && shippedOk && delayOk,
    };

    if (!costOk) {
      details.errors.push(`Branch ${id} cost mismatch: expected "${expected.cost}", got "${cost}".`);
    }
    if (!shippedOk) {
      details.errors.push(`Branch ${id} shipped mismatch: expected "${expected.shipped}", got "${shipped}".`);
    }
    if (!delayOk) {
      details.errors.push(`Branch ${id} delay mismatch: expected "${expected.delay}", got "${delay}".`);
    }

    const vpLoc = page.locator(`[data-testid="future-viewport-${id}"]`);
    const vpCount = await vpLoc.count().catch(() => 0);
    if (vpCount !== 1) {
      details.viewports[id] = { present: false };
      details.errors.push(`Expected 1 [data-testid="future-viewport-${id}"], found ${vpCount}.`);
    } else {
      const box = await vpLoc.boundingBox().catch(() => null);
      const sizedOk = Boolean(box && box.width >= 80 && box.height >= 80);
      details.viewports[id] = {
        present: true,
        box: box
          ? {
              x: Math.round(box.x),
              y: Math.round(box.y),
              width: Math.round(box.width),
              height: Math.round(box.height),
            }
          : null,
        sizedOk,
      };
      if (!sizedOk) {
        details.errors.push(
          `Futures viewport ${id} bounding box too small or missing: ${JSON.stringify(box)}.`,
        );
      }
    }
  }

  return details;
}

async function verifyMobileFuturesPanesByScrolling(page, futuresDetails) {
  const paneIds = ["A", "B", "C"];
  for (let i = 0; i < paneIds.length; i += 1) {
    const id = paneIds[i];
    const vpLoc = page.locator(`[data-testid="future-viewport-${id}"]`);
    if ((await vpLoc.count().catch(() => 0)) !== 1) continue;
    await vpLoc.scrollIntoViewIfNeeded({ timeout: 8000 }).catch(() => null);
    await page.waitForTimeout(750);
    await page
      .waitForFunction(
        (idx) => {
          const p = window.__FORGE_PERF__;
          return (
            p?.mode === "futures" &&
            Array.isArray(p.perPaneDraws) &&
            p.perPaneDraws[idx] > 0
          );
        },
        i,
        { timeout: 2500 },
      )
      .catch(() => null);
    const perf = await readRendererTelemetry(page);
    const draws = Array.isArray(perf.snapshot?.perPaneDraws)
      ? perf.snapshot.perPaneDraws[i]
      : null;
    const tris = Array.isArray(perf.snapshot?.perPaneTriangles)
      ? perf.snapshot.perPaneTriangles[i]
      : null;
    futuresDetails.perPaneChecks[id] = {
      draws,
      triangles: tris,
      paintedAtScroll: perf.snapshot?.viewports ?? null,
      checkedViaScroll: true,
    };
    if (!draws || draws <= 0 || !tris || tris <= 0) {
      futuresDetails.errors.push(
        `Futures pane ${id} did not render geometry after scrolling into view (draws=${String(draws)}, triangles=${String(tris)}).`,
      );
    }
  }
  await page.evaluate(() => {
    const hud = document.querySelector('[data-testid="futures-hud"]');
    if (hud) hud.scrollTop = 0;
    window.scrollTo(0, 0);
  });
}

async function captureAndInspectScreen({
  page,
  tracker,
  screen,
  outDir,
  refsMeta,
  viewport,
  isFirstScreen,
  settleMs,
  navigationTrigger,
}) {
  const startedAt = new Date().toISOString();
  const outPath = getScreenOutputPath(outDir, viewport.key, screen);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  const isRootCapture = ROOT_CAPTURE_VIEWPORT[screen.id] === viewport.key;

  const record = {
    id: screen.id,
    fileName: screen.fileName,
    expectedRoute: screen.expectedRoute,
    actualUrl: page.url(),
    navigationTrigger,
    isRootCapture,
    startedAt,
    completedAt: null,
    status: "pending",
    capturedPath: null,
    placeholderDetected: false,
    nonWebglFallback: false,
    missing: false,
    clock: null,
    canvas: null,
    overflow: null,
    telemetry: { available: false, snapshot: null },
    futuresDetails: null,
    imageStats: null,
    reference: null,
    errors: [],
    warnings: [],
  };

  const ref = refsMeta[screen.fileName];
  if (isRootCapture) {
    record.reference = ref
      ? {
          exists: ref.exists,
          width: ref.width,
          height: ref.height,
          expectedRootViewport: ref.expectedRootViewport,
          matchesRootViewport: ref.matchesRootViewport,
        }
      : null;
    if (!ref?.exists) {
      record.errors.push(`Reference PNG missing at ${path.join("references", screen.fileName)}.`);
    } else if (!ref.matchesRootViewport) {
      record.errors.push(
        `Reference ${screen.fileName} is ${ref.width}x${ref.height}, expected ${viewport.key}.`,
      );
    }
  }

  try {
    const urlMatches = screen.routePattern.test(page.url());
    if (!urlMatches) {
      record.errors.push(`Expected route ${screen.expectedRoute}, got ${page.url()}`);
    }

    const nonWebglVisible = await page
      .locator('[data-testid="non-webgl-fallback"], [data-testid="non-webgl-supply-map"]')
      .first()
      .isVisible()
      .catch(() => false);
    if (nonWebglVisible) {
      record.nonWebglFallback = true;
      record.errors.push("Non-WebGL fallback rendered instead of live 3D canvas.");
    }

    if (screen.id === "futures") {
      const placeholderVisible = await page
        .locator('[data-testid="secondary-screen-fallback"]')
        .isVisible()
        .catch(() => false);
      if (placeholderVisible) {
        record.placeholderDetected = true;
        record.missing = true;
        record.errors.push(
          "Futures route rendered secondary-screen-fallback placeholder instead of Parallel Futures triptych.",
        );
        const placeholderPath = path.join(
          path.dirname(outPath),
          "05-futures-placeholder.png",
        );
        await page.screenshot({ path: placeholderPath, fullPage: false });
        record.capturedPath = placeholderPath;
        record.clock = await readClockState(page);
        record.canvas = await checkCanvasIdentity(page, tracker, false);
        record.overflow = await readLayoutAndOverflow(page);
        record.status = "missing";
        record.completedAt = new Date().toISOString();
        return record;
      }
    }

    if (settleMs > 0) {
      await page.waitForTimeout(settleMs);
    }

    if (!record.nonWebglFallback) {
      await page
        .waitForFunction(
          () => Boolean(window.__FORGE_PERF__),
          undefined,
          { timeout: 2500 },
        )
        .catch(() => null);
    }

    if (screen.id === "futures") {
      record.futuresDetails = await inspectFuturesDetails(page, viewport);
      record.errors.push(...record.futuresDetails.errors);
      record.warnings.push(...record.futuresDetails.warnings);
    }

    record.actualUrl = page.url();
    record.clock = await readClockState(page);
    record.canvas = await checkCanvasIdentity(page, tracker, isFirstScreen);
    record.overflow = await readLayoutAndOverflow(page);
    record.telemetry = await readRendererTelemetry(page);

    if (!record.canvas.hasCanvas || record.canvas.canvasCount === 0) {
      record.errors.push("No <canvas> element present.");
    } else if (record.canvas.canvasCount !== 1) {
      record.errors.push(`Expected 1 <canvas> element, found ${record.canvas.canvasCount}.`);
    }
    if (record.canvas.unexpectedReload) {
      record.errors.push(
        `Unexpected document reload detected (${record.canvas.reloadCountSinceBaseline} reload(s) after /factory load).`,
      );
    }
    if (record.canvas.canvasReplaced) {
      record.errors.push("Unexpected WebGL canvas replacement or loss detected during continuous journey.");
    }
    if (record.canvas.webglContextLost) {
      record.errors.push("WebGL context lost on captured canvas.");
    }
    if (record.canvas.box && (record.canvas.box.width < 100 || record.canvas.box.height < 100)) {
      record.errors.push(
        `Canvas bounding box too small (${record.canvas.box.width}x${record.canvas.box.height}).`,
      );
    }

    // Require paused seeded opening clock (Day 1 · 08:05) wherever shown.
    if (record.clock.clockText === null) {
      record.errors.push("Clock readout (.forge-clock) is missing.");
    } else if (record.clock.atSeededOpening !== true) {
      record.errors.push(
        `Expected paused opening clock Day 1 · 08:05, observed "${record.clock.clockText}".`,
      );
    }
    if (record.clock.pausedByAria === false) {
      record.errors.push(
        `Clock must remain paused at seeded opening (play-pause aria-label: "${record.clock.playPauseAria}").`,
      );
    }

    if (record.overflow.hasHorizontalOverflow) {
      record.warnings.push(
        `Horizontal overflow detected: +${record.overflow.horizontalOverflowPx}px.`,
      );
    }
    if (record.overflow.clippedHeaderItems.length > 0) {
      record.warnings.push(
        `${record.overflow.clippedHeaderItems.length} header item(s) extend past viewport/header bounds.`,
      );
    }

    // Capture resting viewport frame natively (no resizing or cropping).
    const pngBuffer = await page.screenshot({ path: outPath, fullPage: false });
    record.capturedPath = outPath;
    record.imageStats = inspectPngBuffer(pngBuffer);
    if (!record.imageStats) {
      record.errors.push("Captured file is not a valid PNG.");
    } else {
      if (
        record.imageStats.width !== viewport.width ||
        record.imageStats.height !== viewport.height
      ) {
        record.errors.push(
          `Captured PNG dimensions ${record.imageStats.width}x${record.imageStats.height} do not match native viewport ${viewport.key}.`,
        );
      }
      if (isRootCapture && ref?.exists) {
        if (
          record.imageStats.width !== ref.width ||
          record.imageStats.height !== ref.height
        ) {
          record.errors.push(
            `Captured root PNG ${record.imageStats.width}x${record.imageStats.height} does not match reference ${ref.width}x${ref.height}.`,
          );
        }
      }
      if (record.imageStats.looksBlank) {
        record.errors.push(
          `Captured PNG appears blank/black (meanLuma=${record.imageStats.meanLuma}, stdLuma=${record.imageStats.stdLuma}, darkRatio=${record.imageStats.darkPixelRatio}).`,
        );
      }
    }

    // On narrow viewports, verify stacked Futures panes render when scrolled into view (after resting screenshot).
    if (
      screen.id === "futures" &&
      viewport.width < 900 &&
      record.futuresDetails?.hudVisible &&
      !record.futuresDetails?.blockedCardVisible
    ) {
      await verifyMobileFuturesPanesByScrolling(page, record.futuresDetails);
      const scrollErrors = record.futuresDetails.errors.filter((e) =>
        e.includes("after scrolling into view"),
      );
      record.errors.push(...scrollErrors);
    }

    record.status = record.errors.length === 0 ? "passed" : "failed";
  } catch (err) {
    record.status = "failed";
    record.errors.push(err instanceof Error ? err.message : String(err));
  }

  record.completedAt = new Date().toISOString();
  return record;
}

async function clickWithScroll(locator, timeout = 12000) {
  await locator.waitFor({ state: "attached", timeout });
  await locator.scrollIntoViewIfNeeded({ timeout }).catch(() => null);
  await locator.waitFor({ state: "visible", timeout });
  await locator.click({ timeout });
}

async function runViewportJourney({ browser, viewport, opts, refsMeta, targetScreens }) {
  const vpReport = {
    viewport: viewport.key,
    width: viewport.width,
    height: viewport.height,
    status: "pending",
    freshContext: true,
    singleCanvasThroughout: null,
    unexpectedDocumentReloads: 0,
    screens: {},
    pageErrors: [],
    consoleErrors: [],
    failedRequests: [],
    abortedRequests: [],
    httpErrors: [],
    journeyError: null,
  };

  let currentPhase = "startup";
  const tracker = {
    runToken: crypto.randomUUID(),
    baselineHandle: null,
    baselineEstablished: false,
    baselineLoadCount: 0,
    loadCount: 0,
  };

  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 1,
  });

  try {
    const page = await context.newPage();

    page.on("pageerror", (err) => {
      vpReport.pageErrors.push({
        screen: currentPhase,
        message: err.message,
        stack: err.stack ? err.stack.split("\n").slice(0, 4).join("\n") : null,
      });
    });

    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const loc = msg.location();
        vpReport.consoleErrors.push({
          screen: currentPhase,
          text: msg.text(),
          url: loc?.url || null,
          lineNumber: loc?.lineNumber ?? null,
        });
      }
    });

    page.on("requestfailed", (req) => {
      const errorText = req.failure()?.errorText || "unknown";
      const entry = {
        screen: currentPhase,
        url: req.url(),
        method: req.method(),
        resourceType: req.resourceType(),
        errorText,
      };
      if (errorText === "net::ERR_ABORTED") {
        vpReport.abortedRequests.push(entry);
      } else {
        vpReport.failedRequests.push(entry);
      }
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
        vpReport.httpErrors.push({
          screen: currentPhase,
          url: res.url(),
          status: res.status(),
          statusText: res.statusText(),
          resourceType: req.resourceType(),
        });
      }
    });

    const wantedIds = new Set(targetScreens.map((s) => s.id));
    const screenById = Object.fromEntries(JOURNEY_SCREENS.map((s) => [s.id, s]));

    // 1. Factory
    currentPhase = "factory";
    await page.goto(`${opts.url}/factory`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await page.waitForSelector('canvas, [data-testid="non-webgl-fallback"]', {
      timeout: 30000,
    });
    await page
      .waitForSelector('[data-testid="packaging-beacon"], [data-testid="inspect-station-btn"]', {
        timeout: 25000,
      })
      .catch(() => null);

    vpReport.screens.factory = await captureAndInspectScreen({
      page,
      tracker,
      screen: screenById.factory,
      outDir: opts.outDir,
      refsMeta,
      viewport,
      isFirstScreen: true,
      settleMs: opts.settleMs,
      navigationTrigger: "goto:/factory",
    });

    // 2. Factory -> Packaging film component
    if (wantedIds.has("component")) {
      currentPhase = "component";
      let trigger = "packaging-beacon";
      const beacon = page.locator('[data-testid="packaging-beacon"]');
      const inspectBtn = page.locator('[data-testid="inspect-station-btn"]');
      const beaconVisible = await beacon.isVisible().catch(() => false);
      if (beaconVisible) {
        await beacon.click({ timeout: 12000 });
      } else {
        trigger = "inspect-station-btn";
        await clickWithScroll(inspectBtn, 12000);
      }
      await page.waitForURL(screenById.component.routePattern, { timeout: 12000 });
      await page
        .waitForSelector('[data-testid="component-inspector"]', { timeout: 15000 })
        .catch(() => null);

      vpReport.screens.component = await captureAndInspectScreen({
        page,
        tracker,
        screen: screenById.component,
        outDir: opts.outDir,
        refsMeta,
        viewport,
        isFirstScreen: false,
        settleMs: opts.settleMs,
        navigationTrigger: trigger,
      });
    }

    // 3. Packaging film component -> Supply Map
    if (wantedIds.has("supply-map")) {
      currentPhase = "supply-map";
      await clickWithScroll(page.locator('[data-testid="investigate-shortage-btn"]'), 12000);
      await page.waitForURL(screenById["supply-map"].routePattern, { timeout: 12000 });
      await page
        .waitForSelector('[data-testid="risk-intelligence-panel"]', { timeout: 15000 })
        .catch(() => null);
      await page
        .waitForSelector('[data-testid="depot-label-flexora"], [data-testid="find-alternatives-btn"]', {
          timeout: 15000,
        })
        .catch(() => null);

      vpReport.screens["supply-map"] = await captureAndInspectScreen({
        page,
        tracker,
        screen: screenById["supply-map"],
        outDir: opts.outDir,
        refsMeta,
        viewport,
        isFirstScreen: false,
        settleMs: opts.settleMs,
        navigationTrigger: "investigate-shortage-btn",
      });
    }

    // 4. Supply Map -> Decisions
    if (wantedIds.has("decisions")) {
      currentPhase = "decisions";
      await clickWithScroll(page.locator('[data-testid="find-alternatives-btn"]'), 12000);
      await page.waitForURL(screenById.decisions.routePattern, { timeout: 12000 });
      await page
        .waitForSelector('[data-testid="decisions-review-sheet"]', { timeout: 15000 })
        .catch(() => null);

      const decisionsRecord = await captureAndInspectScreen({
        page,
        tracker,
        screen: screenById.decisions,
        outDir: opts.outDir,
        refsMeta,
        viewport,
        isFirstScreen: false,
        settleMs: opts.settleMs,
        navigationTrigger: "find-alternatives-btn",
      });
      decisionsRecord.exploreFuturesButtonCount = await page
        .locator('[data-testid="explore-futures-btn"]')
        .count()
        .catch(() => 0);
      vpReport.screens.decisions = decisionsRecord;
    }

    // 5. Decisions -> Futures
    if (wantedIds.has("futures")) {
      currentPhase = "futures";
      await clickWithScroll(page.locator('[data-testid="explore-futures-btn"]'), 12000);
      await page.waitForURL(screenById.futures.routePattern, { timeout: 12000 });
      await page
        .waitForSelector(
          '[data-testid="futures-hud"], [data-testid="secondary-screen-fallback"]',
          { timeout: 15000 },
        )
        .catch(() => null);

      vpReport.screens.futures = await captureAndInspectScreen({
        page,
        tracker,
        screen: screenById.futures,
        outDir: opts.outDir,
        refsMeta,
        viewport,
        isFirstScreen: false,
        settleMs: opts.settleMs,
        navigationTrigger: "explore-futures-btn",
      });
    }
  } catch (err) {
    vpReport.journeyError = {
      screen: currentPhase,
      message: err instanceof Error ? err.message : String(err),
    };
    for (const screen of targetScreens) {
      if (!vpReport.screens[screen.id]) {
        vpReport.screens[screen.id] = {
          id: screen.id,
          fileName: screen.fileName,
          expectedRoute: screen.expectedRoute,
          status: "missing",
          missing: true,
          errors: [`Not reached because journey failed at "${currentPhase}".`],
          warnings: [],
        };
      }
    }
  } finally {
    await context.close();
  }

  vpReport.unexpectedDocumentReloads = Math.max(
    0,
    tracker.loadCount - tracker.baselineLoadCount,
  );

  const capturedRecords = targetScreens
    .map((s) => vpReport.screens[s.id])
    .filter(Boolean);
  const canvasChecks = capturedRecords
    .filter((r) => r.canvas && r.id !== "factory" && !r.missing)
    .map((r) => r.canvas.sameCanvas);
  vpReport.singleCanvasThroughout =
    vpReport.unexpectedDocumentReloads > 0
      ? false
      : canvasChecks.length === 0
        ? null
        : canvasChecks.every((ok) => ok === true);

  const hasScreenFailures = capturedRecords.some((r) => r.status !== "passed");
  const hasMissing = targetScreens.some(
    (s) => !vpReport.screens[s.id] || vpReport.screens[s.id].missing,
  );
  const hasErrors =
    Boolean(vpReport.journeyError) ||
    vpReport.unexpectedDocumentReloads > 0 ||
    vpReport.pageErrors.length > 0 ||
    vpReport.consoleErrors.length > 0 ||
    vpReport.failedRequests.length > 0 ||
    vpReport.httpErrors.length > 0 ||
    hasScreenFailures ||
    hasMissing;

  vpReport.status = hasErrors ? "failed" : "passed";
  return vpReport;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const throughIndex = JOURNEY_SCREENS.findIndex((s) => s.id === opts.through);
  const targetScreens = JOURNEY_SCREENS.slice(0, throughIndex + 1);
  const isFullScreenSet = opts.through === "futures";
  const requestedViewportKeys = new Set(opts.viewports.map((v) => v.key));
  const missingRequiredViewports = REQUIRED_VIEWPORTS.filter(
    (k) => !requestedViewportKeys.has(k),
  );
  const isFullViewportMatrix = missingRequiredViewports.length === 0;
  const mode = opts.partial ? "partial" : "full";

  // Prevent incomplete screen or viewport sets from running or passing as full mode.
  if (mode === "full") {
    if (!isFullScreenSet) {
      throw new Error(
        `Full mode requires --through futures (got "${opts.through}"). Pass --partial for a smoke subset.`,
      );
    }
    if (!isFullViewportMatrix) {
      throw new Error(
        `Full mode requires all viewports (${REQUIRED_VIEWPORTS.join(", ")}). Missing: ${missingRequiredViewports.join(", ")}. Pass --partial for a subset.`,
      );
    }
  }

  await fs.mkdir(opts.outDir, { recursive: true });
  const serverInfo = await checkServerReachable(opts.url);
  const refsMeta = await readReferenceMetadata(opts.refsDir);

  const referenceValidationErrors = [];
  if (mode === "full") {
    for (const screen of JOURNEY_SCREENS) {
      const ref = refsMeta[screen.fileName];
      if (!ref?.exists) {
        referenceValidationErrors.push(`Missing reference PNG: ${screen.fileName}`);
      } else if (!ref.matchesRootViewport) {
        referenceValidationErrors.push(
          `Reference ${screen.fileName} is ${ref.width}x${ref.height}, expected ${ROOT_CAPTURE_VIEWPORT[screen.id]}.`,
        );
      }
    }
  }

  const startedAt = new Date().toISOString();
  console.log(
    `[capture-frontend] mode=${mode} url=${opts.url} through=${opts.through} viewports=${opts.viewports.map((v) => v.key).join(",")} outDir=${opts.outDir}`,
  );
  if (!serverInfo.isLoopback) {
    console.warn(
      `[capture-frontend] WARNING: target host ${serverInfo.host} is not loopback.`,
    );
  }

  const browser = await chromium.launch({
    channel: opts.channel,
    headless: !opts.headed,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
  });

  const viewportReports = [];
  try {
    for (const viewport of opts.viewports) {
      console.log(`[capture-frontend] Viewport ${viewport.key} (fresh context)...`);
      const vpReport = await runViewportJourney({
        browser,
        viewport,
        opts,
        refsMeta,
        targetScreens,
      });
      viewportReports.push(vpReport);

      const summary = targetScreens
        .map((s) => {
          const r = vpReport.screens[s.id];
          const tel = r?.telemetry?.available
            ? `fps=${r.telemetry.snapshot?.fps ?? "?"},dc=${r.telemetry.snapshot?.drawCalls ?? "?"}`
            : "telemetry=n/a";
          return `${s.id}:${r?.status ?? "missing"}(${tel})`;
        })
        .join(" ");
      console.log(`[capture-frontend] ${viewport.key} -> ${vpReport.status} | ${summary}`);
    }
  } finally {
    await browser.close();
  }

  const missingInFullMode = [];
  if (mode === "full") {
    for (const vpReport of viewportReports) {
      for (const screen of JOURNEY_SCREENS) {
        const rec = vpReport.screens[screen.id];
        if (!rec || rec.missing || rec.status === "missing") {
          missingInFullMode.push(`${vpReport.viewport}:${screen.fileName}`);
        }
      }
    }
  }

  const allViewportsPassed = viewportReports.every((r) => r.status === "passed");
  const passed =
    allViewportsPassed &&
    (mode === "partial" ||
      (isFullScreenSet &&
        isFullViewportMatrix &&
        missingInFullMode.length === 0 &&
        referenceValidationErrors.length === 0));

  const report = {
    schemaVersion: 2,
    tool: "tests/capture-frontend.mjs",
    mode,
    gateAccepted: false,
    gateStatus: "not_evaluated_by_capture_runner",
    gateNote:
      "Capture diagnostics only. Step 7 acceptance additionally requires Craft Anything compare (tests/compare.ps1), manual visual review, 10x transition leak checks, offline/error matrix, and typecheck/lint/unit/build/Playwright gates.",
    startedAt,
    completedAt: new Date().toISOString(),
    config: {
      url: opts.url,
      outDir: opts.outDir,
      refsDir: opts.refsDir,
      through: opts.through,
      viewports: opts.viewports.map((v) => v.key),
      requiredViewports: REQUIRED_VIEWPORTS,
      rootCaptureViewportByScreen: ROOT_CAPTURE_VIEWPORT,
      isFullScreenSet,
      isFullViewportMatrix,
      missingRequiredViewports,
      settleMs: opts.settleMs,
      channel: opts.channel,
      headed: opts.headed,
    },
    server: serverInfo,
    references: refsMeta,
    summary: {
      passed,
      referenceValidationErrors,
      missingScreensInFullMode: missingInFullMode,
      viewportCount: viewportReports.length,
      failedViewports: viewportReports
        .filter((r) => r.status !== "passed")
        .map((r) => r.viewport),
      totalUnexpectedReloads: viewportReports.reduce(
        (n, r) => n + r.unexpectedDocumentReloads,
        0,
      ),
      totalPageErrors: viewportReports.reduce((n, r) => n + r.pageErrors.length, 0),
      totalConsoleErrors: viewportReports.reduce((n, r) => n + r.consoleErrors.length, 0),
      totalFailedRequests: viewportReports.reduce((n, r) => n + r.failedRequests.length, 0),
      totalHttpErrors: viewportReports.reduce((n, r) => n + r.httpErrors.length, 0),
    },
    viewports: viewportReports,
  };

  const diagPath = path.join(opts.outDir, "capture-diagnostics.json");
  await fs.writeFile(diagPath, JSON.stringify(report, null, 2));
  console.log(`[capture-frontend] Diagnostics written to ${diagPath}`);

  if (!passed) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`[capture-frontend] ERROR: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
