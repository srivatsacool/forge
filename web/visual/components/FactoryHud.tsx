import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  HelpCircle,
  Home,
  Layers,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import {
  dayEnd,
  money,
  seed,
  shipped,
  stock,
  time,
  type Material,
  type ScenarioEvent,
  type SimulationSnapshot,
} from "../../../contracts";
import type { Screen } from "../../bridge";
import {
  explainMaterialDecision,
  summarizeShiftAiImpact,
} from "../../simulation";
import {
  buildCrisisChecklist,
  resolveScenarioMeta,
} from "../scenarios";
import type { StationId } from "../store";

interface FactoryHudProps {
  snapshot: SimulationSnapshot;
  isPaused: boolean;
  activeSpeed: 1 | 5 | 20;
  layersOpen: boolean;
  onTogglePause: () => void;
  onSetSpeed: (speed: 1 | 5 | 20) => void;
  onOpenAudit: () => void;
  onInspectStation: () => void;
  onSelectCrisis?: (material: Material, screen: Screen) => void;
  onWatchDelivery?: () => void;
  onSelectEvent: (event: ScenarioEvent) => void;
  onToggleLayers: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetCamera: () => void;
}

function countOpenAlerts(snapshot: SimulationSnapshot): number {
  const openDecisions = snapshot.decisions.filter(
    (d) =>
      d.status === "review" ||
      d.status === "blocked" ||
      d.status === "clarify" ||
      d.status === "held",
  ).length;
  if (openDecisions > 0) return openDecisions;

  let alerts = 0;
  for (const b of seed.bom) {
    const st = stock(snapshot, b.id);
    if (st.available === null || (st.shortage !== null && st.shortage > 0)) {
      alerts += 1;
    }
  }
  return alerts;
}

function eventSeverity(ev: ScenarioEvent): "ok" | "warn" | "danger" {
  if (ev.type === "bulletin" || ev.type === "blocked") return "danger";
  if (
    ev.type === "shortage" ||
    ev.type === "unknown" ||
    ev.type === "price" ||
    ev.type === "review"
  ) {
    return "warn";
  }
  return "ok";
}

function eventSubtitle(ev: ScenarioEvent, snapshot: SimulationSnapshot): string | null {
  if (ev.entityId === "film" && ev.type === "shortage") {
    const cov = stock(snapshot, "film").coverage;
    if (cov !== null) {
      return `${cov.toLocaleString("en-IN", { maximumFractionDigits: 1 })} days of cover`;
    }
  }
  if (ev.entityId === "flexora" && ev.type === "bulletin") {
    return "East crossing closed to freight";
  }
  return null;
}

export function eventToStation(ev: ScenarioEvent): StationId {
  if (ev.entityId === "film") return "packaging";
  if (ev.entityId === "flexora" || ev.entityId === "paint") return "dock";
  if (ev.entityId === "bearing" || ev.entityId === "steel") return "assembly";
  if (ev.entityId === "gasket") return "racking";
  return "workbench";
}

export function FactoryHud({
  snapshot,
  isPaused,
  activeSpeed,
  layersOpen,
  onTogglePause,
  onSetSpeed,
  onOpenAudit,
  onInspectStation,
  onSelectCrisis,
  onWatchDelivery,
  onSelectEvent,
  onToggleLayers,
  onZoomIn,
  onZoomOut,
  onResetCamera,
}: FactoryHudProps) {
  const [expandedActivity, setExpandedActivity] = useState(false);

  const shippedCount = shipped(snapshot);
  const availableBudget = Math.max(0, snapshot.run.budget - snapshot.spent);
  const openAlerts = countOpenAlerts(snapshot);
  const crisisChecklist = buildCrisisChecklist(snapshot);
  const unresolvedItems = crisisChecklist.filter(
    (c) => c.status === "clarify" || c.status === "action",
  );
  const activeScenario = resolveScenarioMeta(snapshot.run.preset);
  const allAddressed = unresolvedItems.length === 0 && shippedCount < snapshot.run.target;
  const aiSummary = useMemo(() => summarizeShiftAiImpact(snapshot), [snapshot]);
  const aiCatchLines = useMemo(() => {
    const map: Partial<Record<Material, string>> = {};
    for (const item of crisisChecklist) {
      map[item.material] = explainMaterialDecision(snapshot, item.material).valueImpact.headline;
    }
    return map;
  }, [snapshot, crisisChecklist]);

  // Strictly chronological up to snapshot.clock.minute (never show future events)
  const chronologicalEvents = snapshot.events
    .filter((ev) => ev.simMinute <= snapshot.clock.minute)
    .sort((a, b) => a.simMinute - b.simMinute || a.sequence - b.sequence);

  // Keep panel compact: show primary 3–4 headline events by default, expandable for full audit log
  const primaryTypes = new Set(["shift", "inventory", "shortage", "unknown", "price", "bulletin"]);
  const headlineEvents = chronologicalEvents.filter((ev) => primaryTypes.has(ev.type));
  const compactEvents =
    headlineEvents.length > 0
      ? headlineEvents.slice(-4)
      : chronologicalEvents.slice(-4);
  const hasSecondaryEvents = chronologicalEvents.length > compactEvents.length;
  const visibleEvents = expandedActivity ? chronologicalEvents : compactEvents;

  const maxMinute = dayEnd(seed.days);
  const currentMinute = Math.min(maxMinute, Math.max(0, snapshot.clock.minute));
  const progressPct = Math.min(100, Math.max(2, (currentMinute / maxMinute) * 100));

  return (
    <>
      {/* Upper-left KPI Strip */}
      <section
        className="forge-kpi-bar"
        aria-label="Factory shift summary"
        data-testid="factory-kpi-bar"
      >
        <div className="forge-kpi-cell">
          <span className="forge-kpi-label">Pumps shipped</span>
          <strong className="forge-kpi-value">
            {shippedCount} / {snapshot.run.target}
          </strong>
        </div>
        <div className="forge-kpi-cell">
          <span className="forge-kpi-label">Budget</span>
          <strong className="forge-kpi-value">{money(availableBudget)}</strong>
        </div>
        <div className="forge-kpi-cell">
          <span className="forge-kpi-label">Open alerts</span>
          <strong
            className={`forge-kpi-value ${openAlerts > 0 ? "is-alert" : "is-clear"}`}
          >
            {openAlerts}
          </strong>
        </div>
      </section>

      {/* Upper-right Live Mission & Agent Activity Panel */}
      <aside
        className="forge-activity-panel"
        aria-label="Mission checklist and agent activity"
        data-testid="agent-activity-panel"
      >
        <div className="forge-activity-head">
          <Activity size={19} color="#52e7cb" aria-hidden="true" />
          <h2 className="forge-activity-title">
            {snapshot.run.preset === "monsoon" ? "Crisis checklist" : "Active mission"}
          </h2>
          <span className="forge-activity-pill">{activeScenario.shortLabel}</span>
        </div>

        {/* Decision AI Radar Banner */}
        <div className="forge-ai-radar" data-testid="factory-ai-radar">
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <Sparkles size={14} color="#c4b5fd" aria-hidden="true" style={{ flexShrink: 0 }} />
            <span>
              <strong>Decision AI active</strong> · Evaluated {aiSummary.suppliersEvaluatedCount}{" "}
              {aiSummary.suppliersEvaluatedCount === 1 ? "quote" : "quotes"} &amp;{" "}
              {aiSummary.policyGatesEnforcedCount} policy{" "}
              {aiSummary.policyGatesEnforcedCount === 1 ? "gate" : "gates"}
            </span>
          </div>
        </div>

        {/* Actionable Crisis Checklist (works for single & multi-crisis Monsoon) */}
        <ul className="forge-crisis-list" data-testid="crisis-checklist">
          {crisisChecklist.map((item) => {
            const Icon =
              item.status === "clarify"
                ? HelpCircle
                : item.status === "action"
                  ? AlertTriangle
                  : CheckCircle2;
            return (
              <li key={item.material}>
                <button
                  type="button"
                  className={`forge-crisis-item is-${item.status}`}
                  data-testid={`crisis-item-${item.material}`}
                  title={`Open ${item.name} (${item.badge})`}
                  onClick={() => {
                    if (onSelectCrisis) {
                      onSelectCrisis(item.material, item.targetScreen);
                    } else {
                      onInspectStation();
                    }
                  }}
                >
                  <div className="forge-crisis-item-top">
                    <span className="forge-crisis-item-name">
                      <Icon size={14} aria-hidden="true" />
                      <strong>{item.name}</strong>
                    </span>
                    <span className={`forge-crisis-badge is-${item.status}`}>
                      {item.badge}
                    </span>
                  </div>
                  <span className="forge-crisis-item-summary">{item.summary}</span>
                  {aiCatchLines[item.material] && (
                    <span className="forge-ai-catch-line">
                      <span aria-hidden="true">✦</span> AI: {aiCatchLines[item.material]}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="forge-activity-subhead">Recent activity</div>

        <ol className="forge-activity-list">
          {visibleEvents.map((ev) => {
            const severity = eventSeverity(ev);
            const msg =
              typeof ev.payload.message === "string"
                ? ev.payload.message
                : ev.type;
            const sub = eventSubtitle(ev, snapshot);
            return (
              <li key={`${ev.runId}-${ev.sequence}`}>
                <button
                  type="button"
                  className="forge-activity-item"
                  onClick={() => onSelectEvent(ev)}
                >
                  <span className="forge-timeline-rail" aria-hidden="true">
                    <span
                      className={`forge-timeline-dot${
                        severity === "warn"
                          ? " is-warn"
                          : severity === "danger"
                            ? " is-danger"
                            : ""
                      }`}
                    />
                    <span className="forge-timeline-line" />
                  </span>
                  <span className="forge-activity-body">
                    <span className="forge-activity-msg">{msg}</span>
                    <span className="forge-activity-time">
                      {time(ev.simMinute)}
                    </span>
                    {sub && <span className="forge-activity-sub">{sub}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>

        {hasSecondaryEvents && (
          <button
            type="button"
            className="forge-activity-expand"
            aria-expanded={expandedActivity}
            onClick={() => setExpandedActivity((v) => !v)}
          >
            {expandedActivity ? (
              <>
                <ChevronUp size={14} aria-hidden="true" />
                <span>Show summary</span>
              </>
            ) : (
              <>
                <ChevronDown size={14} aria-hidden="true" />
                <span>
                  Show all activity ({chronologicalEvents.length})
                </span>
              </>
            )}
          </button>
        )}

        <div className="forge-activity-foot">
          {allAddressed && onWatchDelivery ? (
            <button
              type="button"
              className="forge-primary-cta is-watch"
              data-testid="watch-delivery-btn"
              title="Run the simulation at 20× to watch inbound deliveries arrive and pumps ship"
              onClick={onWatchDelivery}
            >
              <Play size={16} fill="currentColor" aria-hidden="true" />
              <span>Watch Delivery &amp; Finish Shift</span>
            </button>
          ) : (
            <button
              type="button"
              className="forge-primary-cta"
              data-testid="inspect-station-btn"
              title="Focus the active bottleneck station and open its exploded TORRENT P100 view"
              onClick={onInspectStation}
            >
              <span>
                {unresolvedItems[0]
                  ? `Inspect ${unresolvedItems[0].name}`
                  : "Inspect station"}
              </span>
              <ArrowRight size={19} strokeWidth={2.4} aria-hidden="true" />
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
          title="Scene layers, station shortcuts, inventory table & 3D credits"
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
          <div
            className="forge-scrubber-track"
            title="5-day shift progress (read-only) — click the rewind icon on the left to inspect past checkpoints"
          >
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

      {/* Bottom-right Zoom & Home Camera Stack */}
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
