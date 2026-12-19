from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from forge_server.api import ApiSettings, create_app
from forge_server.api.db import run_migrations
from forge_server.api.models import (
    ApprovalRow,
    BudgetReservationRow,
    DecisionRow,
    EvidenceRow,
    MaterialLedgerRow,
    OutboxRow,
    PurchaseOrderRow,
    QuoteRow,
    RunCheckpointRow,
    RunCommandRow,
    RunEventRow,
    RunRow,
    ShipmentRow,
)

from .fixtures import DeterministicFixtureDomain


def _make_client(
    tmp_path: Path,
    *,
    db_name: str = "forge-test.db",
    domain: DeterministicFixtureDomain | None = None,
    settings_kwargs: dict | None = None,
    clock_ms: list[int] | None = None,
) -> tuple[TestClient, DeterministicFixtureDomain, Path]:
    db_file = tmp_path / db_name
    dom = domain or DeterministicFixtureDomain()
    kw = settings_kwargs or {}
    cfg = ApiSettings(
        database_url=f"sqlite:///{db_file.as_posix()}",
        clock_enabled=False,
        auto_migrate=True,
        **kw,
    )
    clk = (lambda: clock_ms[0]) if clock_ms is not None else None
    app = create_app(domain=dom, settings=cfg, clock_ms=clk)
    return TestClient(app), dom, db_file


def test_openapi_routes_and_health(tmp_path: Path) -> None:
    client, _dom, db_file = _make_client(tmp_path)
    with client:
        r = client.get("/api/v1/health")
        assert r.status_code == 200
        body = r.json()
        assert body["status"] == "ok"
        assert body["schemaVersion"] == 1
        assert body["dialect"] == "sqlite"

        schema = client.get("/openapi.json").json()
        paths = set(schema["paths"].keys())
        expected = {
            "/api/v1/health",
            "/api/v1/auth/session",
            "/api/v1/auth/logout",
            "/api/v1/scenarios",
            "/api/v1/models",
            "/api/v1/runs",
            "/api/v1/runs/{run_id}/snapshot",
            "/api/v1/runs/{run_id}/commands",
            "/api/v1/runs/{run_id}/forecasts",
            "/api/v1/runs/{run_id}/events",
            "/api/v1/runs/{run_id}/replay",
            "/api/v1/runs/{run_id}/audit",
            "/api/v1/runs/{run_id}/decisions/{decision_id}",
            "/api/v1/runs/{run_id}/decisions/{decision_id}/review",
            "/api/v1/runs/{run_id}/agent/stop",
            "/api/v1/runs/{run_id}/agent/resume",
        }
        assert expected.issubset(paths)
        assert db_file.exists()

        # Scenarios come from shared seed JSON; models advertise deterministic default + Gemini v1 analyst
        sc = client.get("/api/v1/scenarios").json()
        assert len(sc) == 6
        assert {item["id"] for item in sc} == {"film", "bearing", "steel", "gasket", "paint", "monsoon"}
        models = client.get("/api/v1/models").json()
        assert len(models) == 2
        assert models[0]["id"] == "deterministic-rules-v1"
        assert models[0]["mode"] == "scripted"
        assert models[1]["role"] == "decision-analyst"


def test_migration_reuse_on_same_file_and_wal_mode(tmp_path: Path) -> None:
    client, _dom, db_file = _make_client(tmp_path, db_name="reuse.db")
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005, "guided": True}).json()
        run_id = snap["run"]["id"]
        with client.app.state.engine.connect() as conn:
            mode = conn.execute(text("PRAGMA journal_mode")).scalar_one()
            assert str(mode).lower() == "wal"

    # Re-run migrations and reopen a brand-new app against the SAME DB file
    cfg = ApiSettings(database_url=f"sqlite:///{db_file.as_posix()}", clock_enabled=False)
    run_migrations(cfg)
    app2 = create_app(domain=DeterministicFixtureDomain(), settings=cfg)
    with TestClient(app2) as client2:
        got = client2.get(f"/api/v1/runs/{run_id}/snapshot")
        assert got.status_code == 200
        assert got.json()["run"]["id"] == run_id


def test_empty_run_and_projection_integrity(tmp_path: Path) -> None:
    client, _dom, _db = _make_client(tmp_path)
    with client:
        res = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005, "guided": True})
        assert res.status_code == 201
        snap = res.json()
        run_id = snap["run"]["id"]

        # Place one manual order to populate purchase_orders, shipments, budget_reservations, outbox
        cmd = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={
                "commandId": "cmd-po-1",
                "expectedVersion": snap["version"],
                "action": {"type": "manual", "supplierId": "wrapnest", "packs": 3, "reason": "Restock film"},
            },
        )
        assert cmd.status_code == 200
        assert cmd.json()["ok"] is True

        sf = client.app.state.session_factory
        with sf() as session:
            assert session.get(RunRow, run_id) is not None
            assert session.execute(select(func.count(MaterialLedgerRow.id)).where(MaterialLedgerRow.run_id == run_id)).scalar_one() == 2
            assert session.execute(select(func.count(DecisionRow.id)).where(DecisionRow.run_id == run_id)).scalar_one() == 1
            assert session.execute(select(func.count(QuoteRow.id)).where(QuoteRow.run_id == run_id)).scalar_one() == 2
            assert session.execute(select(func.count(EvidenceRow.id)).where(EvidenceRow.run_id == run_id)).scalar_one() == 1
            assert session.execute(select(func.count(ApprovalRow.id)).where(ApprovalRow.run_id == run_id)).scalar_one() == 1
            assert session.execute(select(func.count(PurchaseOrderRow.id)).where(PurchaseOrderRow.run_id == run_id)).scalar_one() == 1
            assert session.execute(select(func.count(ShipmentRow.id)).where(ShipmentRow.run_id == run_id)).scalar_one() == 1
            assert session.execute(select(func.count(BudgetReservationRow.id)).where(BudgetReservationRow.run_id == run_id)).scalar_one() == 1
            assert session.execute(select(func.count(RunEventRow.id)).where(RunEventRow.run_id == run_id)).scalar_one() == 2
            assert session.execute(select(func.count(RunCheckpointRow.id)).where(RunCheckpointRow.run_id == run_id)).scalar_one() == 2
            assert session.execute(select(func.count(OutboxRow.id)).where(OutboxRow.run_id == run_id)).scalar_one() == 2
            assert session.execute(select(func.count(RunCommandRow.id)).where(RunCommandRow.run_id == run_id)).scalar_one() == 1


def test_version_conflict_and_idempotency_precedence(tmp_path: Path) -> None:
    client, _dom, _db = _make_client(tmp_path)
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005}).json()
        run_id = snap["run"]["id"]
        v0 = snap["version"]

        # Execute command A at v0 -> moves to v1
        first = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={
                "commandId": "cmd-a",
                "expectedVersion": v0,
                "action": {"type": "manual", "supplierId": "wrapnest", "packs": 3, "reason": "First"},
            },
        )
        assert first.status_code == 200
        first_body = first.json()
        assert first_body["version"] == v0 + 1

        # Retry command A with STALE expectedVersion v0 -> idempotency checked FIRST, returns prior 200 Result!
        replay = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={
                "commandId": "cmd-a",
                "expectedVersion": v0,
                "action": {"type": "manual", "supplierId": "wrapnest", "packs": 3, "reason": "First"},
            },
        )
        assert replay.status_code == 200
        assert replay.json() == first_body

        # Same commandId with DIFFERENT payload -> HTTP 409 conflict with snapshotPath
        mismatch = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={
                "commandId": "cmd-a",
                "expectedVersion": v0 + 1,
                "action": {"type": "manual", "supplierId": "wrapnest", "packs": 4, "reason": "Tampered"},
            },
        )
        assert mismatch.status_code == 409
        mb = mismatch.json()
        assert mb["ok"] is False
        assert mb["conflictReason"] == "idempotency_payload_mismatch"
        assert mb["snapshotPath"] == f"/api/v1/runs/{run_id}/snapshot"

        # New commandId with STALE expectedVersion -> HTTP 409 Result-compatible body
        stale = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={
                "commandId": "cmd-b",
                "expectedVersion": v0,
                "action": {"type": "pause"},
            },
        )
        assert stale.status_code == 409
        sb = stale.json()
        assert sb["ok"] is False
        assert sb["version"] == v0 + 1
        assert sb["conflictReason"] == "stale_version"
        assert sb["snapshotPath"] == f"/api/v1/runs/{run_id}/snapshot"


def test_stop_bypasses_version_disarms_approvals_and_blocks_review(tmp_path: Path) -> None:
    client, _dom, _db = _make_client(tmp_path)
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005}).json()
        run_id = snap["run"]["id"]
        v0 = snap["version"]

        # Client 1 pauses (moves version from v0 -> v0+1)
        assert client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={"commandId": "cmd-pause", "expectedVersion": v0, "action": {"type": "pause"}},
        ).status_code == 200

        # Client 2 sends stop with NO expectedVersion requirement -> succeeds and bumps stopEpoch
        stop_res = client.post(
            f"/api/v1/runs/{run_id}/agent/stop",
            json={"commandId": "cmd-stop-1"},
        )
        assert stop_res.status_code == 200
        after_stop = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        assert after_stop["run"]["stopped"] is True
        assert after_stop["run"]["stopEpoch"] == 1
        assert all(a["status"] == "stale" for a in after_stop["approvals"])

        # Subsequent approve review while stopped is rejected cleanly
        rev = client.post(
            f"/api/v1/runs/{run_id}/decisions/film/review",
            json={
                "commandId": "cmd-rev-blocked",
                "expectedVersion": after_stop["version"],
                "action": {
                    "type": "review",
                    "decisionId": "film",
                    "revision": 1,
                    "supplierId": "wrapnest",
                    "quoteHash": "q-wrapnest-1",
                    "action": "approve",
                    "reason": "Attempt while stopped",
                },
            },
        )
        assert rev.status_code == 422
        assert rev.json()["ok"] is False

        # Path/body mismatch on review endpoint is rejected
        bad_rev = client.post(
            f"/api/v1/runs/{run_id}/decisions/steel/review",
            json={
                "commandId": "cmd-rev-mismatch",
                "expectedVersion": after_stop["version"],
                "action": {
                    "type": "review",
                    "decisionId": "film",
                    "revision": 1,
                    "supplierId": "wrapnest",
                    "quoteHash": "q-wrapnest-1",
                    "action": "hold",
                    "reason": "Mismatch",
                },
            },
        )
        assert bad_rev.status_code == 422

        # Resume requires fresh expectedVersion
        bad_resume = client.post(
            f"/api/v1/runs/{run_id}/agent/resume",
            json={"commandId": "cmd-resume-stale", "expectedVersion": v0},
        )
        assert bad_resume.status_code == 409

        ok_resume = client.post(
            f"/api/v1/runs/{run_id}/agent/resume",
            json={"commandId": "cmd-resume-ok", "expectedVersion": after_stop["version"]},
        )
        assert ok_resume.status_code == 200
        resumed = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        assert resumed["run"]["stopped"] is False


def test_replay_branch_audit_redaction_and_forecasts(tmp_path: Path) -> None:
    client, _dom, _db = _make_client(tmp_path)
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005}).json()
        run_id = snap["run"]["id"]

        # Place order (contains secretApiToken in fixture event payload to verify redaction)
        r = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={
                "commandId": "cmd-order-1",
                "expectedVersion": snap["version"],
                "action": {"type": "manual", "supplierId": "wrapnest", "packs": 3, "reason": "Audit test"},
            },
        )
        assert r.status_code == 200

        # Replay checkpoint 1 has zero orders
        cp1 = client.get(f"/api/v1/runs/{run_id}/replay?sequence=1")
        assert cp1.status_code == 200
        assert cp1.json()["orders"] == []

        # Branch from checkpoint 1 -> returns optional runId inside Result
        br = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={"commandId": "cmd-branch-1", "expectedVersion": r.json()["version"], "action": {"type": "branch", "sequence": 1}},
        )
        assert br.status_code == 200
        new_run_id = br.json()["runId"]
        assert new_run_id is not None and new_run_id != run_id

        # Idempotent retry returns exact same runId
        br_retry = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={"commandId": "cmd-branch-1", "expectedVersion": r.json()["version"], "action": {"type": "branch", "sequence": 1}},
        )
        assert br_retry.status_code == 200
        assert br_retry.json()["runId"] == new_run_id

        # Branched run has zero orders while source keeps its order
        assert client.get(f"/api/v1/runs/{new_run_id}/snapshot").json()["orders"] == []
        assert len(client.get(f"/api/v1/runs/{run_id}/snapshot").json()["orders"]) == 1

        # Audit JSON redacts secret-looking fields & CSV export works
        audit = client.get(f"/api/v1/runs/{run_id}/audit").json()
        assert "must-not-leak" not in str(audit)
        assert audit["events"][1]["payload"]["secretApiToken"] == "[REDACTED]"

        csv_res = client.get(f"/api/v1/runs/{run_id}/audit?format=csv")
        assert csv_res.status_code == 200
        assert "runId,sequence,simMinute" in csv_res.text

        # Decision detail includes independent wall clock time and quote scores
        dec = client.get(f"/api/v1/runs/{run_id}/decisions/film").json()
        assert dec["decision"]["id"] == "film"
        assert "evidenceWallTime" in dec
        assert dec["evidence"][0]["retrievedWallAt"] is not None
        assert len(dec["scores"]) == 2

        # Forecasts return 60/100/80 read-only branches; invalid decision gives 422
        fc = client.post(f"/api/v1/runs/{run_id}/forecasts", json={"decisionId": "film"})
        assert fc.status_code == 200
        assert [b["frames"][0]["shipped"] for b in fc.json()] == [60, 100, 80]
        assert client.post(f"/api/v1/runs/{run_id}/forecasts", json={"decisionId": "missing"}).status_code == 422


def test_order_event_atomicity_rollback(tmp_path: Path) -> None:
    dom = DeterministicFixtureDomain()
    dom.fail_on_action = "manual"
    client, _dom, _db = _make_client(tmp_path, domain=dom)
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005}).json()
        run_id = snap["run"]["id"]
        v0 = snap["version"]

        with pytest.raises(RuntimeError, match="Simulated mid-transition"):
            client.post(
                f"/api/v1/runs/{run_id}/commands",
                json={
                    "commandId": "cmd-fail",
                    "expectedVersion": v0,
                    "action": {"type": "manual", "supplierId": "wrapnest", "packs": 3, "reason": "Should rollback"},
                },
            )

        # Verify ZERO partial orders, events, checkpoints, outbox or version bumps leaked
        after = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        assert after["version"] == v0
        assert after["orders"] == []
        events_page = client.get(f"/api/v1/runs/{run_id}/events?after=0").json()
        assert len(events_page["events"]) == 1


def test_websocket_reconnect_ordered_history_and_stop_vs_pause_clock(tmp_path: Path) -> None:
    clock = [1_000_000]
    client, dom, _db = _make_client(tmp_path, clock_ms=clock)
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005}).json()
        run_id = snap["run"]["id"]

        # First WS connection from after=0 gets opening event seq=1 + heartbeat
        with client.websocket_connect(f"/api/v1/runs/{run_id}/stream?after=0") as ws:
            ev1 = ws.receive_json()
            assert ev1["type"] == "event"
            assert ev1["event"]["sequence"] == 1
            hb1 = ws.receive_json()
            assert hb1["type"] == "heartbeat"
            assert hb1["latestSequence"] == 1

        # While disconnected, play + stop (stopped != paused!) and advance bounded 20x clock
        v = snap["version"]
        assert client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={"commandId": "cmd-speed", "expectedVersion": v, "action": {"type": "speed", "speed": 20}},
        ).status_code == 200
        v += 1
        assert client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={"commandId": "cmd-play", "expectedVersion": v, "action": {"type": "play"}},
        ).status_code == 200
        assert client.post(f"/api/v1/runs/{run_id}/agent/stop", json={"commandId": "cmd-stop"}).status_code == 200

        # Elapsed 10s at 20x = 1200 raw minutes, MUST be capped to max_catchup_minutes_per_tick (48)
        clock[0] += 10_000
        assert client.app.state.service.tick_active_runs() == 1
        assert dom.advance_calls[-1] <= 48

        after_tick = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        assert after_tick["run"]["stopped"] is True
        assert after_tick["clock"]["paused"] is False
        assert after_tick["clock"]["minute"] == 5 + 48

        # Reconnect with after=1 -> receives missed seq=2 and seq=3 strictly in order, zero duplicates!
        with client.websocket_connect(f"/api/v1/runs/{run_id}/stream?after=1") as ws:
            ev2 = ws.receive_json()
            ev3 = ws.receive_json()
            hb2 = ws.receive_json()
            assert ev2["type"] == "event" and ev2["event"]["sequence"] == 2
            assert ev3["type"] == "event" and ev3["event"]["sequence"] == 3
            assert hb2["type"] == "heartbeat" and hb2["latestSequence"] == 3


def test_observer_denial_origin_guard_and_cookie_ws_auth(tmp_path: Path) -> None:
    client, _dom, _db = _make_client(
        tmp_path,
        settings_kwargs={
            "require_auth": True,
            "buyer_token": "buyer-secret-123",
            "observer_token": "observer-secret-456",
            "allowed_origins": ("http://127.0.0.1:5173",),
        },
    )
    with client:
        # Unauthenticated blocked
        assert client.get("/api/v1/scenarios").status_code == 401

        # Disallowed cross-origin rejected
        assert client.get(
            "/api/v1/scenarios",
            headers={"Origin": "https://evil.example", "Authorization": "Bearer buyer-secret-123"},
        ).status_code == 403

        # Bootstrap observer cookie via auth/session (never returns token secret)
        obs_boot = client.post(
            "/api/v1/auth/session",
            json={"role": "observer", "token": "observer-secret-456", "actor": "viewer-1"},
            headers={"Origin": "http://127.0.0.1:5173"},
        )
        assert obs_boot.status_code == 200
        assert "observer-secret-456" not in obs_boot.text
        assert obs_boot.json()["role"] == "observer"

        # Observer cannot create runs
        assert client.post("/api/v1/runs", json={"preset": "film"}).status_code == 403

        # Bootstrap buyer cookie
        buy_boot = client.post(
            "/api/v1/auth/session",
            json={"role": "buyer", "token": "buyer-secret-123", "actor": "alice"},
            headers={"Origin": "http://127.0.0.1:5173"},
        )
        assert buy_boot.status_code == 200
        assert "buyer-secret-123" not in buy_boot.text

        # Buyer creates run and connects WS using the HttpOnly cookie
        snap = client.post("/api/v1/runs", json={"preset": "film"}).json()
        run_id = snap["run"]["id"]
        with client.websocket_connect(
            f"/api/v1/runs/{run_id}/stream?after=0",
            headers={"Origin": "http://127.0.0.1:5173"},
        ) as ws:
            msg = ws.receive_json()
            assert msg["type"] == "event"

        # Disallowed origin rejected on WS
        with pytest.raises(Exception):
            with client.websocket_connect(
                f"/api/v1/runs/{run_id}/stream?after=0",
                headers={"Origin": "https://evil.example"},
            ):
                pass


def test_concurrent_storage_serialization(tmp_path: Path) -> None:
    client, _dom, _db = _make_client(tmp_path, db_name="concurrent.db")
    with client:
        snap = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005}).json()
        run_id = snap["run"]["id"]
        v0 = snap["version"]
        svc = client.app.state.service

        # Fire 6 concurrent threads racing with the SAME expectedVersion v0:
        # exactly ONE thread must win (200), five must cleanly get 409 stale_version (zero SQLite lock errors!)
        def _race(i: int) -> int:
            code, _body = svc.execute_command(
                run_id=run_id,
                command_id=f"race-cmd-{i}",
                expected_version=v0,
                action={"type": "manual", "supplierId": "wrapnest", "packs": 1, "reason": f"race {i}"},
                actor=f"buyer-{i}",
                role="buyer",
            )
            return code

        with ThreadPoolExecutor(max_workers=6) as pool:
            codes = list(pool.map(_race, range(6)))

        assert sorted(codes) == [200, 409, 409, 409, 409, 409]
        final = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        assert final["version"] == v0 + 1
        assert len(final["orders"]) == 1
