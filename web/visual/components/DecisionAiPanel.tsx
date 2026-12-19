import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Scale,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  bom,
  money,
  quantity,
  type Material,
  type SimulationSnapshot,
} from "../../../contracts";
import {
  explainMaterialDecision,
  type AiValueImpact,
} from "../../simulation/explain";
import type { RemoteDecisionAnalysis } from "../../simulation/remote";

type AiInspectorTab = "demand" | "score" | "policy";

const TAB_ORDER: AiInspectorTab[] = ["demand", "score", "policy"];

export interface DecisionAiPanelProps {
  snapshot: SimulationSnapshot;
  material: Material;
  selectedSupplierId: string | null;
  remoteAnalysis: RemoteDecisionAnalysis | null;
  canChangePolicy: boolean;
  onToggleUrgent: (nextUrgent: boolean) => void;
}

function formatDeltaPill(impact: AiValueImpact): string {
  if (impact.verdictKind === "block_bad_data") {
    return "Bad-data order blocked";
  }
  if (impact.verdictKind === "prevent_duplicate" && impact.rupeesSavedPaise > 0) {
    return `${money(impact.rupeesSavedPaise)} duplicate prevented`;
  }
  if (impact.verdictKind === "reroute" && impact.pumpsSaved > 0) {
    return `+${impact.pumpsSaved} pump${impact.pumpsSaved === 1 ? "" : "s"} saved`;
  }
  if (impact.verdictKind === "save_spike" && impact.rupeesSavedPaise > 0) {
    return `${money(impact.rupeesSavedPaise)} saved`;
  }
  if (impact.pumpsSaved > 0 && impact.rupeesSavedPaise > 0) {
    return `+${impact.pumpsSaved} pump${impact.pumpsSaved === 1 ? "" : "s"} · ${money(impact.rupeesSavedPaise)} saved`;
  }
  if (impact.pumpsSaved > 0) {
    return `+${impact.pumpsSaved} pump${impact.pumpsSaved === 1 ? "" : "s"} saved`;
  }
  if (impact.rupeesSavedPaise > 0) {
    return `${money(impact.rupeesSavedPaise)} saved`;
  }
  if (impact.verdictKind === "auto_fast_track") {
    return "Auto-order eligible";
  }
  if (impact.verdictKind === "covered") {
    return "Shift demand covered";
  }
  return impact.superpower;
}

export function DecisionAiPanel({
  snapshot,
  material,
  selectedSupplierId,
  remoteAnalysis,
  canChangePolicy,
  onToggleUrgent,
}: DecisionAiPanelProps) {
  const explanation = useMemo(
    () => explainMaterialDecision(snapshot, material),
    [snapshot, material],
  );

  const hasCandidates = explanation.candidates.length > 0;
  const [activeTab, setActiveTab] = useState<AiInspectorTab>(() =>
    hasCandidates ? "score" : "demand",
  );

  // Default to Score & Gates when candidates exist, or Demand Math for unverified/no-candidate items.
  useEffect(() => {
    setActiveTab(hasCandidates ? "score" : "demand");
  }, [material, hasCandidates]);

  const activeCandidate =
    explanation.candidates.find((c) => c.supplierId === selectedSupplierId) ??
    explanation.candidates.find((c) => c.recommended) ??
    explanation.candidates[0] ??
    null;

  const isGemini = remoteAnalysis?.advisory.mode === "gemini";
  const lot = snapshot.inventory[material];
  const { demandMath, valueImpact, policyGates } = explanation;

  const fallbackPackUnitPrice = bom[material].lastPrice;
  const estimatedTotalCostPaise = activeCandidate
    ? activeCandidate.total
    : demandMath.packsNeeded > 0
      ? demandMath.packsNeeded * fallbackPackUnitPrice
      : 0;

  const confidencePct =
    isGemini && remoteAnalysis.advisory.confidence != null
      ? Math.round(remoteAnalysis.advisory.confidence * 100)
      : null;

  const probabilityEntries = useMemo(() => {
    if (!isGemini) return [];
    const nameMap = new Map(
      explanation.candidates.map((c) => [c.supplierId, c.supplierName]),
    );
    return Object.entries(remoteAnalysis.advisory.candidateProbabilities)
      .map(([supplierId, prob]) => ({
        supplierId,
        label: nameMap.get(supplierId) ?? supplierId,
        pct: Math.max(0, Math.min(100, Math.round(prob * 100))),
      }))
      .sort((a, b) => b.pct - a.pct);
  }, [isGemini, remoteAnalysis, explanation.candidates]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      setActiveTab(TAB_ORDER[(idx + 1) % TAB_ORDER.length]);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveTab(TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length]);
    }
  };

  return (
    <section
      className="forge-ai-panel"
      data-testid="decision-ai-panel"
      aria-label="Decision AI analysis and exact calculations"
    >
      {/* 1. Header */}
      <div className="forge-ai-header">
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            fontSize: 12.5,
            fontWeight: 700,
            color: "#f5f3ff",
            letterSpacing: "0.01em",
          }}
        >
          <Sparkles size={16} color="#c4b5fd" aria-hidden="true" />
          <span>Decision AI Recommendation</span>
        </div>

        <span
          className={`forge-ai-engine-pill ${isGemini ? "is-gemini" : "is-deterministic"}`}
          data-testid="ai-engine-pill"
        >
          {isGemini
            ? `Gemini Decision AI · ${remoteAnalysis.advisory.modelId}${
                confidencePct !== null ? ` · ${confidencePct}% conf` : ""
              } · 0 out tokens`
            : "Deterministic Decision AI · Exact Math"}
        </span>
      </div>

      {/* 2. Verdict & Plain-English Why */}
      <div>
        <h3 className="forge-ai-verdict">{explanation.recommendationHeadline}</h3>
        <p className="forge-ai-why" style={{ marginTop: 4 }}>
          {explanation.recommendationWhy}
          {isGemini && remoteAnalysis.advisory.buyerSummary
            ? ` ${remoteAnalysis.advisory.buyerSummary}`
            : ""}
        </p>
      </div>

      {/* 3. Without vs With Decision AI Compare Strip */}
      <div className="forge-ai-compare" aria-label="Impact comparison">
        <div className="is-naive">
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              opacity: 0.85,
            }}
          >
            Without Decision AI
          </span>
          <strong style={{ color: "#ffe4e6", fontSize: 12.5 }}>
            {valueImpact.naiveBaseline.label}
          </strong>
          <span>{valueImpact.naiveBaseline.outcome}</span>
        </div>

        <div className="is-ai">
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: "0.05em",
              textTransform: "uppercase",
              opacity: 0.9,
            }}
          >
            With Decision AI
          </span>
          <strong style={{ color: "#e6fff9", fontSize: 12.5 }}>
            {valueImpact.aiRecommended.label}
          </strong>
          <span>{valueImpact.aiRecommended.outcome}</span>
          <span className="forge-ai-delta-pill" data-testid="ai-delta-pill">
            {formatDeltaPill(valueImpact)}
          </span>
        </div>
      </div>

      {/* 4. Expanded-by-default 3-Tab Exact Calculation Inspector */}
      <div
        className="forge-ai-tabs"
        role="tablist"
        aria-label="Decision AI calculation breakdown"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "demand"}
          className={`forge-ai-tab${activeTab === "demand" ? " is-active" : ""}`}
          data-testid="ai-tab-demand"
          onClick={() => setActiveTab("demand")}
          onKeyDown={(e) => handleTabKeyDown(e, 0)}
        >
          Demand Math
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "score"}
          className={`forge-ai-tab${activeTab === "score" ? " is-active" : ""}`}
          data-testid="ai-tab-score"
          onClick={() => setActiveTab("score")}
          onKeyDown={(e) => handleTabKeyDown(e, 1)}
        >
          <Scale size={13} aria-hidden="true" />
          <span>Score &amp; Gates</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "policy"}
          className={`forge-ai-tab${activeTab === "policy" ? " is-active" : ""}`}
          data-testid="ai-tab-policy"
          onClick={() => setActiveTab("policy")}
          onKeyDown={(e) => handleTabKeyDown(e, 2)}
        >
          <ShieldCheck size={13} aria-hidden="true" />
          <span>Policy Guardrails</span>
        </button>
      </div>

      {/* Tab 1: Demand Math */}
      {activeTab === "demand" && (
        <div role="tabpanel" aria-label="Demand math breakdown" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="forge-ai-eq-chain">
            <div className="forge-ai-eq-chip">
              <span>Remaining Pumps</span>
              <strong>{demandMath.remainingPumps}</strong>
            </div>
            <span className="forge-ai-eq-op" aria-hidden="true">×</span>
            <div className="forge-ai-eq-chip">
              <span>Per Pump</span>
              <strong>{quantity(material, demandMath.perPump)}</strong>
            </div>
            <span className="forge-ai-eq-op" aria-hidden="true">=</span>
            <div className="forge-ai-eq-result">
              <span>Required</span>
              <strong>{quantity(material, demandMath.totalRequired)}</strong>
            </div>

            {demandMath.onHand === null ? (
              <>
                <span className="forge-ai-eq-op" aria-hidden="true">−</span>
                <div
                  className="forge-ai-eq-chip"
                  style={{
                    borderColor: "rgba(239, 82, 82, 0.45)",
                    background: "rgba(239, 82, 82, 0.14)",
                    color: "#fecaca",
                  }}
                >
                  <span>On-Hand (Unverified)</span>
                  <strong>
                    {lot.rawValue} {lot.rawUnit} — BLOCKED
                  </strong>
                </div>
              </>
            ) : (
              <>
                <span className="forge-ai-eq-op" aria-hidden="true">−</span>
                <div className="forge-ai-eq-chip">
                  <span>On-Hand</span>
                  <strong>{quantity(material, demandMath.onHand)}</strong>
                </div>
                <span className="forge-ai-eq-op" aria-hidden="true">−</span>
                <div className="forge-ai-eq-chip">
                  <span>Inbound</span>
                  <strong>{quantity(material, demandMath.inboundQty)}</strong>
                </div>
                <span className="forge-ai-eq-op" aria-hidden="true">=</span>
                <div className="forge-ai-eq-result">
                  <span>Shortfall</span>
                  <strong>{quantity(material, demandMath.netShortage ?? 0)}</strong>
                </div>
                <span className="forge-ai-eq-op" aria-hidden="true">→</span>
                <div className="forge-ai-eq-chip">
                  <span>Packs Needed</span>
                  <strong>
                    {demandMath.packsNeeded} × {demandMath.packName}
                  </strong>
                </div>
                <span className="forge-ai-eq-op" aria-hidden="true">→</span>
                <div className="forge-ai-eq-result">
                  <span>Total Cost</span>
                  <strong>{money(estimatedTotalCostPaise)}</strong>
                </div>
              </>
            )}
          </div>

          {demandMath.onHand === null && (
            <div
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 8,
                padding: "9px 11px",
                borderRadius: 9,
                border: "1px solid rgba(239, 82, 82, 0.4)",
                background: "rgba(239, 82, 82, 0.12)",
                color: "#fecaca",
                fontSize: 12,
                lineHeight: 1.4,
              }}
            >
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>
                Hard block: raw inventory import reads{" "}
                <strong>
                  {lot.rawValue} {lot.rawUnit}
                </strong>
                . Decision AI refuses to convert unverified units into supplier arithmetic or blind orders.
              </span>
            </div>
          )}

          <p className="forge-ai-why">{demandMath.formulaSummary}</p>
        </div>
      )}

      {/* Tab 2: Score & Gates */}
      {activeTab === "score" && (
        <div role="tabpanel" aria-label="Supplier score and eligibility gates" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 600, color: "#d5dce8" }}>
              {activeCandidate
                ? `Evaluating ${activeCandidate.supplierName}`
                : "No candidate quote available"}
            </span>

            <button
              type="button"
              className={`forge-ai-weight-toggle${snapshot.policy.urgent ? " is-active" : ""}`}
              data-testid="ai-weight-toggle"
              aria-pressed={snapshot.policy.urgent}
              disabled={!canChangePolicy}
              title={
                canChangePolicy
                  ? "Toggle between Normal and Urgent scoring weights to recalculate scores live"
                  : "Connect simulation engine to change scoring policy weights"
              }
              onClick={() => {
                if (canChangePolicy) onToggleUrgent(!snapshot.policy.urgent);
              }}
              style={{ opacity: canChangePolicy ? 1 : 0.6, cursor: canChangePolicy ? "pointer" : "not-allowed" }}
            >
              <span
                style={{
                  padding: "3px 8px",
                  borderRadius: 999,
                  background: !snapshot.policy.urgent ? "rgba(124, 92, 255, 0.85)" : "transparent",
                  color: !snapshot.policy.urgent ? "#ffffff" : "#aeb8ca",
                }}
              >
                Normal (30% Cost / 25% ETA)
              </span>
              <span
                style={{
                  padding: "3px 8px",
                  borderRadius: 999,
                  background: snapshot.policy.urgent ? "rgba(255, 121, 0, 0.9)" : "transparent",
                  color: snapshot.policy.urgent ? "#0e121a" : "#aeb8ca",
                }}
              >
                Urgent (15% Cost / 40% ETA)
              </span>
            </button>
          </div>

          {!activeCandidate ? (
            <p className="forge-ai-why">
              {demandMath.onHand === null
                ? "Verify the container unit in Demand Math / below to unlock supplier eligibility gates and weighted scores."
                : "No external supplier quotes are active for this item."}
            </p>
          ) : (
            <>
              {/* 6 Hard Eligibility Gates */}
              <div className="forge-ai-gates-grid" aria-label="Eligibility gates">
                {activeCandidate.gates.map((gate) => (
                  <div
                    key={gate.id}
                    className={`forge-ai-gate-chip ${gate.passed ? "is-pass" : "is-fail"}`}
                    title={gate.detail}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0 }}>
                      {gate.passed ? (
                        <CheckCircle2 size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
                      ) : (
                        <XCircle size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
                      )}
                      <span>{gate.label}</span>
                    </span>
                    <strong style={{ whiteSpace: "nowrap" }}>{gate.actual}</strong>
                  </div>
                ))}
              </div>

              {/* Eligible: 6 Weighted Score Factors */}
              {activeCandidate.eligible ? (
                <div className="forge-ai-factors" aria-label="Weighted score breakdown">
                  {activeCandidate.factors.map((factor) => (
                    <div key={factor.key} className="forge-ai-factor-row">
                      <div style={{ display: "flex", flexDirection: "column", gap: 1, minWidth: 0 }}>
                        <span style={{ fontWeight: 600, color: "#f4f6fa" }}>
                          {factor.label} ({factor.weightPct}%)
                        </span>
                        <small style={{ fontSize: 10.5, color: "#aeb8ca", lineHeight: 1.25 }}>
                          {factor.formula}
                        </small>
                      </div>
                      <div className="forge-ai-factor-bar" aria-hidden="true">
                        <div
                          className="forge-ai-factor-fill"
                          style={{ width: `${Math.max(0, Math.min(100, factor.rawScore))}%` }}
                        />
                      </div>
                      <div className="forge-ai-factor-meta">
                        +{factor.weightedPoints.toFixed(1)}
                      </div>
                    </div>
                  ))}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      borderTop: "1px solid rgba(255, 255, 255, 0.1)",
                      paddingTop: 7,
                      marginTop: 2,
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: "#f5f3ff",
                    }}
                  >
                    <span>
                      Weighted total ({snapshot.policy.urgent ? "Urgent" : "Normal"} policy)
                    </span>
                    <span>= {activeCandidate.score.toFixed(1)} / 100</span>
                  </div>
                </div>
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgba(239, 82, 82, 0.42)",
                    background: "rgba(239, 82, 82, 0.12)",
                    color: "#fecaca",
                    fontSize: 12,
                    lineHeight: 1.4,
                  }}
                >
                  <strong style={{ color: "#ffe4e6" }}>
                    {activeCandidate.supplierName} scored 0 / 100 (Disqualified)
                  </strong>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 3 }}>
                    {activeCandidate.failedGates.map((gate) => (
                      <li key={gate.id}>
                        <strong>{gate.label}:</strong> {gate.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          {/* Connected Gemini Advisory Box */}
          {isGemini && (
            <div className="forge-ai-gemini-box" data-testid="ai-gemini-box">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: 6,
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: "#ede9fe",
                }}
              >
                <span>Gemini Decisions Calibration</span>
                <span style={{ color: "#c4b5fd" }}>
                  disruption_severity:{" "}
                  {remoteAnalysis.advisory.severityScore != null
                    ? `${remoteAnalysis.advisory.severityScore.toFixed(1)}/3`
                    : "n/a"}{" "}
                  · flag_human_review: {String(remoteAnalysis.advisory.flagReview)}
                </span>
              </div>
              {probabilityEntries.map((item) => (
                <div key={item.supplierId} className="forge-ai-prob-row">
                  <span>{item.label}</span>
                  <div className="forge-ai-prob-bar" aria-hidden="true">
                    <div
                      className="forge-ai-prob-fill"
                      style={{ width: `${item.pct}%` }}
                    />
                  </div>
                  <strong style={{ textAlign: "right", color: "#f5f3ff" }}>
                    {item.pct}%
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Policy Guardrails */}
      {activeTab === "policy" && (
        <ul
          className="forge-ai-policy-list"
          role="tabpanel"
          aria-label="Policy guardrail checks"
        >
          {policyGates.map((gate) => (
            <li key={gate.id} className={`forge-ai-policy-row is-${gate.status}`}>
              <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                <strong style={{ fontSize: 12.2 }}>{gate.label}</strong>
                <span style={{ opacity: 0.92, fontSize: 11.5 }}>{gate.detail}</span>
              </div>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-end",
                  gap: 1,
                  whiteSpace: "nowrap",
                  fontSize: 11,
                  fontWeight: 700,
                }}
              >
                <span>{gate.actual}</span>
                <span style={{ opacity: 0.78, fontWeight: 500 }}>
                  vs {gate.threshold}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
