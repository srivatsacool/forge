from __future__ import annotations

from typing import Any

from .adapter import (
    AdvisoryAnalyst,
    AdvisoryResult,
    DecisionTrace,
    StageRecord,
    WorkflowOutcome,
)


class DeterministicAnalyst:
    """Zero-cost, zero-network deterministic rationale builder (always available)."""

    model_id = "deterministic-rules-v1"

    def analyze(
        self,
        *,
        snapshot: dict[str, Any],
        decision: dict[str, Any],
        eligible_quotes: list[dict[str, Any]],
        evidence: list[dict[str, Any]],
        stop_epoch_getter: Any | None = None,
    ) -> AdvisoryResult:
        del stop_epoch_getter
        recommended = decision.get("recommended")
        eligible_ids = [str(q.get("supplierId")) for q in eligible_quotes]
        if recommended not in eligible_ids:
            recommended = eligible_ids[0] if eligible_ids else None

        observations: list[str] = []
        status = str(decision.get("status", "review"))
        need = int(decision.get("need", 0))
        material = str(decision.get("material", decision.get("id", "")))
        observations.append(
            f"Material {material}: need {need}, policy status '{status}', {len(eligible_ids)} eligible supplier(s)."
        )

        if recommended:
            rec_quote = next((q for q in eligible_quotes if q.get("supplierId") == recommended), None)
            if rec_quote:
                observations.append(
                    f"Top eligible quote: {recommended} at ₹{int(rec_quote.get('total', 0)):,} "
                    f"(ETA {int(rec_quote.get('eta', 0))} min, risk {rec_quote.get('risk', 'unknown')})."
                )

        source_ids = [str(ev.get("id")) for ev in evidence if ev.get("id")]
        reasons = list(decision.get("reasons") or [])
        uncertainty = (
            "; ".join(str(r) for r in reasons)
            if reasons
            else "No unresolved policy or evidence conflicts."
        )
        flag_review = status in ("review", "blocked") or bool(reasons)
        buyer_summary = (
            str(decision.get("summary"))
            if decision.get("summary")
            else (
                f"Recommend {recommended} under deterministic policy rules."
                if recommended
                else f"No eligible automated order for {material}; status is {status}."
            )
        )

        return AdvisoryResult(
            mode="deterministic",
            model_id=self.model_id,
            recommended_candidate_id=recommended,
            observations=observations,
            source_ids=source_ids,
            uncertainty=uncertainty,
            flag_review=flag_review,
            buyer_summary=buyer_summary,
            latency_ms=0,
            token_usage={},
            fallback_reason=None,
        )


class DeterministicDecisionPipeline:
    """
    Pure-Python controlled procurement workflow (replaces LangGraph in v1).
    Enforces strict deterministic math, unit validation, duplicate-PO suppression,
    policy gates, and stop-epoch checks before invoking any read-only advisory model.
    """

    def __init__(self, analyst: AdvisoryAnalyst | None = None) -> None:
        self.analyst: AdvisoryAnalyst = analyst or DeterministicAnalyst()
        self.fallback_analyst = DeterministicAnalyst()

    def evaluate_decision(
        self,
        snapshot: dict[str, Any],
        decision_id: str,
        *,
        stop_epoch_getter: Any | None = None,
    ) -> DecisionTrace:
        run_meta = snapshot.get("run") or {}
        run_id = str(run_meta.get("id", ""))
        stop_epoch = int(run_meta.get("stopEpoch", 0))
        stopped = bool(run_meta.get("stopped", False))
        snap_version = int(snapshot.get("version", 0))

        decision = next(
            (d for d in (snapshot.get("decisions") or []) if d.get("id") == decision_id),
            None,
        )
        if decision is None:
            raise KeyError(f"Decision {decision_id} not found in snapshot")

        material = str(decision.get("material", decision_id))
        revision = int(decision.get("revision", 1))
        stages: list[StageRecord] = [
            StageRecord("observe", "ok", f"Loaded snapshot v{snap_version} for {material} rev {revision}.")
        ]

        # 1. Check stop epoch
        if stopped:
            stages.append(
                StageRecord("check_stop", "blocked", f"Agent stopped at stopEpoch={stop_epoch}.")
            )
            advisory = self.fallback_analyst.analyze(
                snapshot=snapshot,
                decision=decision,
                eligible_quotes=[],
                evidence=list(snapshot.get("evidence") or []),
            )
            return DecisionTrace(
                run_id=run_id,
                decision_id=decision_id,
                material=material,
                decision_revision=revision,
                snapshot_version=snap_version,
                stop_epoch=stop_epoch,
                outcome="stopped",
                eligible_candidate_ids=[],
                recommended_supplier_id=None,
                stages=stages,
                advisory=advisory,
            )
        stages.append(StageRecord("check_stop", "ok", f"Active at stopEpoch={stop_epoch}."))

        # 2. Validate units (e.g., Paint raw 40 units has onHand=None / unit=None until clarified)
        inv = (snapshot.get("inventory") or {}).get(material) or {}
        if inv.get("onHand") is None or inv.get("unit") is None:
            stages.append(
                StageRecord(
                    "validate_units",
                    "blocked",
                    f"Unverified unit count ({inv.get('rawValue')} {inv.get('rawUnit') or 'units'}) requires explicit buyer count clarification.",
                )
            )
            advisory = self.fallback_analyst.analyze(
                snapshot=snapshot,
                decision=decision,
                eligible_quotes=[],
                evidence=list(snapshot.get("evidence") or []),
            )
            return DecisionTrace(
                run_id=run_id,
                decision_id=decision_id,
                material=material,
                decision_revision=revision,
                snapshot_version=snap_version,
                stop_epoch=stop_epoch,
                outcome="block",
                eligible_candidate_ids=[],
                recommended_supplier_id=None,
                stages=stages,
                advisory=advisory,
            )
        stages.append(StageRecord("validate_units", "ok", f"Unit normalized and verified for {material}."))

        # 3. Project stock and reconcile open POs (duplicate coverage -> monitor)
        open_pos = [
            o
            for o in (snapshot.get("orders") or [])
            if o.get("material") == material and o.get("status") in ("confirmed", "partial", "shipped")
        ]
        dec_status = str(decision.get("status", "review"))
        if dec_status in ("monitor", "monitoring") or (int(decision.get("need", 0)) <= 0 and open_pos):
            stages.append(
                StageRecord(
                    "project_stock_and_pos",
                    "ok",
                    f"Coverage satisfied by {len(open_pos)} open PO(s); suppressing duplicate order.",
                )
            )
            advisory = self.fallback_analyst.analyze(
                snapshot=snapshot,
                decision=decision,
                eligible_quotes=[],
                evidence=list(snapshot.get("evidence") or []),
            )
            return DecisionTrace(
                run_id=run_id,
                decision_id=decision_id,
                material=material,
                decision_revision=revision,
                snapshot_version=snap_version,
                stop_epoch=stop_epoch,
                outcome="monitor",
                eligible_candidate_ids=[],
                recommended_supplier_id=None,
                stages=stages,
                advisory=advisory,
            )
        stages.append(
            StageRecord(
                "project_stock_and_pos",
                "ok",
                f"Projected shortage={int(decision.get('need', 0))}, open POs={len(open_pos)}.",
            )
        )

        # 4. Gather evidence & evaluate routes
        evidence = list(snapshot.get("evidence") or [])
        stages.append(StageRecord("gather_evidence", "ok", f"Attached {len(evidence)} evidence item(s)."))
        stages.append(StageRecord("evaluate_routes", "ok", "Route risk and ETA adjustments applied."))

        # 5. Filter and rank eligible quotes (deterministic engine output)
        quotes = list(decision.get("quotes") or [])
        eligible_quotes = [q for q in quotes if q.get("eligible")]
        eligible_ids = [str(q.get("supplierId")) for q in eligible_quotes]
        stages.append(
            StageRecord(
                "filter_and_rank",
                "ok" if eligible_ids else "blocked",
                f"{len(eligible_ids)} of {len(quotes)} quotes eligible.",
            )
        )

        # 6. Policy gate (deterministic rules own permission; model can NEVER upgrade permission)
        if dec_status in ("blocked", "clarify") or not eligible_ids:
            policy_outcome: WorkflowOutcome = "block"
        elif dec_status in ("auto", "ready"):
            policy_outcome = "auto"
        elif dec_status in ("monitor", "monitoring"):
            policy_outcome = "monitor"
        else:
            policy_outcome = "review"
        stages.append(
            StageRecord("policy_gate", "ok", f"Deterministic policy outcome: {policy_outcome}.")
        )

        # 7. Read-only advisory analysis (Gemini v1 when enabled, or deterministic fallback)
        advisory = self.analyst.analyze(
            snapshot=snapshot,
            decision=decision,
            eligible_quotes=eligible_quotes,
            evidence=evidence,
            stop_epoch_getter=stop_epoch_getter,
        )

        # Re-check stop_epoch after external call (stop during model execution!)
        if stop_epoch_getter is not None:
            current_epoch = int(stop_epoch_getter())
            if current_epoch != stop_epoch:
                stages.append(
                    StageRecord(
                        "advisory_analysis",
                        "blocked",
                        f"Stop occurred during analysis (stopEpoch {stop_epoch} -> {current_epoch}); discarded.",
                    )
                )
                return DecisionTrace(
                    run_id=run_id,
                    decision_id=decision_id,
                    material=material,
                    decision_revision=revision,
                    snapshot_version=snap_version,
                    stop_epoch=current_epoch,
                    outcome="stopped",
                    eligible_candidate_ids=[],
                    recommended_supplier_id=None,
                    stages=stages,
                    advisory=advisory,
                )

        # Safety invariant: model can NEVER escalate auto-permission, only add review flags
        final_outcome: WorkflowOutcome = policy_outcome
        if advisory.flag_review and final_outcome == "auto":
            final_outcome = "review"

        # Safety invariant: recommendation MUST belong to the pre-filtered eligible set
        recommended_id = advisory.recommended_candidate_id
        if recommended_id not in eligible_ids:
            recommended_id = (
                str(decision.get("recommended"))
                if decision.get("recommended") in eligible_ids
                else (eligible_ids[0] if eligible_ids else None)
            )

        stages.append(
            StageRecord(
                "advisory_analysis",
                "fallback" if advisory.fallback_reason else "ok",
                f"Analyst={advisory.model_id}, outcome={final_outcome}, recommended={recommended_id}.",
            )
        )

        return DecisionTrace(
            run_id=run_id,
            decision_id=decision_id,
            material=material,
            decision_revision=revision,
            snapshot_version=snap_version,
            stop_epoch=stop_epoch,
            outcome=final_outcome,
            eligible_candidate_ids=eligible_ids,
            recommended_supplier_id=recommended_id,
            stages=stages,
            advisory=advisory,
        )
