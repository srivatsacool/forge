from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal, Protocol


WorkflowOutcome = Literal["auto", "review", "block", "monitor", "stopped"]


@dataclass(frozen=True)
class AdvisoryResult:
    """Read-only advisory output produced by either deterministic rules or Gemini Decisions API."""

    mode: Literal["deterministic", "gemini"]
    model_id: str
    recommended_candidate_id: str | None
    observations: list[str]
    source_ids: list[str]
    uncertainty: str
    flag_review: bool
    buyer_summary: str
    latency_ms: int = 0
    token_usage: dict[str, int] = field(default_factory=dict)
    fallback_reason: str | None = None
    confidence: float | None = None
    candidate_probabilities: dict[str, float] = field(default_factory=dict)
    severity_score: float | None = None
    decisions_raw: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "modelId": self.model_id,
            "recommendedCandidateId": self.recommended_candidate_id,
            "observations": list(self.observations),
            "sourceIds": list(self.source_ids),
            "uncertainty": self.uncertainty,
            "flagReview": self.flag_review,
            "buyerSummary": self.buyer_summary,
            "latencyMs": self.latency_ms,
            "tokenUsage": dict(self.token_usage),
            "fallbackReason": self.fallback_reason,
            "confidence": self.confidence,
            "candidateProbabilities": dict(self.candidate_probabilities),
            "severityScore": self.severity_score,
            "decisionsRaw": dict(self.decisions_raw),
        }


@dataclass(frozen=True)
class StageRecord:
    stage: str
    status: Literal["ok", "blocked", "skipped", "fallback"]
    detail: str

    def to_dict(self) -> dict[str, Any]:
        return {"stage": self.stage, "status": self.status, "detail": self.detail}


@dataclass(frozen=True)
class DecisionTrace:
    """Observable, deterministic procurement workflow trace (no hidden reasoning)."""

    run_id: str
    decision_id: str
    material: str
    decision_revision: int
    snapshot_version: int
    stop_epoch: int
    outcome: WorkflowOutcome
    eligible_candidate_ids: list[str]
    recommended_supplier_id: str | None
    stages: list[StageRecord]
    advisory: AdvisoryResult

    def to_dict(self) -> dict[str, Any]:
        return {
            "runId": self.run_id,
            "decisionId": self.decision_id,
            "material": self.material,
            "decisionRevision": self.decision_revision,
            "snapshotVersion": self.snapshot_version,
            "stopEpoch": self.stop_epoch,
            "outcome": self.outcome,
            "eligibleCandidateIds": list(self.eligible_candidate_ids),
            "recommendedSupplierId": self.recommended_supplier_id,
            "stages": [s.to_dict() for s in self.stages],
            "advisory": self.advisory.to_dict(),
        }


@dataclass(frozen=True)
class ProposalBinding:
    """Immutable binding checked right before transactional order submission."""

    run_id: str
    material: str
    decision_revision: int
    supplier_id: str
    quote_hash: str
    evidence_version: int
    quantity: int
    unit: str
    total: int
    approval_actor: str
    approved_at_minute: int
    valid_until_minute: int
    stop_epoch: int

    def business_key(self) -> str:
        return f"{self.run_id}:{self.material}:rev-{self.decision_revision}"


class AdvisoryAnalyst(Protocol):
    """Pluggable read-only analyst (deterministic fallback or Gemini v1 API)."""

    def analyze(
        self,
        *,
        snapshot: dict[str, Any],
        decision: dict[str, Any],
        eligible_quotes: list[dict[str, Any]],
        evidence: list[dict[str, Any]],
        stop_epoch_getter: Any | None = None,
    ) -> AdvisoryResult: ...


class WorkflowAdapter(Protocol):
    """
    Extension seam for procurement orchestration.
    v1 uses DeterministicDecisionPipeline + direct Gemini v1 advisory.
    Phase 2 (ROADMAP.md) can plug in a LangGraph StateGraph implementing this protocol.
    """

    def evaluate_decision(
        self,
        snapshot: dict[str, Any],
        decision_id: str,
        *,
        stop_epoch_getter: Any | None = None,
    ) -> DecisionTrace: ...
