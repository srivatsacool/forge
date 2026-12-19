from __future__ import annotations

import copy
import csv
import hashlib
import io
import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import uuid4

from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from ..ai import GeminiDecisionAnalyst, GeminiSettings
from ..workflow import DeterministicDecisionPipeline, ProcurementSubmissionService
from .db import lock_run_row, write_transaction
from .domain_adapter import DomainProtocol, EventDict, Snapshot
from .models import (
    ApprovalRow,
    BudgetReservationRow,
    EvidenceRow,
    OutboxRow,
    RunCheckpointRow,
    RunCommandRow,
    RunEventRow,
    RunRow,
)
from .projections import sync_snapshot_projections
from .settings import ApiSettings

SECRET_KEY_RE = re.compile(r"(token|secret|password|apikey|api_key|authorization|cookie)", re.I)

PRESET_DESCRIPTIONS: dict[str, tuple[str, str]] = {
    "film": (
        "Film disruption",
        "Packaging film shortage with flooded east crossing, Flexora high risk, WrapNest recommended (2 days), PolyTrail late (4 days).",
    ),
    "bearing": (
        "Normal bearings",
        "Routine bearing replenishment below 3-shift cover within auto-order policy limits.",
    ),
    "steel": (
        "Steel price shock",
        "Preferred steel quote spikes +22%, triggering mandatory buyer review against AlloyBridge.",
    ),
    "gasket": (
        "Duplicate gasket PO",
        "Existing manual gasket order already covers demand; monitors and suppresses duplicate spend.",
    ),
    "paint": (
        "Paint unit ambiguity",
        "Unverified raw count of 40 units (L vs drums) blocks procurement until explicit human clarification.",
    ),
    "monsoon": (
        "Monsoon crisis",
        "Combined five-material stress scenario with steel rise, bridge flood, manual PO race, and unit clarification.",
    ),
}


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def payload_hash(action: dict[str, Any]) -> str:
    return hashlib.sha256(canonical_json(action).encode("utf-8")).hexdigest()


def redact_secrets(value: Any) -> Any:
    """Recursively strips secret-like keys before exposing records in audit exports."""
    if isinstance(value, dict):
        return {
            k: "[REDACTED]" if SECRET_KEY_RE.search(str(k)) else redact_secrets(v)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact_secrets(item) for item in value]
    return value


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def wall_now_ms() -> int:
    return int(time.time() * 1000)


class RunNotFoundError(Exception):
    pass


class EntityNotFoundError(Exception):
    pass


class RunService:
    """Authoritative transactional service coordinating engine execution, storage, replay and streaming."""

    def __init__(
        self,
        *,
        domain: DomainProtocol,
        session_factory: sessionmaker[Session],
        settings: ApiSettings,
        publish_event: Any | None = None,
        clock_ms: Any | None = None,
        wall_clock: Any | None = None,
    ) -> None:
        self.domain = domain
        self.session_factory = session_factory
        self.settings = settings
        self._publish_event = publish_event
        self._clock_ms = clock_ms or wall_now_ms
        self._wall_clock = wall_clock or utc_now
        self._seed_cache: dict[str, Any] | None = None
        env_local = Path(__file__).resolve().parents[2] / ".env.local"
        self.gemini_settings = GeminiSettings.from_env(env_file=env_local)
        self.analyst = GeminiDecisionAnalyst(self.gemini_settings)
        self.workflow = DeterministicDecisionPipeline(analyst=self.analyst)
        self.submission_service = ProcurementSubmissionService()

    def load_seed(self) -> dict[str, Any]:
        if self._seed_cache is None:
            raw = self.settings.seed_path.read_text(encoding="utf-8")
            self._seed_cache = json.loads(raw)
        return self._seed_cache

    def list_scenarios(self) -> list[dict[str, Any]]:
        seed_data = self.load_seed()
        presets = seed_data.get("presets") or {}
        out: list[dict[str, Any]] = []
        for preset_id, opening in presets.items():
            name, summary = PRESET_DESCRIPTIONS.get(
                preset_id,
                (preset_id.title(), f"Seeded {preset_id} procurement scenario."),
            )
            out.append(
                {
                    "id": preset_id,
                    "name": name,
                    "summary": summary,
                    "defaultSeed": int(seed_data.get("seed", 1005)),
                    "defaultTarget": int(seed_data.get("target", 100)),
                    "defaultBudget": int(seed_data.get("budget", 20000000)),
                    "openingMaterials": dict(opening),
                }
            )
        return out

    def list_models(self) -> list[dict[str, Any]]:
        gemini_mode = "gemini-live" if self.gemini_settings.is_live_ready else "gemini-unconfigured"
        return [
            {
                "id": "deterministic-rules-v1",
                "label": "Deterministic Procurement Engine (Zero-Key Default)",
                "role": "policy-and-scoring",
                "mode": "scripted",
            },
            {
                "id": self.gemini_settings.model,
                "label": f"Gemini Decisions API ({self.gemini_settings.model}, {self.gemini_settings.api_version}, 0 output tokens)",
                "role": "decision-analyst",
                "mode": gemini_mode,
            },
        ]

    def analyze_decision(self, run_id: str, decision_id: str) -> dict[str, Any]:
        with self.session_factory() as session:
            run_row = session.get(RunRow, run_id)
            if run_row is None:
                raise RunNotFoundError(run_id)
            snap = copy.deepcopy(run_row.active_snapshot_json)

        def _current_stop_epoch() -> int:
            with self.session_factory() as s:
                row = s.get(RunRow, run_id)
                return int(row.stop_epoch) if row is not None else -1

        try:
            trace = self.workflow.evaluate_decision(
                snap,
                decision_id,
                stop_epoch_getter=_current_stop_epoch,
            )
        except KeyError as exc:
            raise EntityNotFoundError(f"Decision {decision_id} not found for run {run_id}") from exc
        return trace.to_dict()

    def _emit_ws(self, run_id: str, msg: dict[str, Any]) -> None:
        if self._publish_event is not None:
            self._publish_event(run_id, msg)

    def _persist_events_and_checkpoints(
        self,
        session: Session,
        run_id: str,
        entries: list[tuple[EventDict, Snapshot]],
        wall_now: datetime,
    ) -> int:
        latest_seq = 0
        for ev, cp_snap in entries:
            seq = int(ev["sequence"])
            latest_seq = max(latest_seq, seq)
            sim_min = int(ev["simMinute"])
            ev_type = str(ev["type"])
            payload = dict(ev.get("payload") or {})

            session.add(
                RunEventRow(
                    run_id=run_id,
                    sequence=seq,
                    sim_minute=sim_min,
                    type=ev_type,
                    entity_id=str(ev.get("entityId", "")),
                    correlation_id=str(ev.get("correlationId", "")),
                    payload_json=payload,
                    created_at=wall_now,
                )
            )
            session.add(
                RunCheckpointRow(
                    run_id=run_id,
                    sequence=seq,
                    sim_minute=sim_min,
                    snapshot_version=int(cp_snap.get("version", 0)),
                    snapshot_json=cp_snap,
                    created_at=wall_now,
                )
            )
            session.add(
                OutboxRow(
                    run_id=run_id,
                    sequence=seq,
                    event_type=ev_type,
                    payload_json=dict(ev),
                    status="pending",
                    created_at=wall_now,
                )
            )
        return latest_seq

    def _apply_snapshot_to_run_row(
        self,
        row: RunRow,
        snapshot: Snapshot,
        latest_seq: int,
        wall_now: datetime,
        now_ms: int | None = None,
    ) -> None:
        run_meta = snapshot["run"]
        clock_meta = snapshot["clock"]
        row.preset = str(run_meta["preset"])
        row.seed = int(run_meta["seed"])
        row.guided = bool(run_meta["guided"])
        row.target = int(run_meta["target"])
        row.budget = int(run_meta["budget"])
        row.stop_epoch = int(run_meta["stopEpoch"])
        row.stopped = bool(run_meta["stopped"])
        row.clock_minute = int(clock_meta["minute"])
        row.clock_paused = bool(clock_meta["paused"])
        row.clock_speed = int(clock_meta["speed"])
        if now_ms is not None:
            row.clock_last_tick_ms = now_ms
        row.version = int(snapshot["version"])
        row.latest_sequence = max(row.latest_sequence, latest_seq)
        row.spent = int(snapshot.get("spent", 0))
        row.avoided = int(snapshot.get("avoided", 0))
        row.overrides = int(snapshot.get("overrides", 0))
        row.active_snapshot_json = snapshot
        row.updated_at = wall_now

    def _make_unique_run_id(self, session: Session, requested: str | None, preset: str) -> str:
        if requested:
            exists = session.execute(select(RunRow.id).where(RunRow.id == requested)).scalar_one_or_none()
            if exists is not None:
                raise ValueError(f"Run ID {requested} already exists")
            return requested
        return f"run-{preset}-{uuid4().hex[:10]}"

    def create_run(
        self,
        *,
        preset: str,
        seed: int,
        mode: str = "scripted",
        guided: bool = True,
        run_id: str | None = None,
    ) -> Snapshot:
        wall_now = self._wall_clock()
        now_ms = int(self._clock_ms())

        with write_transaction(self.session_factory, self.settings.is_sqlite) as session:
            final_id = self._make_unique_run_id(session, run_id, preset)
            recorded: list[tuple[EventDict, Snapshot]] = []

            def _hook(snap_after: Snapshot, ev: EventDict) -> None:
                recorded.append((copy.deepcopy(ev), copy.deepcopy(snap_after)))

            snapshot = self.domain.initialize_run(
                preset,
                final_id,
                seed,
                guided,
                on_event=_hook,
            )

            # Align final version on checkpoint entries emitted at final opening minute
            final_minute = int(snapshot["clock"]["minute"])
            final_version = int(snapshot["version"])
            for ev, cp_snap in recorded:
                if int(ev["simMinute"]) == final_minute:
                    cp_snap["version"] = final_version

            # Ensure every event present in snapshot.events has a journal row even if hook omitted opening ones
            seen_seqs = {int(ev["sequence"]) for ev, _ in recorded}
            for ev in snapshot.get("events") or []:
                seq = int(ev["sequence"])
                if seq not in seen_seqs:
                    cp_copy = copy.deepcopy(snapshot)
                    recorded.append((copy.deepcopy(ev), cp_copy))
                    seen_seqs.add(seq)
            recorded.sort(key=lambda item: int(item[0]["sequence"]))

            latest_seq = max((int(ev["sequence"]) for ev, _ in recorded), default=0)

            run_row = RunRow(
                id=final_id,
                preset=str(snapshot["run"]["preset"]),
                seed=int(snapshot["run"]["seed"]),
                mode=mode,
                guided=bool(snapshot["run"]["guided"]),
                target=int(snapshot["run"]["target"]),
                budget=int(snapshot["run"]["budget"]),
                stop_epoch=int(snapshot["run"]["stopEpoch"]),
                stopped=bool(snapshot["run"]["stopped"]),
                clock_minute=int(snapshot["clock"]["minute"]),
                clock_paused=bool(snapshot["clock"]["paused"]),
                clock_speed=int(snapshot["clock"]["speed"]),
                clock_remainder_ms=0,
                clock_last_tick_ms=now_ms,
                version=final_version,
                latest_sequence=latest_seq,
                spent=int(snapshot.get("spent", 0)),
                avoided=int(snapshot.get("avoided", 0)),
                overrides=int(snapshot.get("overrides", 0)),
                active_snapshot_json=copy.deepcopy(snapshot),
                created_at=wall_now,
                updated_at=wall_now,
            )
            session.add(run_row)
            session.flush()

            self._persist_events_and_checkpoints(session, final_id, recorded, wall_now)
            sync_snapshot_projections(session, final_id, snapshot, wall_now)

        return snapshot

    def get_snapshot(self, run_id: str) -> Snapshot:
        with self.session_factory() as session:
            row = session.get(RunRow, run_id)
            if row is None:
                raise RunNotFoundError(run_id)
            return copy.deepcopy(row.active_snapshot_json)

    def list_events(self, run_id: str, after: int = 0, limit: int = 200) -> dict[str, Any]:
        bounded_limit = max(1, min(int(limit), self.settings.max_event_page_limit))
        after_seq = max(0, int(after))

        with self.session_factory() as session:
            run_row = session.get(RunRow, run_id)
            if run_row is None:
                raise RunNotFoundError(run_id)

            rows = (
                session.execute(
                    select(RunEventRow)
                    .where(RunEventRow.run_id == run_id, RunEventRow.sequence > after_seq)
                    .order_by(RunEventRow.sequence.asc())
                    .limit(bounded_limit)
                )
                .scalars()
                .all()
            )
            events = [
                {
                    "runId": r.run_id,
                    "sequence": r.sequence,
                    "simMinute": r.sim_minute,
                    "type": r.type,
                    "entityId": r.entity_id,
                    "correlationId": r.correlation_id,
                    "payload": r.payload_json,
                }
                for r in rows
            ]
            next_after = events[-1]["sequence"] if events else after_seq
            return {
                "events": events,
                "nextAfter": next_after,
                "snapshotVersion": run_row.version,
            }

    def get_replay(self, run_id: str, sequence: int) -> Snapshot:
        with self.session_factory() as session:
            run_row = session.get(RunRow, run_id)
            if run_row is None:
                raise RunNotFoundError(run_id)
            cp = (
                session.execute(
                    select(RunCheckpointRow).where(
                        RunCheckpointRow.run_id == run_id,
                        RunCheckpointRow.sequence == sequence,
                    )
                )
                .scalar_one_or_none()
            )
            if cp is None:
                raise EntityNotFoundError(f"Checkpoint sequence {sequence} not found for run {run_id}")
            return copy.deepcopy(cp.snapshot_json)

    def get_decision_detail(self, run_id: str, decision_id: str) -> dict[str, Any]:
        wall_now = self._wall_clock()
        with self.session_factory() as session:
            run_row = session.get(RunRow, run_id)
            if run_row is None:
                raise RunNotFoundError(run_id)
            snap = run_row.active_snapshot_json
            decision = next((d for d in snap.get("decisions", []) if d.get("id") == decision_id), None)
            if decision is None:
                raise EntityNotFoundError(f"Decision {decision_id} not found for run {run_id}")

            ev_rows = (
                session.execute(
                    select(EvidenceRow).where(EvidenceRow.run_id == run_id)
                )
                .scalars()
                .all()
            )
            wall_by_ev = {r.evidence_id: r.retrieved_wall_at.isoformat() for r in ev_rows}
            evidence_out = [
                {
                    **ev,
                    "retrievedWallAt": wall_by_ev.get(str(ev.get("id"))),
                    "independentWallTime": wall_now.isoformat(),
                }
                for ev in snap.get("evidence", [])
            ]

            quotes = list(decision.get("quotes") or [])
            scores = [
                {
                    "supplierId": q.get("supplierId"),
                    "score": q.get("score"),
                    "total": q.get("total"),
                    "eta": q.get("eta"),
                    "risk": q.get("risk"),
                    "quoteHash": q.get("hash"),
                }
                for q in quotes
            ]
            eligibility = {
                str(q.get("supplierId")): {
                    "eligible": bool(q.get("eligible")),
                    "review": bool(q.get("review")),
                    "reasons": list(q.get("reasons") or []),
                    "expiresAt": q.get("expiresAt"),
                }
                for q in quotes
            }
            approvals = [
                a for a in snap.get("approvals", []) if a.get("decisionId") == decision_id
            ]
            return {
                "decision": copy.deepcopy(decision),
                "policy": copy.deepcopy(snap.get("policy", {})),
                "evidence": evidence_out,
                "scores": scores,
                "eligibility": eligibility,
                "approvals": copy.deepcopy(approvals),
                "snapshotVersion": run_row.version,
                "stopEpoch": run_row.stop_epoch,
                "stopped": run_row.stopped,
                "evidenceWallTime": wall_now.isoformat(),
            }

    def get_audit(self, run_id: str) -> dict[str, Any]:
        wall_now = self._wall_clock()
        with self.session_factory() as session:
            run_row = session.get(RunRow, run_id)
            if run_row is None:
                raise RunNotFoundError(run_id)
            ev_rows = (
                session.execute(
                    select(RunEventRow)
                    .where(RunEventRow.run_id == run_id)
                    .order_by(RunEventRow.sequence.asc())
                    .limit(self.settings.max_audit_events)
                )
                .scalars()
                .all()
            )
            cmd_rows = (
                session.execute(
                    select(RunCommandRow)
                    .where(RunCommandRow.run_id == run_id)
                    .order_by(RunCommandRow.id.asc())
                    .limit(self.settings.max_audit_events)
                )
                .scalars()
                .all()
            )
            app_rows = (
                session.execute(select(ApprovalRow).where(ApprovalRow.run_id == run_id))
                .scalars()
                .all()
            )
            res_rows = (
                session.execute(
                    select(BudgetReservationRow).where(BudgetReservationRow.run_id == run_id)
                )
                .scalars()
                .all()
            )

            snap = run_row.active_snapshot_json
            return redact_secrets(
                {
                    "runId": run_row.id,
                    "schemaVersion": int(snap.get("schemaVersion", 1)),
                    "exportedAt": wall_now.isoformat(),
                    "snapshotVersion": run_row.version,
                    "stopEpoch": run_row.stop_epoch,
                    "stopped": run_row.stopped,
                    "preset": run_row.preset,
                    "seed": run_row.seed,
                    "mode": run_row.mode,
                    "budget": run_row.budget,
                    "spent": run_row.spent,
                    "avoided": run_row.avoided,
                    "overrides": run_row.overrides,
                    "events": [
                        {
                            "runId": e.run_id,
                            "sequence": e.sequence,
                            "simMinute": e.sim_minute,
                            "type": e.type,
                            "entityId": e.entity_id,
                            "correlationId": e.correlation_id,
                            "payload": e.payload_json,
                        }
                        for e in ev_rows
                    ],
                    "commands": [
                        {
                            "commandId": c.command_id,
                            "actor": c.actor,
                            "role": c.role,
                            "actionType": c.action_type,
                            "resultOk": c.result_ok,
                            "resultMessage": c.result_message,
                            "resultVersion": c.result_version,
                            "httpStatus": c.http_status,
                            "sequence": c.sequence,
                            "simMinute": c.sim_minute,
                            "createdAt": c.created_at.isoformat(),
                        }
                        for c in cmd_rows
                    ],
                    "orders": copy.deepcopy(snap.get("orders") or []),
                    "approvals": [
                        {
                            "id": a.approval_id,
                            "decisionId": a.decision_id,
                            "revision": a.revision,
                            "quoteHash": a.quote_hash,
                            "supplierId": a.supplier_id,
                            "total": a.total,
                            "packs": a.packs,
                            "unit": a.unit,
                            "actor": a.actor,
                            "reason": a.reason,
                            "expiresAt": a.expires_at,
                            "stopEpoch": a.stop_epoch,
                            "status": a.status,
                        }
                        for a in app_rows
                    ],
                    "budgetReservations": [
                        {
                            "orderId": r.order_id,
                            "material": r.material,
                            "supplierId": r.supplier_id,
                            "amount": r.amount,
                            "status": r.status,
                            "stopEpoch": r.stop_epoch,
                        }
                        for r in res_rows
                    ],
                }
            )

    def format_audit_csv(self, audit: dict[str, Any]) -> str:
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["runId", "sequence", "simMinute", "type", "entityId", "correlationId", "payload"])
        for ev in audit["events"]:
            writer.writerow(
                [
                    ev["runId"],
                    ev["sequence"],
                    ev["simMinute"],
                    ev["type"],
                    ev["entityId"],
                    ev["correlationId"],
                    canonical_json(ev["payload"]),
                ]
            )
        return buf.getvalue()

    def _disarm_open_approvals(self, snapshot: Snapshot) -> None:
        """Guarantees stop durably disarms every pending or approved approval."""
        for app in snapshot.get("approvals") or []:
            if app.get("status") in ("pending", "approved"):
                app["status"] = "stale"

    def execute_command(
        self,
        *,
        run_id: str,
        command_id: str,
        expected_version: int,
        action: dict[str, Any],
        actor: str,
        role: str,
    ) -> tuple[int, dict[str, Any]]:
        """
        Executes a state transition inside ONE serialized DB transaction per run:
        1. Acquire SQLite BEGIN IMMEDIATE or PostgreSQL SELECT ... FOR UPDATE on runs row.
        2. Check idempotency (run_id, command_id) BEFORE expectedVersion.
           - Matching payload -> return exact stored prior Result and HTTP status.
           - Different payload -> return HTTP 409 conflict Result with snapshotPath.
        3. For non-stop actions, enforce expectedVersion == run.version (409 on stale).
        4. Stop bypasses expectedVersion, durably bumps stopEpoch, disarms approvals.
        5. Persist snapshot, immutable events, checkpoints, projections, idempotency row,
           and outbox atomically. Publish WS updates strictly AFTER commit succeeds.
        """
        wall_now = self._wall_clock()
        now_ms = int(self._clock_ms())
        action_type = str(action.get("type", ""))
        p_hash = payload_hash(action)
        ws_messages: list[tuple[str, dict[str, Any]]] = []

        with write_transaction(self.session_factory, self.settings.is_sqlite) as session:
            run_row = lock_run_row(session, run_id, self.settings.is_postgres)
            if run_row is None:
                raise RunNotFoundError(run_id)

            # ── Step 1: Idempotency BEFORE expectedVersion ──────────
            existing_cmd = (
                session.execute(
                    select(RunCommandRow).where(
                        RunCommandRow.run_id == run_id,
                        RunCommandRow.command_id == command_id,
                    )
                )
                .scalar_one_or_none()
            )
            if existing_cmd is not None:
                if existing_cmd.payload_hash == p_hash:
                    return existing_cmd.http_status, copy.deepcopy(existing_cmd.result_json)
                conflict_body = {
                    "ok": False,
                    "version": run_row.version,
                    "message": f"Conflict: commandId {command_id} reused with different payload",
                    "snapshotPath": f"/api/v1/runs/{run_id}/snapshot",
                    "conflictReason": "idempotency_payload_mismatch",
                }
                return 409, conflict_body

            # ── Step 2: Version check (stop ALWAYS bypasses) ────────
            if action_type != "stop" and expected_version != run_row.version:
                conflict_body = {
                    "ok": False,
                    "version": run_row.version,
                    "message": f"Stale version: expected {run_row.version}, got {expected_version}",
                    "snapshotPath": f"/api/v1/runs/{run_id}/snapshot",
                    "conflictReason": "stale_version",
                }
                return 409, conflict_body

            # ── Step 3: Special persisted replay branch command ─────
            if action_type == "branch":
                return self._execute_branch_locked(
                    session=session,
                    source_run=run_row,
                    command_id=command_id,
                    sequence=int(action["sequence"]),
                    actor=actor,
                    role=role,
                    p_hash=p_hash,
                    action=action,
                    wall_now=wall_now,
                    now_ms=now_ms,
                )

            # ── Step 4: Execute authoritative pure engine transition ─
            next_snap = copy.deepcopy(run_row.active_snapshot_json)
            prev_stop_epoch = int(next_snap["run"]["stopEpoch"])
            recorded: list[tuple[EventDict, Snapshot]] = []

            def _hook(snap_after: Snapshot, ev: EventDict) -> None:
                recorded.append((copy.deepcopy(ev), copy.deepcopy(snap_after)))

            result = dict(self.domain.apply_action(next_snap, copy.deepcopy(action), on_event=_hook))

            if action_type == "stop" and result.get("ok"):
                # Enforce durability invariant even if a test fixture omits stopEpoch bump or approval disarming
                if int(next_snap["run"]["stopEpoch"]) <= prev_stop_epoch:
                    next_snap["run"]["stopEpoch"] = prev_stop_epoch + 1
                next_snap["run"]["stopped"] = True
                self._disarm_open_approvals(next_snap)
                result["version"] = int(next_snap["version"])

            if not result.get("ok"):
                # Rejected engine actions remain strictly side-effect free on live state/journal.
                status_code = 409 if "stale" in str(result.get("message", "")).lower() else 422
                return status_code, result

            final_minute = int(next_snap["clock"]["minute"])
            final_version = int(next_snap["version"])
            for ev, cp_snap in recorded:
                if int(ev["simMinute"]) == final_minute:
                    cp_snap["version"] = final_version

            latest_seq = self._persist_events_and_checkpoints(session, run_id, recorded, wall_now)
            if latest_seq == 0:
                latest_seq = run_row.latest_sequence

            self._apply_snapshot_to_run_row(
                run_row,
                next_snap,
                latest_seq,
                wall_now,
                now_ms=now_ms if action_type in ("play", "step", "pause", "speed") else None,
            )
            if action_type in ("pause", "step"):
                run_row.clock_remainder_ms = 0

            sync_snapshot_projections(session, run_id, next_snap, wall_now)

            session.add(
                RunCommandRow(
                    run_id=run_id,
                    command_id=command_id,
                    actor=actor,
                    role=role,
                    action_type=action_type,
                    payload_hash=p_hash,
                    action_json=copy.deepcopy(action),
                    result_ok=bool(result["ok"]),
                    result_message=str(result["message"]),
                    result_version=final_version,
                    http_status=200,
                    result_json=copy.deepcopy(result),
                    sequence=latest_seq,
                    sim_minute=final_minute,
                    created_at=wall_now,
                )
            )

            for ev, _ in recorded:
                ws_messages.append(
                    (
                        run_id,
                        {
                            "type": "event",
                            "event": ev,
                            "snapshotVersion": final_version,
                        },
                    )
                )
            if not recorded:
                ws_messages.append(
                    (
                        run_id,
                        {
                            "type": "heartbeat",
                            "latestSequence": latest_seq,
                            "snapshotVersion": final_version,
                        },
                    )
                )

        # Publish strictly after DB commit succeeds
        for target_run, msg in ws_messages:
            self._emit_ws(target_run, msg)
        return 200, result

    def _execute_branch_locked(
        self,
        *,
        session: Session,
        source_run: RunRow,
        command_id: str,
        sequence: int,
        actor: str,
        role: str,
        p_hash: str,
        action: dict[str, Any],
        wall_now: datetime,
        now_ms: int,
    ) -> tuple[int, dict[str, Any]]:
        cp = (
            session.execute(
                select(RunCheckpointRow).where(
                    RunCheckpointRow.run_id == source_run.id,
                    RunCheckpointRow.sequence == sequence,
                )
            )
            .scalar_one_or_none()
        )
        if cp is None:
            return 404, {
                "ok": False,
                "version": source_run.version,
                "message": f"Checkpoint sequence {sequence} not found",
            }

        base_root = re.sub(r"-b\d+-\d+$", "", source_run.id)
        existing_count = session.execute(
            select(func.count(RunRow.id)).where(RunRow.id.like(f"{base_root}-b{sequence}-%"))
        ).scalar_one()
        idx = int(existing_count) + 1
        new_run_id = f"{base_root}-b{sequence}-{idx}"
        while session.get(RunRow, new_run_id) is not None:
            idx += 1
            new_run_id = f"{base_root}-b{sequence}-{idx}"

        branched_snap = copy.deepcopy(cp.snapshot_json)
        branched_snap["run"]["id"] = new_run_id
        branched_snap["clock"]["paused"] = True
        for ev in branched_snap.get("events") or []:
            ev["runId"] = new_run_id
        for pend in branched_snap.get("pending") or []:
            pend["runId"] = new_run_id

        next_seq = sequence + 1
        branch_ev: EventDict = {
            "runId": new_run_id,
            "sequence": next_seq,
            "simMinute": int(branched_snap["clock"]["minute"]),
            "type": "branch",
            "entityId": new_run_id,
            "correlationId": f"{new_run_id}-branch-{sequence}",
            "payload": {
                "sourceRunId": source_run.id,
                "sourceSequence": sequence,
                "message": f"Branched sandbox run {new_run_id} from sequence {sequence}",
            },
        }
        branched_snap.setdefault("events", []).append(branch_ev)
        branched_snap["version"] = int(source_run.version) + 1

        new_run_row = RunRow(
            id=new_run_id,
            preset=str(branched_snap["run"]["preset"]),
            seed=int(branched_snap["run"]["seed"]),
            mode=source_run.mode,
            guided=bool(branched_snap["run"]["guided"]),
            target=int(branched_snap["run"]["target"]),
            budget=int(branched_snap["run"]["budget"]),
            stop_epoch=int(branched_snap["run"]["stopEpoch"]),
            stopped=bool(branched_snap["run"]["stopped"]),
            clock_minute=int(branched_snap["clock"]["minute"]),
            clock_paused=True,
            clock_speed=int(branched_snap["clock"]["speed"]),
            clock_remainder_ms=0,
            clock_last_tick_ms=now_ms,
            version=int(branched_snap["version"]),
            latest_sequence=next_seq,
            spent=int(branched_snap.get("spent", 0)),
            avoided=int(branched_snap.get("avoided", 0)),
            overrides=int(branched_snap.get("overrides", 0)),
            active_snapshot_json=copy.deepcopy(branched_snap),
            created_at=wall_now,
            updated_at=wall_now,
        )
        session.add(new_run_row)
        session.flush()

        # Copy immutable history <= sequence onto the new run ID
        src_events = (
            session.execute(
                select(RunEventRow)
                .where(RunEventRow.run_id == source_run.id, RunEventRow.sequence <= sequence)
                .order_by(RunEventRow.sequence.asc())
            )
            .scalars()
            .all()
        )
        src_cps = (
            session.execute(
                select(RunCheckpointRow)
                .where(RunCheckpointRow.run_id == source_run.id, RunCheckpointRow.sequence <= sequence)
                .order_by(RunCheckpointRow.sequence.asc())
            )
            .scalars()
            .all()
        )
        cp_by_seq = {c.sequence: c for c in src_cps}
        copied_entries: list[tuple[EventDict, Snapshot]] = []
        for se in src_events:
            sc = cp_by_seq.get(se.sequence)
            c_snap = copy.deepcopy(sc.snapshot_json) if sc is not None else copy.deepcopy(branched_snap)
            c_snap["run"]["id"] = new_run_id
            copied_entries.append(
                (
                    {
                        "runId": new_run_id,
                        "sequence": se.sequence,
                        "simMinute": se.sim_minute,
                        "type": se.type,
                        "entityId": se.entity_id,
                        "correlationId": se.correlation_id,
                        "payload": copy.deepcopy(se.payload_json),
                    },
                    c_snap,
                )
            )
        copied_entries.append((branch_ev, copy.deepcopy(branched_snap)))
        self._persist_events_and_checkpoints(session, new_run_id, copied_entries, wall_now)
        sync_snapshot_projections(session, new_run_id, branched_snap, wall_now)

        result = {
            "ok": True,
            "version": int(branched_snap["version"]),
            "runId": new_run_id,
            "message": f"Branched into {new_run_id} from sequence {sequence}",
        }
        session.add(
            RunCommandRow(
                run_id=source_run.id,
                command_id=command_id,
                actor=actor,
                role=role,
                action_type="branch",
                payload_hash=p_hash,
                action_json=copy.deepcopy(action),
                result_ok=True,
                result_message=result["message"],
                result_version=result["version"],
                http_status=200,
                result_json=copy.deepcopy(result),
                sequence=next_seq,
                sim_minute=int(branched_snap["clock"]["minute"]),
                created_at=wall_now,
            )
        )
        return 200, result

    def compute_forecasts(
        self,
        *,
        run_id: str,
        decision_id: str,
        target_override: int | None = None,
        expected_version: int | None = None,
    ) -> list[dict[str, Any]]:
        with self.session_factory() as session:
            run_row = session.get(RunRow, run_id)
            if run_row is None:
                raise RunNotFoundError(run_id)
            if expected_version is not None and expected_version != run_row.version:
                raise RuntimeError(
                    f"Stale version: expected {run_row.version}, got {expected_version}"
                )
            snap_copy = copy.deepcopy(run_row.active_snapshot_json)
        return self.domain.compute_futures(snap_copy, decision_id, target_override)

    def tick_active_runs(self, max_minutes_override: int | None = None) -> int:
        """
        Advances every unpaused run within the configured bounded delta so 20x simulation
        never skips event boundaries and recovers cleanly after server restarts.
        Stop vs pause distinction: stopped runs continue advancing time if unpaused while
        blocking automated/manual orders inside the engine.
        """
        with self.session_factory() as session:
            run_ids = (
                session.execute(
                    select(RunRow.id).where(RunRow.clock_paused.is_(False))
                )
                .scalars()
                .all()
            )
        advanced_count = 0
        for run_id in run_ids:
            if self.tick_run(run_id, max_minutes_override=max_minutes_override):
                advanced_count += 1
        return advanced_count

    def tick_run(self, run_id: str, max_minutes_override: int | None = None) -> bool:
        now_ms = int(self._clock_ms())
        wall_now = self._wall_clock()
        cap = max(1, max_minutes_override or self.settings.max_catchup_minutes_per_tick)
        ws_messages: list[tuple[str, dict[str, Any]]] = []

        with write_transaction(self.session_factory, self.settings.is_sqlite) as session:
            run_row = lock_run_row(session, run_id, self.settings.is_postgres)
            if run_row is None or run_row.clock_paused:
                return False

            # Bound elapsed wall-time catchup safely across process restarts
            last_ms = run_row.clock_last_tick_ms or now_ms
            elapsed_ms = max(0, min(now_ms - last_ms, 10_000))
            sim_units = run_row.clock_remainder_ms + elapsed_ms * 6 * max(1, run_row.clock_speed)
            whole_minutes = min(cap, sim_units // 1000)
            remainder = sim_units % 1000

            run_row.clock_last_tick_ms = now_ms
            if whole_minutes < 1:
                run_row.clock_remainder_ms = remainder
                return False

            next_snap = copy.deepcopy(run_row.active_snapshot_json)
            recorded: list[tuple[EventDict, Snapshot]] = []

            def _hook(snap_after: Snapshot, ev: EventDict) -> None:
                recorded.append((copy.deepcopy(ev), copy.deepcopy(snap_after)))

            paused_for_cp = self.domain.advance_clock(
                next_snap,
                int(whole_minutes),
                pause_on_guided_checkpoint=True,
                on_event=_hook,
            )
            next_snap["version"] = int(next_snap["version"]) + 1
            final_version = int(next_snap["version"])
            final_minute = int(next_snap["clock"]["minute"])
            for ev, cp_snap in recorded:
                if int(ev["simMinute"]) == final_minute:
                    cp_snap["version"] = final_version

            latest_seq = self._persist_events_and_checkpoints(session, run_id, recorded, wall_now)
            if latest_seq == 0:
                latest_seq = run_row.latest_sequence

            run_row.clock_remainder_ms = 0 if paused_for_cp else remainder
            self._apply_snapshot_to_run_row(run_row, next_snap, latest_seq, wall_now, now_ms=now_ms)
            sync_snapshot_projections(session, run_id, next_snap, wall_now)

            for ev, _ in recorded:
                ws_messages.append(
                    (
                        run_id,
                        {
                            "type": "event",
                            "event": ev,
                            "snapshotVersion": final_version,
                        },
                    )
                )
            if not recorded:
                ws_messages.append(
                    (
                        run_id,
                        {
                            "type": "heartbeat",
                            "latestSequence": latest_seq,
                            "snapshotVersion": final_version,
                        },
                    )
                )

        for target_run, msg in ws_messages:
            self._emit_ws(target_run, msg)
        return True
