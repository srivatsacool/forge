import { useEffect, useMemo, useRef } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  Clock,
  Home,
  Layers,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Truck,
} from "lucide-react";
import {
  bom,
  completed,
  dayEnd,
  money,
  quantity,
  seed,
  shipped,
  stock,
  time,
  type Material,
  type SimulationSnapshot,
} from "../../../contracts";
import { explainMaterialDecision } from "../../simulation";
import { useInteractionStore } from "../../interaction";
import type { ComponentAnchorMap } from "../scene/HeroComponentStage";

interface ComponentHudProps {
  material: Material;
  snapshot: SimulationSnapshot;
  explodeAmount: number;
  isPaused: boolean;
  activeSpeed: 1 | 5 | 20;
  layersOpen: boolean;
  anchorsRef: React.MutableRefObject<ComponentAnchorMap>;
  registerAnchorUpdater: (fn: () => void) => () => void;
  onSelectMaterial: (material: Material) => void;
  onSetExplode: (amount: number) => void;
  onReturnFactory: () => void;
  onInvestigateShortage: () => void;
  onReviewDecision: () => void;
  onTogglePause: () => void;
  onSetSpeed: (speed: 1 | 5 | 20) => void;
  onOpenAudit: () => void;
  onToggleLayers: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetCamera: () => void;
}

interface LabelChipDef {
  id: Material;
  label: string;
  anchorKeys: Array<keyof ComponentAnchorMap>;
  chipPos: { x: number; y: number };
}

// Raised upper leader chips clearing the enlarged hero volute, gasket & bearings cleanly
const LEADER_CHIPS: LabelChipDef[] = [
  { id: "paint", label: "Paint", anchorKeys: ["paint"], chipPos: { x: 7.4, y: 15.0 } },
  { id: "gasket", label: "Gasket", anchorKeys: ["gasket"], chipPos: { x: 23.6, y: 24.4 } },
  {
    id: "bearing",
    label: "Bearings",
    anchorKeys: ["bearingA", "bearingB"],
    chipPos: { x: 40.6, y: 22.2 },
  },
  { id: "steel", label: "Steel base", anchorKeys: ["steel"], chipPos: { x: 41.8, y: 78.0 } },
  {
    id: "film",
    label: "Packaging film",
    anchorKeys: ["film"],
    chipPos: { x: 68.2, y: 52.4 },
  },
];

function computeCoverageDayNote(
  coverage: number | null,
  neededBy: number | null,
  shortage: number | null,
  gap: number | null,
  remainingUnits: number,
): string {
  if (coverage === null) return "Verify raw unit before planning";
  if (remainingUnits === 0) return "Run target completed";
  if (shortage === 0 && gap !== null && gap > 0 && neededBy !== null) {
    return `Timing gap starts ${time(neededBy)}`;
  }
  if (shortage === 0 && (gap === null || gap === 0)) {
    return `Covered for remaining ${remainingUnits} pump${remainingUnits === 1 ? "" : "s"}`;
  }
  if (neededBy !== null) {
    const dayNum = Math.floor((neededBy + 480) / 1440) + 1;
    return `Empty by Day ${dayNum}`;
  }
  const emptyDay = Math.min(seed.days, Math.floor(coverage) + 1);
  return `Empty by Day ${emptyDay}`;
}

function buildRecommendation(
  material: Material,
  snapshot: SimulationSnapshot,
  hasSuppliers: boolean,
  remainingUnits: number,
): string {
  const line = bom[material];
  const st = stock(snapshot, material);
  const decision = snapshot.decisions.find((d) => d.material === material);

  if (!hasSuppliers) {
    return `Unmanaged kit stocked for remaining ${remainingUnits} pumps; no external supplier orders required.`;
  }

  if (st.available === null) {
    const lot = snapshot.inventory[material];
    return `Verify ${lot.rawValue} ${lot.rawUnit} as litres or drums before ordering.`;
  }

  // Distinguish delayed inbound timing gap from covered demand!
  if (st.gap !== null && st.gap > 0 && st.shortage === 0) {
    const reason = decision?.reason ? ` (${decision.reason})` : "";
    const byStr = st.neededBy !== null ? ` before ${time(st.neededBy)}` : "";
    return `Delayed inbound leaves a ${quantity(material, st.gap)} timing gap${byStr}${reason}. Review recovery options.`;
  }

  if (st.shortage === null || st.shortage === 0) {
    if (st.inbound.length > 0) {
      return `On-hand plus timely inbound covers remaining ${remainingUnits} pumps (${quantity(material, st.required)}).`;
    }
    return `On-hand stock covers remaining ${remainingUnits} pumps (${quantity(material, st.required)}).`;
  }

  const packs = Math.ceil(st.shortage / line.packSize);
  if (material === "film") {
    return `Source ${packs} rolls of 100 m.`;
  }
  if (decision?.recommended) {
    const sup = snapshot.suppliers.find((s) => s.id === decision.recommended);
    if (sup) {
      return `Source ${packs} ${line.packName}${packs === 1 ? "" : "s"} from ${sup.name}.`;
    }
  }
  return `Source ${packs} ${line.packName}${packs === 1 ? "" : "s"} (${quantity(material, packs * line.packSize)}).`;
}

export function ComponentHud({
  material,
  snapshot,
  explodeAmount,
  isPaused,
  activeSpeed,
  layersOpen,
  anchorsRef,
  registerAnchorUpdater,
  onSelectMaterial,
  onSetExplode,
  onReturnFactory,
  onInvestigateShortage,
  onReviewDecision,
  onTogglePause,
  onSetSpeed,
  onOpenAudit,
  onToggleLayers,
  onZoomIn,
  onZoomOut,
  onResetCamera,
}: ComponentHudProps) {
  const lineRefs = useRef<Record<string, SVGLineElement | null>>({});
  const dotRefs = useRef<Record<string, SVGCircleElement | null>>({});

  // Sync SVG leader coordinates ONLY when HeroComponentStage notifies a real coordinate delta
  useEffect(() => {
    const syncLeaders = () => {
      const a = anchorsRef.current;
      for (const chip of LEADER_CHIPS) {
        for (const key of chip.anchorKeys) {
          const pt = a[key];
          if (!pt) continue;
          const id = `${chip.id}-${key}`;
          const lineEl = lineRefs.current[id];
          const dotEl = dotRefs.current[id];
          if (lineEl) {
            lineEl.setAttribute("x1", `${chip.chipPos.x}%`);
            lineEl.setAttribute("y1", `${chip.chipPos.y}%`);
            lineEl.setAttribute("x2", `${pt.x}%`);
            lineEl.setAttribute("y2", `${pt.y}%`);
          }
          if (dotEl) {
            dotEl.setAttribute("cx", `${pt.x}%`);
            dotEl.setAttribute("cy", `${pt.y}%`);
          }
        }
      }
    };
    syncLeaders();
    return registerAnchorUpdater(syncLeaders);
  }, [anchorsRef, registerAnchorUpdater]);

  const bomLine = bom[material];
  const st = stock(snapshot, material);
  const lot = snapshot.inventory[material];
  const decision = snapshot.decisions.find((d) => d.material === material);
  const explanation = useMemo(
    () => explainMaterialDecision(snapshot, material),
    [snapshot, material],
  );
  const topCandidate = explanation.recommendedSupplierId
    ? explanation.candidates.find(
        (c) => c.supplierId === explanation.recommendedSupplierId,
      )
    : undefined;
  const materialSuppliers = snapshot.suppliers.filter((s) => s.material === material);
  const hasSuppliers = materialSuppliers.length > 0;
  const remainingUnits = Math.max(
    0,
    snapshot.run.target - (material === "film" ? shipped(snapshot) : completed(snapshot)),
  );

  const isUnverified = st.available === null;
  const hasTimingGap = !isUnverified && st.gap !== null && st.gap > 0;
  const hasNetShortage = !isUnverified && st.shortage !== null && st.shortage > 0;
  const needsAttention = isUnverified || hasNetShortage || hasTimingGap;

  // Dynamic remaining shifts coverage (in-play accurate)
  const remainingDays = Math.max(1, Math.ceil(remainingUnits / seed.slotsPerShift));
  const daysCovered =
    st.coverage === null
      ? 0
      : Math.max(0, Math.min(seed.days, Math.floor(st.coverage)));

  const formattedCoverage =
    st.coverage === null
      ? ""
      : st.coverage.toLocaleString("en-IN", { maximumFractionDigits: 1 });
  const coverageLabel = isUnverified
    ? "Unit unverified"
    : hasTimingGap && !hasNetShortage
      ? `Timing gap · ${quantity(material, st.gap)}`
      : `${formattedCoverage} ${st.coverage === 1 ? "day" : "days"} of cover`;

  const maxMinute = dayEnd(seed.days);
  const currentMinute = Math.min(maxMinute, Math.max(0, snapshot.clock.minute));
  const progressPct = Math.min(100, Math.max(2, (currentMinute / maxMinute) * 100));

  return (
    <>
      {/* Top-Left Breadcrumb & Pump Identifier Pills */}
      <div className="forge-comp-top-left">
        <button
          type="button"
          className="forge-pill-btn"
          data-testid="back-to-factory-btn"
          onClick={onReturnFactory}
        >
          <ChevronLeft size={18} strokeWidth={2.4} aria-hidden="true" />
          <span>Factory</span>
        </button>
        <div className="forge-pill-title" aria-label="Active pump model">
          TORRENT P100
        </div>
      </div>

      {/* World-Projected Crisp SVG Leader Lines & Interactive Part Chips */}
      <svg className="forge-leader-svg" aria-hidden="true">
        {LEADER_CHIPS.map((chip) => {
          const isSelected = material === chip.id;
          const stroke = isSelected ? "#ff8b24" : "rgba(247, 248, 250, 0.92)";
          return chip.anchorKeys.map((key) => {
            const k = `${chip.id}-${key}`;
            return (
              <g key={k}>
                <line
                  ref={(el) => {
                    lineRefs.current[k] = el;
                  }}
                  x1={`${chip.chipPos.x}%`}
                  y1={`${chip.chipPos.y}%`}
                  x2={`${chip.chipPos.x}%`}
                  y2={`${chip.chipPos.y}%`}
                  stroke={stroke}
                  strokeWidth={isSelected ? 2.5 : 2}
                  strokeLinecap="round"
                />
                <circle
                  ref={(el) => {
                    dotRefs.current[k] = el;
                  }}
                  cx={`${chip.chipPos.x}%`}
                  cy={`${chip.chipPos.y}%`}
                  r={4.5}
                  fill={stroke}
                  stroke="#18191d"
                  strokeWidth={1.5}
                />
              </g>
            );
          });
        })}
      </svg>

      <div
        className="forge-leader-layer"
        role="group"
        aria-label="TORRENT P100 inspectable components"
      >
        {LEADER_CHIPS.map((chip) => {
          const isSelected = material === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              className={`forge-part-chip${isSelected ? " is-selected" : ""}`}
              data-testid={`part-label-${chip.id}`}
              aria-pressed={isSelected}
              style={{ left: `${chip.chipPos.x}%`, top: `${chip.chipPos.y}%` }}
              onClick={() => onSelectMaterial(chip.id)}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Reversible Explode / Assemble Slider Control (supports 0, 0.85, and true 1.0 max) */}
      <div
        className="forge-explode-bar"
        role="group"
        aria-label="Assembly explosion controls"
      >
        <SlidersHorizontal size={15} color="#ff7900" aria-hidden="true" />
        <button
          type="button"
          className="forge-explode-preset"
          data-testid="explode-assemble-btn"
          aria-pressed={explodeAmount < 0.05}
          onClick={() => onSetExplode(0)}
        >
          Assemble
        </button>
        <input
          type="range"
          className="forge-explode-slider"
          data-testid="explode-slider"
          min={0}
          max={1}
          step={0.01}
          value={explodeAmount}
          aria-label="Explode TORRENT P100 assembly"
          aria-valuetext={`${Math.round(explodeAmount * 100)}% exploded`}
          onChange={(e) => onSetExplode(Number(e.target.value))}
        />
        <button
          type="button"
          className="forge-explode-preset"
          data-testid="explode-full-btn"
          aria-pressed={explodeAmount >= 0.8 && explodeAmount < 0.98}
          onClick={() => onSetExplode(0.85)}
        >
          Explode
        </button>
        <button
          type="button"
          className="forge-explode-preset"
          data-testid="explode-max-btn"
          aria-pressed={explodeAmount >= 0.98}
          onClick={() => onSetExplode(1)}
        >
          Max
        </button>
      </div>

      {/* Right-Hand Material Inspector Card */}
      <aside
        className="forge-component-panel"
        aria-label={`${bomLine.name} material inspector`}
        data-testid="component-inspector"
      >
        <div className="forge-comp-head">
          {needsAttention ? (
            <AlertTriangle size={23} color="#ffb629" strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <CheckCircle2 size={23} color="#52e7cb" strokeWidth={2.2} aria-hidden="true" />
          )}
          <h1 className="forge-comp-title">{bomLine.name}</h1>
        </div>

        <div className="forge-comp-body">
          <div className="forge-comp-section-label">
            {hasSuppliers ? "Material details" : "Unmanaged kit details"}
          </div>

          <div className="forge-comp-hero-row">
            <strong className="forge-comp-hero-num" data-testid="material-onhand">
              {isUnverified ? "Verify unit" : quantity(material, st.available)}
            </strong>
            <span
              className={`forge-cover-pill${needsAttention ? " is-warn" : " is-ok"}`}
              data-testid="material-coverage-pill"
            >
              {coverageLabel}
            </span>
          </div>

          {isUnverified ? (
            <div className="forge-unverified-note" role="status">
              <strong>Why ordering is blocked:</strong> Raw import says{" "}
              <strong>{lot.rawValue} {lot.rawUnit}</strong> (no L vs drum unit). Clarify the unit before arithmetic can run.
            </div>
          ) : hasNetShortage && st.available !== null ? (
            <div className="forge-stakes-note" role="status" data-testid="component-stakes">
              Covers <strong>{Math.floor(st.available / bomLine.perPump)} pumps</strong> (
              {formattedCoverage} {st.coverage === 1 ? "day" : "days"}). Without{" "}
              <strong>
                {Math.ceil((st.shortage ?? 0) / bomLine.packSize)} more {bomLine.packName}
                {Math.ceil((st.shortage ?? 0) / bomLine.packSize) === 1 ? "" : "s"}
              </strong>
              , production halts early and misses the 100-pump target.
            </div>
          ) : (
            <div className="forge-stakes-note is-ok" role="status" data-testid="component-stakes">
              Stock{st.inbound.length > 0 ? " + inbound PO" : ""} covers all remaining{" "}
              <strong>{remainingUnits} pumps</strong> — no extra purchase needed.
            </div>
          )}

          {hasTimingGap && !hasNetShortage && (
            <div className="forge-unverified-note" role="status" data-testid="timing-gap-warning">
              <strong>Delayed inbound timing gap:</strong> {quantity(material, st.gap)} uncovered
              {st.neededBy !== null ? ` starting ${time(st.neededBy)}` : ""}.
              {decision?.reason ? ` ${decision.reason}` : ""}
            </div>
          )}

          {/* Exact Decision AI Calculation Strip */}
          <div className="forge-ai-formula-strip" data-testid="component-ai-formula">
            <div style={{ display: "flex", alignItems: "flex-start", gap: 6, width: "100%" }}>
              <Sparkles
                size={14}
                color="#c4b5fd"
                aria-hidden="true"
                style={{ flexShrink: 0, marginTop: 2 }}
              />
              <span
                style={{
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                  fontSize: 11.5,
                }}
              >
                {explanation.demandMath.formulaSummary}
              </span>
            </div>
            {explanation.recommendedSupplierName && (
              <div
                style={{
                  width: "100%",
                  fontSize: 11.5,
                  color: "#ddd6fe",
                }}
              >
                Decision AI top pick:{" "}
                <strong>{explanation.recommendedSupplierName}</strong>
                {topCandidate ? ` (${topCandidate.score.toFixed(1)}/100)` : ""} —{" "}
                {explanation.valueImpact.headline}
              </div>
            )}
          </div>

          <dl className="forge-comp-metrics">
            <div className="forge-comp-metric-row">
              <dt>Daily use</dt>
              <dd>{quantity(material, st.daily)}</dd>
            </div>
            <div className="forge-comp-metric-row">
              <dt>Total needed</dt>
              <dd>{quantity(material, st.required)}</dd>
            </div>
            <div className="forge-comp-metric-row">
              <dt>{hasTimingGap && !hasNetShortage ? "Timing gap" : "Shortfall"}</dt>
              <dd className={needsAttention ? "is-warn-text" : "is-ok-text"}>
                {hasTimingGap && !hasNetShortage
                  ? quantity(material, st.gap)
                  : quantity(material, st.shortage)}
              </dd>
            </div>
            <div className="forge-comp-metric-row is-compact">
              <dt>Inbound POs · Last price</dt>
              <dd>
                {st.inbound.length} open · {money(bomLine.lastPrice)}/{bomLine.packName}
              </dd>
            </div>
          </dl>

          {/* 5-Day Stock Coverage Segmented Bar */}
          <div className="forge-coverage-block">
            <div className="forge-coverage-title">Stock coverage</div>
            <div
              className="forge-day-bars"
              role="img"
              aria-label={`Stock covers ${daysCovered} of ${seed.days} days (${remainingDays} shifts remaining)`}
            >
              {Array.from({ length: seed.days }, (_, idx) => {
                const filled = !isUnverified && idx < daysCovered;
                const okAll = !needsAttention && filled;
                return (
                  <div key={`day-${idx + 1}`} className="forge-day-col">
                    <span
                      className={`forge-day-seg${
                        okAll ? " is-ok" : filled ? " is-warn" : ""
                      }`}
                    />
                    <span className="forge-day-label">D{idx + 1}</span>
                  </div>
                );
              })}
            </div>
            <div className="forge-coverage-caption">
              {computeCoverageDayNote(
                st.coverage,
                st.neededBy,
                st.shortage,
                st.gap,
                remainingUnits,
              )}
            </div>
          </div>

          {/* Agent Recommendation */}
          <div className="forge-rec-block">
            <div className="forge-rec-head">
              <Activity size={18} color="#52e7cb" aria-hidden="true" />
              <span>Agent recommendation</span>
            </div>
            <p className="forge-rec-text" data-testid="agent-recommendation">
              {buildRecommendation(material, snapshot, hasSuppliers, remainingUnits)}
            </p>
            {decision && (
              <div className="forge-rec-meta">
                Decision: <strong>{decision.status}</strong> · {decision.reason}
              </div>
            )}
          </div>

          {/* Action CTAs: strictly gated by supplier availability, unit verification & timing gap */}
          {!hasSuppliers ? (
            <div className="forge-unmanaged-note" data-testid="unmanaged-kit-note">
              Standard BOM kit — no external supplier sourcing workflow.
            </div>
          ) : isUnverified ? (
            <button
              type="button"
              className="forge-primary-cta"
              data-testid="verify-unit-cta"
              onClick={() => useInteractionStore.getState().openDrawer("approvals")}
            >
              <span>Verify unit in approvals</span>
              <ArrowRight size={19} strokeWidth={2.4} aria-hidden="true" />
            </button>
          ) : hasTimingGap && !hasNetShortage ? (
            <button
              type="button"
              className="forge-primary-cta"
              data-testid="review-timing-gap-btn"
              onClick={onReviewDecision}
            >
              <span>Review timing gap</span>
              <ArrowRight size={19} strokeWidth={2.4} aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              className="forge-primary-cta"
              data-testid="investigate-shortage-btn"
              onClick={onInvestigateShortage}
            >
              <span>
                {hasNetShortage ? "Investigate shortage" : "View supply routes"}
              </span>
              <ArrowRight size={19} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}

          {hasSuppliers && (
            <button
              type="button"
              className="forge-supplier-link"
              data-testid="open-suppliers-btn"
              title={`Open supplier catalog filtered to ${bomLine.name}`}
              onClick={() =>
                useInteractionStore.getState().openSuppliersForMaterial(material)
              }
            >
              <Truck size={15} aria-hidden="true" />
              <span>Compare approved suppliers ({materialSuppliers.length})</span>
            </button>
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
