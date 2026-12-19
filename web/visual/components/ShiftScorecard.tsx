import { useEffect, useMemo } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  FastForward,
  Info,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  bom,
  dayEnd,
  money,
  seed,
  shipped,
  time,
  type Preset,
  type SimulationSnapshot,
} from "../../../contracts";
import { compareHumanVsAutonomous, summarizeShiftAiImpact } from "../../simulation";
import { useInteractionStore } from "../../interaction";
import { resolveScenarioMeta, SCENARIO_MAP } from "../scenarios";
import { Tooltip } from "./Tooltip";

interface ShiftScorecardProps {
  snapshot: SimulationSnapshot;
  isObserver?: boolean;
  onResetPreset: (preset: Preset) => void;
  onSkipToDay5: () => void;
}

function computeGrade(
  shippedCount: number,
  target: number,
  spent: number,
  budget: number,
  shiftDone: boolean,
): { grade: string; tone: "ok" | "warn" | "danger"; label: string } {
  if (!shiftDone && shippedCount < target) {
    return { grade: "LIVE", tone: "warn", label: "Shift still in progress" };
  }
  const pct = shippedCount / Math.max(1, target);
  if (pct >= 1 && spent <= budget) {
    return { grade: "A+", tone: "ok", label: "Full target delivered within budget" };
  }
  if (pct >= 0.85) {
    return { grade: "B", tone: "warn", label: "Partial delivery — minor line delay" };
  }
  return { grade: "C", tone: "danger", label: "Line stalled — significant pumps missed" };
}

export function ShiftScorecard({
  snapshot,
  isObserver = false,
  onResetPreset,
  onSkipToDay5,
}: ShiftScorecardProps) {
  const open = useInteractionStore((s) => s.scorecardOpen);
  const closeScorecard = useInteractionStore((s) => s.closeScorecard);
  const openMissionModal = useInteractionStore((s) => s.openMissionModal);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeScorecard();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeScorecard]);

  const comparison = useMemo(() => {
    if (!open) return null;
    try {
      return compareHumanVsAutonomous(snapshot);
    } catch {
      return null;
    }
  }, [open, snapshot]);

  const aiImpact = useMemo(() => {
    if (!open) return null;
    return summarizeShiftAiImpact(snapshot);
  }, [open, snapshot]);

  if (!open) return null;

  const shippedCount = shipped(snapshot);
  const shiftDone =
    shippedCount >= snapshot.run.target || snapshot.clock.minute >= dayEnd(seed.days);
  const meta = resolveScenarioMeta(snapshot.run.preset);
  const nextMeta = SCENARIO_MAP[meta.nextPreset];
  const remainingBudget = Math.max(0, snapshot.run.budget - snapshot.spent);
  const humanApprovals = snapshot.approvals.length;
  const { grade, tone, label } = computeGrade(
    shippedCount,
    snapshot.run.target,
    snapshot.spent,
    snapshot.run.budget,
    shiftDone,
  );

  return (
    <div
      className="forge-mission-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forge-scorecard-title"
      data-testid="shift-scorecard"
    >
      <div
        className="forge-mission-backdrop"
        aria-hidden="true"
        onClick={closeScorecard}
      />

      <div className="forge-scorecard-card">
        <header className="forge-scorecard-head">
          <div className="forge-scorecard-title-wrap">
            <div className={`forge-scorecard-grade is-${tone}`}>{grade}</div>
            <div>
              <div className="forge-mission-kicker">
                <Award size={14} aria-hidden="true" />
                <span>Shift Outcome Report · {meta.label}</span>
              </div>
              <h2 id="forge-scorecard-title" className="forge-mission-title">
                {label}
              </h2>
              <p className="forge-scorecard-sub">
                Clock: {time(snapshot.clock.minute)} · Win condition: {meta.winCondition}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close shift scorecard"
            onClick={closeScorecard}
          >
            <X size={18} />
          </button>
        </header>

        <div className="forge-scorecard-kpis">
          <div className="forge-scorecard-kpi">
            <span>Pumps shipped</span>
            <strong className={shippedCount >= snapshot.run.target ? "is-ok" : "is-warn"}>
              {shippedCount} / {snapshot.run.target}
            </strong>
          </div>
          <div className="forge-scorecard-kpi">
            <span>Total spend</span>
            <strong>{money(snapshot.spent)}</strong>
            <small>{money(remainingBudget)} left</small>
          </div>
          <div className="forge-scorecard-kpi">
            <span>Duplicate spend saved</span>
            <strong className="is-ok">{money(snapshot.avoided)}</strong>
          </div>
          <div className="forge-scorecard-kpi">
            <span>Orders placed</span>
            <strong>{snapshot.orders.length}</strong>
            <small>{snapshot.overrides} policy override{snapshot.overrides === 1 ? "" : "s"}</small>
          </div>
        </div>

        {/* Daily shipments bar with rich hover tooltips */}
        <div className="forge-scorecard-days">
          <div className="forge-scorecard-section-label">
            <span>Daily pumps shipped (target: 20 / day)</span>
            <span className="forge-hover-hint">Hover cards for details</span>
          </div>
          <div className="forge-scorecard-day-grid">
            {snapshot.production.dailyShipped.map((count, idx) => {
              const pct = Math.round((count / 20) * 100);
              const missed = Math.max(0, 20 - count);
              return (
                <Tooltip
                  key={idx}
                  align={idx === 0 ? "left" : idx === 4 ? "right" : "center"}
                  title={`Day ${idx + 1} · ${count} / 20 pumps (${pct}%)`}
                  body={
                    missed === 0
                      ? "Full shift throughput achieved — 0 packing or assembly slots missed."
                      : `${missed} pump slot${missed === 1 ? "" : "s"} missed due to material shortage or delayed inbound.`
                  }
                >
                  <div className="forge-scorecard-day" tabIndex={0}>
                    <div className="forge-scorecard-day-bar">
                      <div
                        className={`forge-scorecard-day-fill${count >= 20 ? " is-full" : count > 0 ? " is-part" : ""}`}
                        style={{ height: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                    <strong>{count}</strong>
                    <span>Day {idx + 1}</span>
                  </div>
                </Tooltip>
              );
            })}
          </div>
        </div>

        {/* Decision AI Shift ROI Box with Rich Tooltips */}
        {aiImpact && (
          <div className="forge-ai-roi-box" data-testid="scorecard-ai-roi">
            <div
              className="forge-scorecard-section-label"
              style={{ color: "#c4b5fd", marginBottom: 0 }}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>How Decision AI Helped This Shift</span>
            </div>
            <div className="forge-ai-roi-grid">
              <Tooltip
                align="left"
                title="Pumps Protected Calculation"
                body={aiImpact.metricDetails.pumpsProtectedDetail}
              >
                <div className="forge-ai-roi-stat is-interactive" tabIndex={0}>
                  <span className="forge-roi-stat-label">
                    Pumps Protected <Info size={11} aria-hidden="true" />
                  </span>
                  <strong style={{ color: "#52e7cb" }}>
                    +{aiImpact.totalPumpsProtected} pumps
                  </strong>
                </div>
              </Tooltip>

              <Tooltip
                align="center"
                title="Spend Saved / Avoided Calculation"
                body={aiImpact.metricDetails.spendSavedDetail}
              >
                <div className="forge-ai-roi-stat is-interactive" tabIndex={0}>
                  <span className="forge-roi-stat-label">
                    Spend Saved / Avoided <Info size={11} aria-hidden="true" />
                  </span>
                  <strong style={{ color: "#99f3e2" }}>
                    {money(aiImpact.totalRupeesSavedPaise)}
                  </strong>
                </div>
              </Tooltip>

              <Tooltip
                align="right"
                title="Guardrails & Eligibility Gates Verified"
                body={aiImpact.metricDetails.guardrailsDetail}
              >
                <div className="forge-ai-roi-stat is-interactive" tabIndex={0}>
                  <span className="forge-roi-stat-label">
                    Guardrails Enforced <Info size={11} aria-hidden="true" />
                  </span>
                  <strong>
                    {aiImpact.policyGatesEnforcedCount}{" "}
                    {aiImpact.policyGatesEnforcedCount === 1 ? "gate" : "gates"}
                  </strong>
                  <small style={{ color: "#aeb8ca" }}>
                    ({aiImpact.badDataBlocksCount} data{" "}
                    {aiImpact.badDataBlocksCount === 1 ? "block" : "blocks"})
                  </small>
                </div>
              </Tooltip>
            </div>
            {aiImpact.highlights.length > 0 && (
              <ul className="forge-ai-roi-highlights">
                {aiImpact.highlights.map((h, idx) => (
                  <li key={`${h.material}-${idx}`}>
                    <span
                      className={`forge-dec-score-pill ${
                        h.tone === "ok"
                          ? "is-ok"
                          : h.tone === "warn"
                            ? "is-warn"
                            : "is-ok"
                      }`}
                    >
                      {bom[h.material].name} · {h.badge}
                    </span>
                    <span>{h.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* 3-Column Comparison: Without AI vs Your Guided Run vs Pure Autonomous AI */}
        {comparison && aiImpact && (
          <div className="forge-scorecard-compare">
            <div className="forge-scorecard-section-label">
              <ShieldCheck size={14} aria-hidden="true" />
              <span>Without AI vs. Guided vs. Autonomous AI</span>
            </div>
            <div className="forge-scorecard-compare-grid is-three">
              <Tooltip
                align="left"
                title="Without Decision AI (Naive Baseline)"
                body={aiImpact.noAiBaseline.note}
              >
                <div className="forge-scorecard-compare-box is-naive" tabIndex={0}>
                  <span className="forge-compare-role is-danger">
                    <AlertTriangle size={12} aria-hidden="true" /> Without AI (Naive)
                  </span>
                  <strong>
                    {aiImpact.noAiBaseline.shipped} / {snapshot.run.target} pumps
                  </strong>
                  <span>Spend: {money(aiImpact.noAiBaseline.spentPaise)}</span>
                  <small>{aiImpact.noAiBaseline.note}</small>
                </div>
              </Tooltip>

              <Tooltip
                align="center"
                title="Your Guided Run (Human-in-the-Loop)"
                body="Guided mode pauses at decisions so you inspect exact math, authorize 30-min quote locks, and keep Emergency Stop control."
              >
                <div className="forge-scorecard-compare-box is-guided" tabIndex={0}>
                  <span className="forge-compare-role">Your Guided Run</span>
                  <strong>
                    {comparison.human.shipped} / {snapshot.run.target} pumps
                  </strong>
                  <span>
                    Spend: {money(comparison.human.spent)} · Approvals: {humanApprovals}
                  </span>
                  <small>Human-verified · Idle slots: {comparison.human.idleSlots}</small>
                </div>
              </Tooltip>

              <Tooltip
                align="right"
                title="Pure Autonomous AI (Zero-Touch Baseline)"
                body="Autonomous mode auto-executes routine low-risk orders ≤ ₹50,000 & ≤ 10% rise immediately at 08:05 with 0 clicks, while still pausing on policy breaches."
              >
                <div className="forge-scorecard-compare-box is-auto" tabIndex={0}>
                  <span className="forge-compare-role is-violet">Autonomous AI (Same Seed)</span>
                  <strong>
                    {comparison.autonomous.shipped} / {snapshot.run.target} pumps
                  </strong>
                  <span>
                    Spend: {money(comparison.autonomous.spent)} · 0 clicks on routine POs
                  </span>
                  <small>Zero-touch low-risk · Idle slots: {comparison.autonomous.idleSlots}</small>
                </div>
              </Tooltip>
            </div>
            <div className="forge-compare-diff-note" data-testid="guided-vs-auto-note">
              <Sparkles size={13} aria-hidden="true" />
              <span>{aiImpact.guidedVsAutonomousNote}</span>
            </div>
          </div>
        )}

        {/* Orders issued */}
        {snapshot.orders.length > 0 && (
          <div className="forge-scorecard-orders">
            <div className="forge-scorecard-section-label">Purchase Orders Executed</div>
            <ul>
              {snapshot.orders.map((o) => (
                <li key={o.id}>
                  <CheckCircle2 size={14} color="#52e7cb" aria-hidden="true" />
                  <span>
                    <strong>{o.id}</strong> ({o.source}) — {bom[o.material].name}, {o.packs} packs ·{" "}
                    {money(o.total)} · <em>{o.status}</em>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <footer className="forge-scorecard-footer">
          <div className="forge-scorecard-footer-left">
            <button
              type="button"
              className="forge-outline-btn"
              onClick={() => {
                closeScorecard();
                openMissionModal();
              }}
            >
              <Layers size={14} aria-hidden="true" />
              <span>All Missions</span>
            </button>
            {!isObserver && (
              <button
                type="button"
                className="forge-outline-btn"
                onClick={() => {
                  closeScorecard();
                  onResetPreset(snapshot.run.preset);
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Replay</span>
              </button>
            )}
          </div>

          <div className="forge-scorecard-footer-right">
            {!shiftDone && !isObserver && (
              <button
                type="button"
                className="forge-outline-btn"
                data-testid="scorecard-skip-btn"
                onClick={onSkipToDay5}
              >
                <FastForward size={14} aria-hidden="true" />
                <span>Simulate to Day 5</span>
              </button>
            )}
            {!isObserver && (
              <button
                type="button"
                className="forge-primary-cta forge-tour-next"
                data-testid="scorecard-next-mission-btn"
                onClick={() => {
                  closeScorecard();
                  onResetPreset(nextMeta.id);
                }}
              >
                <span>Next: {nextMeta.shortLabel}</span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
