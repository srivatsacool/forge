import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Link2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Unlink2,
} from "lucide-react";
import {
  bom,
  dayEnd,
  money,
  time,
  type Action,
  type ForecastBranch,
  type Material,
  type Result,
  type SimulationPort,
  type SimulationSnapshot,
} from "../../../contracts";
import { computeFutures } from "../../simulation";
import type { Screen } from "../../bridge";
import { useInteractionStore } from "../../interaction";
import {
  BRANCH_TITLE,
  branchViewAt,
  DAY_NODES,
  dayOfMinute,
  delayLabel,
  explainBlocked,
  FORECAST_END,
  supplierName,
  type BranchId,
} from "../futuresModel";
import {
  futuresBridge,
  nudgePaneCamera,
  resetPaneCameras,
  syncPanesTo,
} from "../scene/futuresBridge";
import { useVisualStore } from "../store";
import { listBlockingMaterials } from "../scenarios";

interface FuturesHudProps {
  material: Material;
  snapshot: SimulationSnapshot;
  port: SimulationPort | null;
  canMutate?: boolean;
  nonWebgl?: boolean;
  onSend: (action: Action) => Promise<Result>;
  onNavigate: (screen: Screen, material?: Material) => void;
  onNotice: (message: string) => void;
}

interface FrozenMeta {
  version: number;
  clockMinute: number;
  decisionRevision: number | null;
  quoteHashesBySupplier: Record<string, string>;
}

const PLAY_SPAN_MS = 8000;
const REDUCED_STEP_MS = 1000;

function formatForecastSublabel(material: Material, minute: number): string {
  const matName = bom[material].name;
  const day = dayOfMinute(minute);
  if (minute === dayEnd(day)) {
    return `${matName}  /  Day ${day} forecast`;
  }
  return `${matName}  /  ${time(minute)} forecast`;
}

function minuteToSliderPos(minute: number, startMinute: number): number {
  const min = Math.max(DAY_NODES[0].minute, startMinute);
  const max = FORECAST_END;
  if (minute <= startMinute || minute <= min) return 0;
  if (minute >= max) return 100;
  return ((minute - min) / Math.max(1, max - min)) * 100;
}

function sliderPosToMinute(pos: number, startMinute: number): number {
  const min = Math.max(DAY_NODES[0].minute, startMinute);
  const max = FORECAST_END;
  const clamped = Math.max(0, Math.min(100, pos));
  const raw = Math.round(min + (clamped / 100) * Math.max(0, max - min));
  return Math.max(startMinute, Math.min(max, raw));
}

function branchIndexOf(id: BranchId | null): number {
  if (id === "A") return 0;
  if (id === "C") return 2;
  return 1;
}

function captureFrozenMeta(
  snap: SimulationSnapshot,
  material: Material,
): FrozenMeta {
  const decision = snap.decisions.find((d) => d.material === material);
  const quoteHashesBySupplier: Record<string, string> = {};
  if (decision) {
    for (const q of decision.quotes) {
      quoteHashesBySupplier[q.supplierId] = q.hash;
    }
  }
  return {
    version: snap.version,
    clockMinute: snap.clock.minute,
    decisionRevision: decision ? decision.revision : null,
    quoteHashesBySupplier,
  };
}

export function FuturesHud({
  material,
  snapshot,
  port,
  canMutate = true,
  nonWebgl = false,
  onSend,
  onNavigate,
  onNotice,
}: FuturesHudProps) {
  const futuresScrubber = useInteractionStore((s) => s.futuresScrubber);
  const setFuturesMinute = useInteractionStore((s) => s.setFuturesMinute);
  const setFuturesPlaying = useInteractionStore((s) => s.setFuturesPlaying);
  const setFuturesSynced = useInteractionStore((s) => s.setFuturesSynced);
  const setSelectedBranch = useInteractionStore((s) => s.setSelectedBranch);
  const setSelectedQuote = useInteractionStore((s) => s.setSelectedQuote);
  const setSelectedEntity = useInteractionStore((s) => s.setSelectedEntity);
  const reducedMotion = useVisualStore((s) => s.reducedMotion);
  const lowQuality = useVisualStore((s) => s.lowQuality);
  const setPendingConfirmMaterial = useVisualStore(
    (s) => s.setPendingConfirmMaterial,
  );

  const [branches, setBranches] = useState<ForecastBranch[]>([]);
  const [frozenMeta, setFrozenMeta] = useState<FrozenMeta | null>(null);
  const [blockedMessage, setBlockedMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [committing, setCommitting] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Keep latest snapshot accessible inside async callbacks without re-triggering forecast compute
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;

  const paneElsRef = useRef<Array<HTMLDivElement | null>>([null, null, null]);
  const lastTouchedPaneRef = useRef<number>(1);
  const dragStateRef = useRef<{
    paneIndex: number;
    pointerId: number;
    lastX: number;
  } | null>(null);

  const selectedId: BranchId = futuresScrubber.selectedBranch ?? "B";
  const playing = futuresScrubber.playing;
  const synced = futuresScrubber.syncedCameras;

  // Freeze forecast on entry / material / run identity / explicit refresh only.
  // Never recompute on every live clock tick (snapshot.version)!
  const runId = snapshot.run.id;
  const runPreset = snapshot.run.preset;
  const runSeed = snapshot.run.seed;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setBlockedMessage(null);
    setActionError(null);

    const run = async () => {
      const liveSnap = port ? port.getSnapshot() : snapshotRef.current;
      try {
        const result = port
          ? await port.compareFutures(material)
          : computeFutures(liveSnap, material);
        if (cancelled) return;
        const meta = captureFrozenMeta(liveSnap, material);
        setBranches(result);
        setFrozenMeta(meta);
        setBlockedMessage(null);

        // Clamp scrubber so later checkpoints never land before the branch point
        const branchStart = result[0]?.frames[0]?.minute ?? liveSnap.clock.minute;
        const curMinute = useInteractionStore.getState().futuresScrubber.minute;
        if (curMinute < branchStart || curMinute > FORECAST_END) {
          useInteractionStore.getState().setFuturesMinute(FORECAST_END);
        }
      } catch (err) {
        if (cancelled) return;
        setBranches([]);
        setFrozenMeta(captureFrozenMeta(liveSnap, material));
        setBlockedMessage(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void run();
  return () => {
      cancelled = true;
    };
  }, [material, port, runId, runPreset, runSeed, refreshNonce]);

  const startMinute = useMemo(() => {
    if (branches.length > 0 && branches[0].frames.length > 0) {
      return branches[0].frames[0].minute;
    }
    return frozenMeta?.clockMinute ?? snapshot.clock.minute;
  }, [branches, frozenMeta, snapshot.clock.minute]);

  const scrubberMinute = Math.max(
    startMinute,
    Math.min(FORECAST_END, futuresScrubber.minute),
  );

  // Detect live quote/revision drift relative to the frozen forecast snapshot
  const liveDecision = snapshot.decisions.find((d) => d.material === material);
  const selectedBranchObj = branches.find((b) => b.id === selectedId) ?? null;
  const staleReason = useMemo(() => {
    if (!frozenMeta || !selectedBranchObj) return null;
    if (!liveDecision) {
      return "Live decision is no longer open for this material. Refresh forecast to inspect current state.";
    }
    if (
      frozenMeta.decisionRevision !== null &&
      liveDecision.revision !== frozenMeta.decisionRevision
    ) {
      return `Decision revision changed from r${frozenMeta.decisionRevision} to r${liveDecision.revision} while previewing. Refresh forecast before acting.`;
    }
    const frozenHash =
      frozenMeta.quoteHashesBySupplier[selectedBranchObj.supplierId];
    const liveQuote = liveDecision.quotes.find(
      (q) => q.supplierId === selectedBranchObj.supplierId,
    );
    if (!liveQuote) {
      return `Quote for ${supplierName(snapshot, selectedBranchObj.supplierId)} is no longer available. Refresh forecast before acting.`;
    }
    if (frozenHash && liveQuote.hash !== frozenHash) {
      return `Live quote for ${supplierName(snapshot, selectedBranchObj.supplierId)} changed since this forecast was frozen. Refresh forecast before acting.`;
    }
    if (
      selectedBranchObj.id !== "C" &&
      liveDecision.status === "ordered"
    ) {
      return "An order has already been placed for this decision. Refresh forecast to see updated state.";
    }
    return null;
  }, [frozenMeta, selectedBranchObj, liveDecision, snapshot]);

  // Keep shared WebGL bridge synchronized with DOM state
  useEffect(() => {
    futuresBridge.branches = branches;
    futuresBridge.material = material;
    futuresBridge.target = snapshot.run.target;
    futuresBridge.minute = scrubberMinute;
    futuresBridge.synced = synced;
    futuresBridge.reduced = reducedMotion;
    futuresBridge.lowQuality = lowQuality;
  }, [
    branches,
    material,
    snapshot.run.target,
    scrubberMinute,
    synced,
    reducedMotion,
    lowQuality,
  ]);

  // Clean bridge branches on unmount so returning never paints stale panes
  useEffect(() => {
  return () => {
      futuresBridge.branches = [];
      for (const p of futuresBridge.panes) {
        p.el = null;
      }
    };
  }, []);

  // Attach native non-passive wheel listeners so real pointer wheel zoom logs ZERO passive-handler errors
  useEffect(() => {
    if (nonWebgl) return;
    const cleanups: Array<() => void> = [];
    paneElsRef.current.forEach((el, idx) => {
      if (!el) return;
      const onWheel = (e: WheelEvent) => {
        // On stacked narrow viewports let normal page scrolling win unless user holds Ctrl/Meta
        if (window.innerWidth <= 820 && !e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        lastTouchedPaneRef.current = idx;
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        nudgePaneCamera(idx, 0, factor);
      };
      el.addEventListener("wheel", onWheel, { passive: false });
      cleanups.push(() => el.removeEventListener("wheel", onWheel));
    });
  return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [nonWebgl, branches.length, blockedMessage]);

  // Scrubber playback loop (stops at Day 5 endpoint; respects reduced motion)
  useEffect(() => {
    if (!playing || branches.length === 0) return;

    if (reducedMotion) {
      const id = window.setInterval(() => {
        const current = useInteractionStore.getState().futuresScrubber.minute;
        const nextNode = DAY_NODES.find(
          (n) => n.minute > current && n.minute >= startMinute,
        );
        if (!nextNode) {
          setFuturesMinute(FORECAST_END);
          setFuturesPlaying(false);
        } else {
          setFuturesMinute(nextNode.minute);
        }
      }, REDUCED_STEP_MS);
  return () => window.clearInterval(id);
    }

    let raf = 0;
    let lastTs = performance.now();
    const ratePerMs = Math.max(1, FORECAST_END - startMinute) / PLAY_SPAN_MS;

    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(0, now - lastTs));
      lastTs = now;
      const current = useInteractionStore.getState().futuresScrubber.minute;
      const next = Math.max(startMinute, current) + dt * ratePerMs;
      if (next >= FORECAST_END) {
        setFuturesMinute(FORECAST_END);
        setFuturesPlaying(false);
        return;
      }
      setFuturesMinute(Math.round(next));
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(raf);
  }, [
    playing,
    branches.length,
    reducedMotion,
    startMinute,
    setFuturesMinute,
    setFuturesPlaying,
  ]);

  const handleRefreshForecast = useCallback(() => {
    setFuturesPlaying(false);
    setActionError(null);
    setRefreshNonce((n) => n + 1);
  }, [setFuturesPlaying]);

  const handleRestart = useCallback(() => {
    setFuturesPlaying(false);
    setFuturesMinute(startMinute);
  }, [setFuturesPlaying, setFuturesMinute, startMinute]);

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      setFuturesPlaying(false);
      return;
    }
    if (scrubberMinute >= FORECAST_END) {
      setFuturesMinute(startMinute);
    }
    setFuturesPlaying(true);
  }, [playing, scrubberMinute, startMinute, setFuturesPlaying, setFuturesMinute]);

  const handleToggleSynced = useCallback(() => {
    const next = !synced;
    setFuturesSynced(next);
    if (next) {
      syncPanesTo(lastTouchedPaneRef.current);
    }
  }, [synced, setFuturesSynced]);

  const handlePanePointerDown = useCallback(
    (index: number, e: React.PointerEvent<HTMLDivElement>) => {
      if (nonWebgl) return;
      lastTouchedPaneRef.current = index;
      dragStateRef.current = {
        paneIndex: index,
        pointerId: e.pointerId,
        lastX: e.clientX,
      };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    [nonWebgl],
  );

  const handlePanePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.lastX;
      drag.lastX = e.clientX;
      nudgePaneCamera(drag.paneIndex, -dx * 0.006, 1);
    },
    [],
  );

  const handlePanePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (dragStateRef.current?.pointerId === e.pointerId) {
        dragStateRef.current = null;
      }
      if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    },
    [],
  );

  const handlePaneKeyDown = useCallback(
    (index: number, id: BranchId, e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setSelectedBranch(id);
        return;
      }
      if (nonWebgl) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        lastTouchedPaneRef.current = index;
        nudgePaneCamera(index, -0.09, 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        lastTouchedPaneRef.current = index;
        nudgePaneCamera(index, 0.09, 1);
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        lastTouchedPaneRef.current = index;
        nudgePaneCamera(index, 0, 1.12);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        lastTouchedPaneRef.current = index;
        nudgePaneCamera(index, 0, 1 / 1.12);
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        resetPaneCameras();
      }
    },
    [nonWebgl, setSelectedBranch],
  );

  const handleSelectFuture = useCallback(async () => {
    if (committing) return;
    const branch = branches.find((b) => b.id === selectedId);
    if (!branch) return;

    setFuturesPlaying(false);
    setActionError(null);

    // Revalidate against LIVE state before acting — never submit stale proposals!
    const liveSnap = port ? port.getSnapshot() : snapshotRef.current;
    const decision = liveSnap.decisions.find((d) => d.material === material);
    if (!decision) {
      setActionError(
        `No active decision found for ${bom[material].name}. Refresh the forecast to continue.`,
      );
      return;
    }
    if (
      frozenMeta?.decisionRevision !== null &&
      frozenMeta?.decisionRevision !== undefined &&
      decision.revision !== frozenMeta.decisionRevision
    ) {
      setActionError(
        `This forecast is stale (decision moved from r${frozenMeta.decisionRevision} to r${decision.revision}). Refresh forecast before selecting.`,
      );
      return;
    }
    const liveQuote = decision.quotes.find(
      (q) => q.supplierId === branch.supplierId,
    );
    if (!liveQuote) {
      setActionError(
        `Offer from ${supplierName(liveSnap, branch.supplierId)} is no longer available. Refresh forecast before selecting.`,
      );
      return;
    }
    const frozenHash = frozenMeta?.quoteHashesBySupplier[branch.supplierId];
    if (frozenHash && liveQuote.hash !== frozenHash) {
      setActionError(
        `Live quote for ${supplierName(liveSnap, branch.supplierId)} changed since this forecast was frozen. Refresh forecast before selecting.`,
      );
      return;
    }

    setCommitting(true);
    try {
      if (branch.id === "C") {
        if (!port) {
          setActionError(
            "Simulation engine disconnected — cannot schedule a 24-hour reassessment in read-only preview.",
          );
          return;
        }
        // Step 5 requires scheduling a REAL reassessment timer via action: "wait" (not "hold")!
        const res = await onSend({
          type: "review",
          decisionId: decision.id,
          revision: decision.revision,
          supplierId: branch.supplierId,
          quoteHash: liveQuote.hash,
          action: "wait",
          reason: "Wait 24 hours selected from Parallel Futures",
        });
        if (!res.ok) {
          setActionError(res.message || "Failed to schedule reassessment.");
          return;
        }
        onNotice(res.message);
        onNavigate("decisions", material);
        return;
      }

      if (decision.status === "ordered") {
        setActionError(
          "An order has already been submitted for this material. Refresh forecast to inspect current state.",
        );
        return;
      }

      // Branch A or B: propose supplier and open Decisions confirmation sheet (never mutating live spend/stock)
      setSelectedQuote(material, branch.supplierId);
      setSelectedEntity("supplier", branch.supplierId);
      setPendingConfirmMaterial(material);
      if (branch.id === "A") {
        onNotice(
          `Proposed ${supplierName(liveSnap, branch.supplierId)} (Branch A) — review exception requirements before ordering.`,
        );
      }
      onNavigate("decisions", material);
    } finally {
      setCommitting(false);
    }
  }, [
    committing,
    branches,
    selectedId,
    setFuturesPlaying,
    port,
    material,
    frozenMeta,
    onSend,
    onNotice,
    onNavigate,
    setSelectedQuote,
    setSelectedEntity,
    setPendingConfirmMaterial,
  ]);

  const sliderPos = minuteToSliderPos(scrubberMinute, startMinute);
  const blockedInfo = blockedMessage
    ? explainBlocked(material, blockedMessage)
    : null;
  const isClockAheadOfFreeze =
    frozenMeta !== null && snapshot.version !== frozenMeta.version;
  const visibleError = actionError ?? staleReason;

  const otherBlockers = useMemo(() => {
    if (branches.length === 0) return [];
    const allZero = branches.every(
      (b) => (b.frames[b.frames.length - 1]?.shipped ?? 0) === 0,
    );
    if (!allZero) return [];
    return listBlockingMaterials(snapshot).filter((b) => b.material !== material);
  }, [branches, snapshot, material]);

  return (
    <div
      className={`forge-futures-hud${nonWebgl ? " is-nonwebgl" : ""}`}
      data-testid="futures-hud"
    >
      {/* Subheader bar matching 05-futures.png */}
      <div className="forge-futures-subheader">
        <div className="forge-futures-heading-group">
          <h1 className="forge-futures-title">Parallel futures</h1>
          <span className="forge-futures-sep" aria-hidden="true" />
          <span
            className="forge-futures-subtitle"
            data-testid="futures-subtitle"
          >
            {formatForecastSublabel(material, scrubberMinute)}
          </span>
        </div>

        <div className="forge-futures-subheader-right">
          {!blockedInfo && !loading && frozenMeta && (isClockAheadOfFreeze || staleReason) && (
            <button
              type="button"
              className={`forge-futures-frozen-btn${staleReason ? " is-stale" : ""}`}
              data-testid="futures-refresh-btn"
              onClick={handleRefreshForecast}
              title={`Forecast frozen at ${time(frozenMeta.clockMinute)}`}
            >
              <RefreshCw size={14} strokeWidth={2.2} aria-hidden="true" />
              <span>
                {staleReason
                  ? "Refresh stale forecast"
                  : `Frozen ${time(frozenMeta.clockMinute)}`}
              </span>
            </button>
          )}

          {!blockedInfo && !loading && branches.length > 0 && !nonWebgl && (
            <button
              type="button"
              className={`forge-futures-sync-btn${synced ? " is-synced" : ""}`}
              data-testid="synced-views-btn"
              aria-pressed={synced}
              onClick={handleToggleSynced}
            >
              {synced ? (
                <Link2 size={17} strokeWidth={2.2} aria-hidden="true" />
              ) : (
                <Unlink2 size={17} strokeWidth={2.2} aria-hidden="true" />
              )}
              <span>Synced views</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline error / stale revalidation alert (never silently navigates on failure) */}
      {visibleError && !blockedInfo && (
        <div
          className="forge-futures-alert"
          role="alert"
          data-testid="futures-action-error"
        >
          <AlertTriangle size={16} strokeWidth={2.2} aria-hidden="true" />
          <span>{visibleError}</span>
          <button
            type="button"
            className="forge-futures-alert-refresh"
            onClick={handleRefreshForecast}
          >
            Refresh forecast
          </button>
        </div>
      )}

      {/* Main triptych or blocked explanation */}
      {loading && branches.length === 0 && !blockedInfo ? (
        <div
          className="forge-futures-center-state"
          role="status"
          aria-live="polite"
        >
          Computing independent 5-day forecast branches…
        </div>
      ) : blockedInfo ? (
        <div className="forge-futures-center-state">
          <section
            className="forge-futures-blocked-card"
            role="status"
            data-testid="futures-blocked-card"
          >
            <h2>{blockedInfo.title}</h2>
            <p>{blockedInfo.body}</p>
            <div className="forge-futures-blocked-actions">
              <button
                type="button"
                className="forge-primary-cta"
                style={{ width: "auto", padding: "0 20px" }}
                data-testid="futures-blocked-cta"
                onClick={() => onNavigate(blockedInfo.linkScreen, material)}
              >
                <span>{blockedInfo.linkLabel}</span>
                <ArrowRight size={16} strokeWidth={2.2} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="forge-outline-btn"
                onClick={() => onNavigate("factory", material)}
              >
                Return to Factory
              </button>
            </div>
          </section>
        </div>
      ) : (
        <>
          {otherBlockers.length > 0 && (
            <div
              className="forge-futures-compound-banner"
              role="status"
              data-testid="futures-compound-blocker"
            >
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                <strong>Line blocked by other materials:</strong>{" "}
                All 3 branches ship 0 / {snapshot.run.target} until these active issues are resolved:
              </span>
              <div className="forge-futures-blocker-chips">
                {otherBlockers.map((b) => (
                  <button
                    key={b.material}
                    type="button"
                    className="forge-futures-blocker-chip"
                    onClick={() => onNavigate("decisions", b.material)}
                    title={b.reason}
                  >
                    {bom[b.material].name} ({b.status}) →
                  </button>
                ))}
              </div>
            </div>
          )}
          <div
            className="forge-futures-grid"
            role="radiogroup"
            aria-label="Forecast alternatives"
          >
            {branches.map((branch, idx) => {
              const isSelected = selectedId === branch.id;
              const view = branchViewAt(
                branch,
                scrubberMinute,
                snapshot.run.target,
                material,
              );
              const supName = supplierName(snapshot, branch.supplierId);
              const delayText = delayLabel(view.delayDays);
              const delayTone =
                view.delayDays >= 2
                  ? "is-red"
                  : view.delayDays === 1
                    ? "is-amber"
                    : "is-mint";
              const shipPct = Math.min(
                100,
                Math.round((view.shipped / Math.max(1, view.target)) * 100),
              );
              const wipPct = Math.min(
                100,
                Math.round((view.wip / Math.max(1, view.target)) * 100),
              );

  return (
                <article
                  key={branch.id}
                  className={`forge-future-card${isSelected ? " is-selected" : ""}`}
                  data-testid={`future-card-${branch.id}`}
                >
                  {/* Card Header */}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className="forge-future-header"
                    data-testid={`future-select-${branch.id}`}
                    onClick={() => {
                      lastTouchedPaneRef.current = idx;
                      setSelectedBranch(branch.id);
                      setActionError(null);
                    }}
                  >
                    <span className="forge-future-badge" aria-hidden="true">
                      {branch.id}
                    </span>
                    <span className="forge-future-header-text">
                      <span className="forge-future-title-row">
                        <span className="forge-future-title">
                          {BRANCH_TITLE[branch.id]}
                        </span>
                        {branch.id === "B" && (
                          <span
                            className="forge-future-rec-check"
                            aria-label="Recommended option"
                          >
                            <Check size={14} strokeWidth={3} aria-hidden="true" />
                          </span>
                        )}
                        {branch.coincidesWith && (
                          <span
                            className="forge-future-coincides"
                            data-testid={`future-coincides-${branch.id}`}
                          >
                            Coincides with {branch.coincidesWith}
                          </span>
                        )}
                      </span>
                      <span className="forge-future-supplier">{supName}</span>
                    </span>
                  </button>

                  {/* Transparent WebGL scissor window OR non-WebGL fallback */}
                  {nonWebgl ? (
                    <div
                      className="forge-future-fallback"
                      data-testid={`future-fallback-${branch.id}`}
                      onClick={() => setSelectedBranch(branch.id)}
                    >
                      <div
                        className={`forge-future-status-pill is-${view.status}`}
                      >
                        <span
                          className="forge-future-status-dot"
                          aria-hidden="true"
                        />
                        <span>{view.statusLabel}</span>
                      </div>

                      <div className="forge-future-bar-group">
                        <div className="forge-future-bar-label">
                          <span>Shipped to dock</span>
                          <strong>
                            {view.shipped} / {view.target}
                          </strong>
                        </div>
                        <div className="forge-future-bar-track">
                          <div
                            className="forge-future-bar-fill is-shipped"
                            style={{ width: `${shipPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="forge-future-bar-group">
                        <div className="forge-future-bar-label">
                          <span>WIP queue upstream</span>
                          <strong>{view.wip} pumps</strong>
                        </div>
                        <div className="forge-future-bar-track">
                          <div
                            className={`forge-future-bar-fill is-${view.status}`}
                            style={{ width: `${wipPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="forge-future-fallback-meta">
                        <span>
                          {view.flowing ? "Dispatch flowing" : "Line blocked"}
                        </span>
                        {view.filmCoverDays !== null && (
                          <span>
                            Film cover: {view.filmCoverDays.toFixed(1)} d
                          </span>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div
                      ref={(el) => {
                        paneElsRef.current[idx] = el;
                        futuresBridge.panes[idx].el = el;
                      }}
                      className="forge-future-viewport"
                      data-testid={`future-viewport-${branch.id}`}
                      tabIndex={0}
                      role="application"
                      aria-label={`Branch ${branch.id} (${supName}) packaging bay preview. ${view.statusLabel}. Drag to orbit, scroll to zoom, R to reset camera.`}
                      onClick={() => {
                        lastTouchedPaneRef.current = idx;
                        setSelectedBranch(branch.id);
                        setActionError(null);
                      }}
                      onDoubleClick={() => resetPaneCameras()}
                      onPointerDown={(e) => handlePanePointerDown(idx, e)}
                      onPointerMove={handlePanePointerMove}
                      onPointerUp={handlePanePointerUp}
                      onPointerCancel={handlePanePointerUp}
                      onKeyDown={(e) => handlePaneKeyDown(idx, branch.id, e)}
                    />
                  )}

                  {/* Bottom 3-column metrics strip */}
                  <div
                    className="forge-future-metrics"
                    onClick={() => {
                      lastTouchedPaneRef.current = idx;
                      setSelectedBranch(branch.id);
                      setActionError(null);
                    }}
                  >
                    <div className="forge-future-metric">
                      <span className="forge-future-metric-label">
                        Order cost
                      </span>
                      <span
                        className="forge-future-metric-value"
                        data-testid={`future-cost-${branch.id}`}
                      >
                        {money(branch.cost)}
                      </span>
                    </div>
                    <div className="forge-future-metric">
                      <span className="forge-future-metric-label">
                        Pumps shipped
                      </span>
                      <span
                        className="forge-future-metric-value"
                        data-testid={`future-shipped-${branch.id}`}
                      >
                        {view.shipped} / {view.target}
                      </span>
                    </div>
                    <div className="forge-future-metric">
                      <span className="forge-future-metric-label">
                        Packing delay
                      </span>
                      <span
                        className={`forge-future-metric-value ${delayTone}`}
                        data-testid={`future-delay-${branch.id}`}
                      >
                        {delayText}
                      </span>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Bottom Scrubber & Action Bar */}
          <footer
            className="forge-futures-controls"
            aria-label="Forecast timeline controls"
          >
            <div className="forge-futures-playback">
              <button
                type="button"
                className="forge-futures-icon-btn"
                data-testid="futures-restart-btn"
                aria-label={`Restart forecast timeline at ${time(startMinute)}`}
                title={`Restart at ${time(startMinute)}`}
                onClick={handleRestart}
              >
                <RotateCcw size={20} strokeWidth={2.1} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="forge-futures-icon-btn"
                data-testid="futures-play-btn"
                aria-label={
                  playing ? "Pause forecast timeline" : "Play forecast timeline"
                }
                aria-pressed={playing}
                title={playing ? "Pause" : "Play"}
                onClick={handleTogglePlay}
              >
                {playing ? (
                  <Pause size={20} strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <Play size={20} strokeWidth={2.2} aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="forge-futures-timeline">
              <div className="forge-futures-track-wrap">
                <div className="forge-futures-track-bg" aria-hidden="true" />
                <div
                  className="forge-futures-track-fill"
                  style={{ width: `${sliderPos}%` }}
                  aria-hidden="true"
                />
                <input
                  type="range"
                  className="forge-futures-range"
                  data-testid="futures-scrubber"
                  aria-label="Forecast day scrubber"
                  min={0}
                  max={100}
                  step={0.5}
                  value={sliderPos}
                  onChange={(e) => {
                    setFuturesPlaying(false);
                    setFuturesMinute(
                      sliderPosToMinute(Number(e.target.value), startMinute),
                    );
                  }}
                />
                <div className="forge-futures-nodes">
                  {DAY_NODES.map((node, i) => {
                    const pct = (i / (DAY_NODES.length - 1)) * 100;
                    const beforeBranch = node.minute < startMinute;
                    const active =
                      !beforeBranch &&
                      dayOfMinute(scrubberMinute) === node.day &&
                      (scrubberMinute >= node.minute || node.day === 1);
                    const reached =
                      !beforeBranch && scrubberMinute >= node.minute;
  return (
                      <button
                        key={node.day}
                        type="button"
                        disabled={beforeBranch}
                        aria-disabled={beforeBranch || undefined}
                        className={`forge-futures-node${active ? " is-active" : ""}${reached ? " is-reached" : ""}${beforeBranch ? " is-disabled" : ""}`}
                        style={{ left: `${pct}%` }}
                        data-testid={`futures-day-${node.day}`}
                        aria-label={`Jump to Day ${node.day} forecast`}
                        aria-current={active ? "step" : undefined}
                        onClick={() => {
                          if (beforeBranch) return;
                          lastTouchedPaneRef.current =
                            branchIndexOf(selectedId);
                          setFuturesPlaying(false);
                          setFuturesMinute(node.minute);
                        }}
                      >
                        <span
                          className="forge-futures-node-dot"
                          aria-hidden="true"
                        />
                        <span className="forge-futures-node-label">
                          Day {node.day}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <button
              type="button"
              className="forge-futures-cta"
              data-testid="select-future-btn"
              disabled={committing || !canMutate || Boolean(staleReason)}
              onClick={() => void handleSelectFuture()}
            >
              <span>Select this future</span>
              <ArrowRight size={20} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
