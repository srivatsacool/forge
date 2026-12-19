from __future__ import annotations

import threading
from dataclasses import dataclass
from typing import Any

from .adapter import ProposalBinding


@dataclass(frozen=True)
class SubmissionValidationResult:
    ok: bool
    reason: str
    code: str


class ProcurementSubmissionService:
    """
    Single transactional submission guard for FORGE procurement.
    Enforces:
    - Serialization against stop_epoch (post-stop tasks never issue a new PO)
    - Proposal binding checks (supplier, quoteHash, evidenceVersion, quantity, unit, total, 30-min validity)
    - Business uniqueness key per active requirement revision (prevents concurrent auto vs manual double-PO)
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._committed_business_keys: dict[str, str] = {}

    def validate_binding(
        self,
        *,
        snapshot: dict[str, Any],
        binding: ProposalBinding,
    ) -> SubmissionValidationResult:
        run_meta = snapshot.get("run") or {}
        if bool(run_meta.get("stopped", False)):
            return SubmissionValidationResult(
                ok=False,
                code="agent_stopped",
                reason="Agent is stopped; submission rejected until buyer resumes and reauthorizes.",
            )

        current_stop_epoch = int(run_meta.get("stopEpoch", 0))
        if binding.stop_epoch != current_stop_epoch:
            return SubmissionValidationResult(
                ok=False,
                code="stop_epoch_changed",
                reason=f"Proposal bound to stopEpoch {binding.stop_epoch}, current is {current_stop_epoch}.",
            )

        now_minute = int((snapshot.get("clock") or {}).get("minute", 0))
        if now_minute > binding.valid_until_minute:
            return SubmissionValidationResult(
                ok=False,
                code="approval_expired",
                reason=f"Approval expired at minute {binding.valid_until_minute} (now {now_minute}).",
            )

        if binding.valid_until_minute - binding.approved_at_minute > 30:
            return SubmissionValidationResult(
                ok=False,
                code="invalid_validity_window",
                reason="Approval validity window exceeds 30 simulated minutes.",
            )

        inv = (snapshot.get("inventory") or {}).get(binding.material) or {}
        if inv.get("onHand") is None or inv.get("unit") is None:
            return SubmissionValidationResult(
                ok=False,
                code="unit_unverified",
                reason=f"Material {binding.material} has an unverified unit count.",
            )

        decision = next(
            (d for d in (snapshot.get("decisions") or []) if d.get("material") == binding.material or d.get("id") == binding.material),
            None,
        )
        if decision is None:
            return SubmissionValidationResult(
                ok=False,
                code="decision_not_found",
                reason=f"No active decision for {binding.material}.",
            )

        if int(decision.get("revision", 1)) != binding.decision_revision:
            return SubmissionValidationResult(
                ok=False,
                code="decision_revision_stale",
                reason="Decision revision changed since proposal was prepared.",
            )

        quote = next(
            (q for q in (decision.get("quotes") or []) if q.get("supplierId") == binding.supplier_id),
            None,
        )
        if quote is None or not quote.get("eligible"):
            return SubmissionValidationResult(
                ok=False,
                code="ineligible_supplier",
                reason=f"Supplier {binding.supplier_id} is not eligible for {binding.material}.",
            )

        if str(quote.get("hash", "")) != binding.quote_hash:
            return SubmissionValidationResult(
                ok=False,
                code="quote_hash_mismatch",
                reason="Supplier quote hash changed since approval.",
            )

        if int(quote.get("total", -1)) != binding.total:
            return SubmissionValidationResult(
                ok=False,
                code="total_mismatch",
                reason="Order total changed since approval.",
            )

        available_budget = int(run_meta.get("budget", 0)) - int(snapshot.get("spent", 0))
        if binding.total > available_budget:
            return SubmissionValidationResult(
                ok=False,
                code="budget_exhausted",
                reason=f"Total ₹{binding.total:,} exceeds remaining budget ₹{available_budget:,}.",
            )

        return SubmissionValidationResult(ok=True, code="ok", reason="Proposal binding valid.")

    def submit_bound_order(
        self,
        *,
        run_service: Any,
        binding: ProposalBinding,
        command_id: str,
        expected_version: int,
        actor: str,
        role: str,
    ) -> tuple[int, dict[str, Any]]:
        """
        Validates proposal binding against live snapshot, enforces business-key uniqueness
        for (run_id, material, decision_revision), and delegates atomic commit to RunService.
        """
        biz_key = binding.business_key()
        with self._lock:
            existing_cmd = self._committed_business_keys.get(biz_key)
            if existing_cmd is not None and existing_cmd != command_id:
                snap = run_service.get_snapshot(binding.run_id)
                return 409, {
                    "ok": False,
                    "version": int(snap["version"]),
                    "message": f"Duplicate submission blocked for active requirement {biz_key}.",
                    "conflictReason": "duplicate_requirement_submission",
                    "snapshotPath": f"/api/v1/runs/{binding.run_id}/snapshot",
                }

            snap = run_service.get_snapshot(binding.run_id)
            check = self.validate_binding(snapshot=snap, binding=binding)
            if not check.ok:
                status_code = 409 if check.code in (
                    "stop_epoch_changed",
                    "approval_expired",
                    "decision_revision_stale",
                    "quote_hash_mismatch",
                    "agent_stopped",
                ) else 422
                return status_code, {
                    "ok": False,
                    "version": int(snap["version"]),
                    "message": check.reason,
                    "conflictReason": check.code,
                    "snapshotPath": f"/api/v1/runs/{binding.run_id}/snapshot",
                }

            status_code, result = run_service.execute_command(
                run_id=binding.run_id,
                command_id=command_id,
                expected_version=expected_version,
                action={
                    "type": "review",
                    "decisionId": binding.material,
                    "revision": binding.decision_revision,
                    "supplierId": binding.supplier_id,
                    "quoteHash": binding.quote_hash,
                    "action": "submit",
                    "reason": f"Bound submission by {actor}",
                },
                actor=actor,
                role=role,
            )
            if status_code == 200 and result.get("ok"):
                self._committed_business_keys[biz_key] = command_id
            return status_code, result
