import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  Home,
  Layers,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Truck,
} from "lucide-react";
import {
  bom,
  dayEnd,
  money,
  seed,
  stock,
  time,
  type Material,
  type SimulationSnapshot,
  type Supplier,
} from "../../../contracts";
import {
  explainMaterialDecision,
  resolveSupplierRouteState,
} from "../../simulation";
import type { MapAnchorPoint } from "../scene/SupplyMapScene";

interface SupplyMapHudProps {
  material: Material;
  snapshot: SimulationSnapshot;
  selectedSupplierId: string | null;
  showAllDepots: boolean;
  isPaused: boolean;
  activeSpeed: 1 | 5 | 20;
  layersOpen: boolean;
  mapAnchorsRef: React.MutableRefObject<MapAnchorPoint[]>;
  registerMapAnchors: (fn: () => void) => () => void;
  onSelectSupplier: (supplierId: string) => void;
  onToggleAllDepots: (showAll: boolean) => void;
  onSelectFactory: () => void;
  onFindAlternatives: () => void;
  onTogglePause: () => void;
  onSetSpeed: (speed: 1 | 5 | 20) => void;
  onOpenAudit: () => void;
  onToggleLayers: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetCamera: () => void;
}

function formatLead(minutes: number): string {
  if (minutes < 1440) {
    const h = Math.max(1, Math.round(minutes / 60));
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.round((minutes / 1440) * 10) / 10;
  return `${d} day${d === 1 ? "" : "s"}`;
}

function formatLeadCompact(minutes: number): string {
  if (minutes < 1440) {
    const h = Math.max(1, Math.round(minutes / 60));
    return `${h}h`;
  }
  const d = Math.round((minutes / 1440) * 10) / 10;
  return `${d}d`;
}

function formatClockOnly(minute: number): string {
  const offset = minute + 480;
  const clock = ((offset % 1440) + 1440) % 1440;
  return (
    String(Math.floor(clock / 60)).padStart(2, "0") +
    ":" +
    String(clock % 60).padStart(2, "0")
  );
}

/**
 * Resolves the active supplier for Risk intelligence panel:
 * honors selectedSupplierId if valid for visible set, else prefers disrupted/preferred supplier.
 */
export function resolveActiveMapSupplier(
  snapshot: SimulationSnapshot,
  material: Material,
  selectedSupplierId: string | null,
  allowCrossMaterial = false,
): Supplier | null {
  if (allowCrossMaterial && selectedSupplierId) {
    const anyMatch = snapshot.suppliers.find((s) => s.id === selectedSupplierId);
    if (anyMatch) return anyMatch;
  }

  const matSuppliers = snapshot.suppliers.filter((s) => s.material === material);
  if (matSuppliers.length === 0) return null;

  if (selectedSupplierId) {
    const match = matSuppliers.find((s) => s.id === selectedSupplierId);
    if (match) return match;
  }

  // Default to any blocked/high-risk supplier for this material, otherwise preferred
  const blocked = matSuppliers.find(
    (s) =>
      resolveSupplierRouteState(
        s,
        snapshot.routes,
        snapshot.evidence,
        snapshot.clock.minute,
      ).blocked,
  );
  return blocked ?? matSuppliers.find((s) => s.preferred) ?? matSuppliers[0];
}

export function SupplyMapHud({
  material,
  snapshot,
  selectedSupplierId,
  showAllDepots,
  isPaused,
  activeSpeed,
  layersOpen,
  mapAnchorsRef,
  registerMapAnchors,
  onSelectSupplier,
  onToggleAllDepots,
  onSelectFactory,
  onFindAlternatives,
  onTogglePause,
  onSetSpeed,
  onOpenAudit,
  onToggleLayers,
  onZoomIn,
  onZoomOut,
  onResetCamera,
}: SupplyMapHudProps) {
  const [anchors, setAnchors] = useState<MapAnchorPoint[]>(() => mapAnchorsRef.current);

  useEffect(() => {
    setAnchors(mapAnchorsRef.current);
    return registerMapAnchors(() => {
      setAnchors([...mapAnchorsRef.current]);
    });
  }, [mapAnchorsRef, registerMapAnchors]);

  const bomLine = bom[material];
  const activeSupplier = resolveActiveMapSupplier(
    snapshot,
    material,
    selectedSupplierId,
    showAllDepots,
  );
  const inspectedMaterial = activeSupplier?.material ?? material;
  const st = stock(snapshot, inspectedMaterial);

  const routeState = activeSupplier
    ? resolveSupplierRouteState(
        activeSupplier,
        snapshot.routes,
        snapshot.evidence,
        snapshot.clock.minute,
      )
    : null;

  const rawRoute = activeSupplier
    ? snapshot.routes.find((r) => r.supplierId === activeSupplier.id)
    : undefined;
  const expiredEvidence =
    rawRoute && rawRoute.evidenceIds.length > 0
      ? snapshot.evidence.filter(
          (e) =>
            rawRoute.evidenceIds.includes(e.id) &&
            e.expiresAt <= snapshot.clock.minute,
        )
      : [];

  const primaryEvidence =
    routeState?.activeEvidence.find((e) => e.id !== "history") ??
    routeState?.activeEvidence[0] ??
    null;

  const decision = snapshot.decisions.find((d) => d.material === inspectedMaterial);
  const activeQuote = activeSupplier
    ? decision?.quotes.find((q) => q.supplierId === activeSupplier.id)
    : undefined;
  const explanation = useMemo(
    () => explainMaterialDecision(snapshot, inspectedMaterial),
    [snapshot, inspectedMaterial],
  );
  const activeCandidate = activeSupplier
    ? explanation.candidates.find((c) => c.supplierId === activeSupplier.id) ?? null
    : null;

  const stockCoverDays = st.coverage;
  const revisedLeadDays = routeState ? routeState.leadMinutes / 1440 : 0;
  const supplyGapDays =
    stockCoverDays !== null && routeState
      ? Math.max(0, Math.round((revisedLeadDays - stockCoverDays) * 10) / 10)
      : 0;

  const riskLevel = routeState?.effectiveRisk ?? "low";
  const riskBadgeText =
    !activeSupplier
      ? "Unmanaged kit"
      : riskLevel === "high"
        ? "High risk"
        : riskLevel === "medium"
          ? "Medium risk"
          : "Low risk";

  const headline = !activeSupplier
    ? "Internal kit stocked"
    : routeState?.blocked
      ? "Bridge flooded"
      : routeState?.uncertainEvidence
        ? "Unconfirmed route alert"
        : expiredEvidence.length > 0
          ? "Bulletin expired"
          : supplyGapDays > 0
            ? "Longer detour route"
            : "Direct route open";

  const maxMinute = dayEnd(seed.days);
  const currentMinute = Math.min(maxMinute, Math.max(0, snapshot.clock.minute));
  const progressPct = Math.min(100, Math.max(2, (currentMinute / maxMinute) * 100));

  return (
    <>
      {/* Compact Top-Left Filter & Route Legend Strip (uncluttered, accessible) */}
      <div className="forge-map-toolbar" role="region" aria-label="Supply map filters and legend">
        <div className="forge-map-filter-group" role="group" aria-label="Depot visibility filter">
          <span className="forge-map-mat-badge">{bomLine.name}</span>
          <button
            type="button"
            className="forge-map-filter-btn"
            data-testid="filter-3-depots"
            aria-pressed={!showAllDepots}
            onClick={() => onToggleAllDepots(false)}
          >
            3 active
          </button>
          <button
            type="button"
            className="forge-map-filter-btn"
            data-testid="filter-all-15"
            aria-pressed={showAllDepots}
            onClick={() => onToggleAllDepots(true)}
          >
            All 15
          </button>
        </div>

        <div className="forge-map-legend" aria-label="Route status legend">
          <span className="forge-legend-item">
            <span className="forge-legend-swatch is-blocked" aria-hidden="true" />
            <span>Blocked</span>
          </span>
          <span className="forge-legend-item">
            <span className="forge-legend-swatch is-detour" aria-hidden="true" />
            <span>Detour</span>
          </span>
          <span className="forge-legend-item">
            <span className="forge-legend-swatch is-direct" aria-hidden="true" />
            <span>Direct</span>
          </span>
        </div>
      </div>

      {/* World-Anchored Keyboard & Pointer Accessible Depot / Factory / Bridge Badges */}
      <div className="forge-map-labels-layer" role="group" aria-label="Supply map locations">
        {anchors.map((a) => {
          if (a.x < 1 || a.x > 96 || a.y < 3 || a.y > 92) return null;
          if (a.kind === "bridge") {
            return (
              <button
                key={a.id}
                type="button"
                className="forge-bridge-hazard-pin"
                data-testid="bridge-hazard-badge"
                aria-label="Flooded east crossing bridge — select Flexora route"
                style={{ left: `${a.x}%`, top: `${a.y}%` }}
                onClick={() => onSelectSupplier("flexora")}
              >
                <AlertTriangle size={22} strokeWidth={2.5} aria-hidden="true" />
              </button>
            );
          }
          if (a.kind === "factory") {
            return (
              <button
                key={a.id}
                type="button"
                className="forge-map-pin is-factory"
                data-testid="map-factory-pin"
                aria-label="FORGE Factory — return to factory floor"
                style={{ left: `${a.x}%`, top: `${a.y}%` }}
                onClick={onSelectFactory}
              >
                <span>{a.label}</span>
              </button>
            );
          }
          return (
            <button
              key={a.id}
              type="button"
              className={`forge-map-pin${a.selected ? " is-selected" : ""}${
                a.risk === "high" ? " is-high" : a.risk === "medium" ? " is-med" : ""
              }`}
              data-testid={`depot-label-${a.id}`}
              aria-pressed={a.selected}
              style={{ left: `${a.x}%`, top: `${a.y}%` }}
              onClick={() => onSelectSupplier(a.id)}
            >
              <strong>{a.label}</strong>
              <span className="forge-map-pin-dot" aria-hidden="true">·</span>
              <span>{a.sublabel}</span>
            </button>
          );
        })}
      </div>

      {/* Right-Hand Risk Intelligence Inspector Card (matches 03-supply-map.png) */}
      <aside
        className="forge-risk-panel"
        aria-label="Risk intelligence inspector"
        data-testid="risk-intelligence-panel"
      >
        <div className="forge-risk-head">
          <Activity size={21} color="#52e7cb" aria-hidden="true" />
          <h1 className="forge-risk-title">Risk intelligence</h1>
        </div>

        <div className="forge-risk-body">
          <span
            className={`forge-risk-badge is-${
              !activeSupplier ? "low" : riskLevel
            }`}
            data-testid="risk-level-badge"
          >
            {riskBadgeText}
          </span>

          <h2 className="forge-risk-headline" data-testid="risk-headline">
            {headline}
          </h2>

          {!activeSupplier ? (
            <p className="forge-risk-snippet">
              {bomLine.name} is an unmanaged BOM kit stocked internally for the run. Switch to a managed material or view All 15 depots to inspect external freight corridors.
            </p>
          ) : (
            <>
              <div className="forge-risk-meta" data-testid="risk-evidence-meta">
                {primaryEvidence ? (
                  <>
                    <div>
                      {primaryEvidence.source} · {formatClockOnly(primaryEvidence.minute)} ·{" "}
                      <span className="forge-mode-tag">
                        {primaryEvidence.mode === "live" ? "Live" : "Scripted"}
                      </span>
                    </div>
                    <div className="forge-risk-expiry">
                      {primaryEvidence.observedAt
                        ? `Observed ${primaryEvidence.observedAt} · `
                        : ""}
                      Valid until {time(primaryEvidence.expiresAt)}
                    </div>
                  </>
                ) : expiredEvidence.length > 0 ? (
                  <div>
                    Prior bulletin expired at {time(expiredEvidence[0].expiresAt)} · No active closure
                  </div>
                ) : (
                  <div>
                    Corridor telemetry · {formatClockOnly(snapshot.clock.minute)} · Scripted
                  </div>
                )}
              </div>

              <p className="forge-risk-snippet">
                {primaryEvidence
                  ? primaryEvidence.summary
                  : routeState?.blocked
                    ? "Active closure restricts freight across this corridor."
                    : supplyGapDays > 0
                      ? `${activeSupplier.name} detour exceeds remaining stock coverage.`
                      : `${activeSupplier.name} direct highway corridor is open to the FORGE loading dock.`}
              </p>

              <div className="forge-risk-supplier-head">
                <Truck size={18} color="#cfd5e0" aria-hidden="true" />
                <strong data-testid="risk-supplier-name">{activeSupplier.name}</strong>
                {activeQuote && (
                  <span className="forge-risk-quote-pill">
                    {money(activeQuote.total)}
                  </span>
                )}
              </div>

              <dl className="forge-risk-metrics">
                <div className="forge-risk-metric-row">
                  <dt>Previous ETA</dt>
                  <dd data-testid="risk-prev-eta">
                    {formatLead(activeSupplier.leadMinutes)}
                  </dd>
                </div>
                <div className="forge-risk-metric-row">
                  <dt>Revised ETA</dt>
                  <dd
                    data-testid="risk-revised-eta"
                    className={
                      routeState &&
                      routeState.leadMinutes > activeSupplier.leadMinutes
                        ? "is-danger-text"
                        : ""
                    }
                  >
                    {routeState ? formatLead(routeState.leadMinutes) : "—"}
                  </dd>
                </div>
                <div className="forge-risk-metric-row">
                  <dt>Stock cover</dt>
                  <dd data-testid="risk-stock-cover">
                    {stockCoverDays === null
                      ? "Verify unit"
                      : `${stockCoverDays.toLocaleString("en-IN", { maximumFractionDigits: 1 })} days`}
                  </dd>
                </div>
              </dl>

              {supplyGapDays > 0 && (
                <div className="forge-supply-gap-row" data-testid="risk-supply-gap">
                  <AlertTriangle size={18} color="#ffb629" aria-hidden="true" />
                  <strong>
                    {supplyGapDays.toLocaleString("en-IN", { maximumFractionDigits: 1 })}-day supply gap
                  </strong>
                </div>
              )}

              {/* Compact Decision AI Route Evaluation Card */}
              <div className="forge-ai-route-eval" data-testid="map-ai-route-eval">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    color: "#c4b5fd",
                    fontWeight: 700,
                    fontSize: 11.5,
                  }}
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>Decision AI Route Impact</span>
                </div>
                <div style={{ color: "#d5dce8" }}>
                  {routeState && routeState.leadMinutes > activeSupplier.leadMinutes ? (
                    <>
                      Base {formatLeadCompact(activeSupplier.leadMinutes)} →{" "}
                      <strong style={{ color: "#fca5a5" }}>
                        {routeState.blocked ? "Flooded" : "Delayed"}{" "}
                        {formatLeadCompact(routeState.leadMinutes)}
                      </strong>{" "}
                      (+{formatLeadCompact(routeState.leadMinutes - activeSupplier.leadMinutes)} penalty)
                    </>
                  ) : (
                    <>
                      {formatLeadCompact(activeSupplier.leadMinutes)} Direct · {riskBadgeText}
                    </>
                  )}
                </div>
                {activeCandidate && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: !activeCandidate.eligible
                        ? "#fca5a5"
                        : activeCandidate.recommended
                          ? "#99f3e2"
                          : "#e2e8f0",
                    }}
                  >
                    {!activeCandidate.eligible ? (
                      <>
                        <div>
                          <strong>AI Verdict: Disqualified</strong>
                          {activeCandidate.failedGates.length > 0
                            ? ` — ${activeCandidate.failedGates.map((g) => g.label).join(", ")}`
                            : ""}
                        </div>
                        {explanation.recommendedSupplierName && (
                          <div style={{ color: "#ddd6fe", marginTop: 2 }}>
                            AI recommends {explanation.recommendedSupplierName} instead
                          </div>
                        )}
                      </>
                    ) : activeCandidate.recommended ? (
                      <>
                        <strong>AI Verdict: Recommended #1</strong> ({activeCandidate.score.toFixed(1)}/100) —{" "}
                        {explanation.valueImpact.headline}
                      </>
                    ) : (
                      <>
                        <strong>AI Verdict: Eligible</strong> ({activeCandidate.score.toFixed(1)}/100)
                        {explanation.recommendedSupplierName
                          ? ` — ranked behind ${explanation.recommendedSupplierName}`
                          : ""}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="forge-inline-hint">
                Click any depot pin on the map to compare route ETA, then review supplier quotes.
              </div>

              <button
                type="button"
                className="forge-primary-cta"
                data-testid="find-alternatives-btn"
                onClick={onFindAlternatives}
              >
                <span>Compare &amp; Decide</span>
                <ArrowRight size={19} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </>
          )}
        </div>
      </aside>

      {/* Bottom-left Layers Control */}
      <div className="forge-corner-left">
        <button
          type="button"
          className="forge-square-btn"
          data-testid="layers-btn"
          aria-label="Scene layers, entity directory and credits"
          aria-expanded={layersOpen}
          onClick={onToggleLayers}
        >
          <Layers size={20} aria-hidden="true" />
        </button>
      </div>

      {/* Bottom-center Time & Playback Bar */}
      <section
        className="forge-bottom-controls"
        aria-label="Simulation time controls"
        data-testid="time-controls"
      >
        <button
          type="button"
          className="forge-icon-btn"
          data-testid="play-pause-btn"
          aria-label={isPaused ? "Play simulation" : "Pause simulation"}
          onClick={onTogglePause}
        >
          {isPaused ? (
            <Play size={18} fill="currentColor" aria-hidden="true" />
          ) : (
            <Pause size={18} fill="currentColor" aria-hidden="true" />
          )}
        </button>

        <div className="forge-speed-group" role="group" aria-label="Simulation speed">
          {([1, 5, 20] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              className="forge-speed-btn"
              aria-pressed={activeSpeed === sp}
              onClick={() => onSetSpeed(sp)}
            >
              {sp}×
            </button>
          ))}
        </div>

        <div className="forge-scrubber-wrap">
          <button
            type="button"
            className="forge-icon-btn"
            data-testid="rewind-audit-btn"
            aria-label="Open read-only audit rewind inspector"
            title="Audit rewind (read-only)"
            onClick={onOpenAudit}
          >
            <RotateCcw size={16} aria-hidden="true" />
          </button>
          <Clock size={16} color="#b7becb" aria-hidden="true" />
          <div className="forge-scrubber-track">
            <div className="forge-scrubber-ticks" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
            <div className="forge-scrubber-rail" aria-hidden="true">
              <div
                className="forge-scrubber-fill"
                style={{ width: `${progressPct}%` }}
              />
              <div
                className="forge-scrubber-thumb"
                style={{ left: `${progressPct}%` }}
              />
            </div>
            <meter
              className="forge-sr-meter"
              min={0}
              max={maxMinute}
              value={currentMinute}
              aria-label={`5-day shift timeline progress: ${time(snapshot.clock.minute)}`}
            >
              {time(snapshot.clock.minute)}
            </meter>
          </div>
        </div>
      </section>

      {/* Bottom-right Zoom & Home Controls */}
      <div className="forge-corner-right">
        <div className="forge-zoom-stack" role="group" aria-label="Camera zoom and reset">
          <button
            type="button"
            className="forge-zoom-btn"
            data-testid="camera-zoom-in"
            aria-label="Zoom in"
            onClick={onZoomIn}
          >
            <Plus size={19} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="forge-zoom-btn"
            data-testid="camera-zoom-out"
            aria-label="Zoom out"
            onClick={onZoomOut}
          >
            <Minus size={19} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="forge-zoom-btn"
            data-testid="camera-home"
            aria-label="Reset home camera view"
            title="Home camera (H)"
            onClick={onResetCamera}
          >
            <Home size={17} aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * Clean non-WebGL tabular route risk alternative when WebGL is unavailable.
 */
export function NonWebGLSupplyMap({
  material,
  snapshot,
  selectedSupplierId,
  showAllDepots,
  onSelectSupplier,
  onToggleAllDepots,
  onFindAlternatives,
}: {
  material: Material;
  snapshot: SimulationSnapshot;
  selectedSupplierId: string | null;
  showAllDepots: boolean;
  onSelectSupplier: (supplierId: string) => void;
  onToggleAllDepots: (showAll: boolean) => void;
  onFindAlternatives: () => void;
}) {
  const rows = showAllDepots
    ? snapshot.suppliers
    : snapshot.suppliers.filter((s) => s.material === material);

  return (
    <section
      className="forge-secondary-shell"
      aria-label="Non-WebGL Supply Route Table"
      data-testid="non-webgl-supply-map"
    >
      <div className="forge-secondary-banner">
        <div>
          <h1>Supply map · {bom[material].name}</h1>
          <p>Accessible non-WebGL route and risk table.</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="forge-outline-btn"
            onClick={() => onToggleAllDepots(!showAllDepots)}
          >
            {showAllDepots ? "Show 3 active" : "Show all 15"}
          </button>
          <button
            type="button"
            className="forge-primary-cta"
            style={{ width: "auto", padding: "0 16px" }}
            onClick={onFindAlternatives}
          >
            Find alternatives
          </button>
        </div>
      </div>
      <div style={{ maxWidth: 1100, margin: "0 auto", overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
          <thead>
            <tr style={{ borderBottom: "1px solid rgba(255,255,255,0.14)", textAlign: "left" }}>
              <th style={{ padding: "10px 12px" }}>Supplier</th>
              <th style={{ padding: "10px 12px" }}>Material</th>
              <th style={{ padding: "10px 12px" }}>Base ETA</th>
              <th style={{ padding: "10px 12px" }}>Revised ETA</th>
              <th style={{ padding: "10px 12px" }}>Risk</th>
              <th style={{ padding: "10px 12px" }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const rs = resolveSupplierRouteState(
                s,
                snapshot.routes,
                snapshot.evidence,
                snapshot.clock.minute,
              );
              return (
                <tr
                  key={s.id}
                  aria-selected={selectedSupplierId === s.id}
                  style={{ borderBottom: "1px solid rgba(255,255,255,0.08)" }}
                >
                  <td style={{ padding: "10px 12px" }}>
                    <button
                      type="button"
                      className="forge-outline-btn"
                      onClick={() => onSelectSupplier(s.id)}
                    >
                      {s.name}
                    </button>
                  </td>
                  <td style={{ padding: "10px 12px" }}>{bom[s.material].name}</td>
                  <td style={{ padding: "10px 12px" }}>{formatLead(s.leadMinutes)}</td>
                  <td style={{ padding: "10px 12px" }}>{formatLead(rs.leadMinutes)}</td>
                  <td style={{ padding: "10px 12px" }}>{rs.effectiveRisk}</td>
                  <td style={{ padding: "10px 12px" }}>
                    {rs.blocked ? "Blocked" : "Open"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
