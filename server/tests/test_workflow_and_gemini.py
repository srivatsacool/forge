from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from forge_server.ai import GeminiDecisionAnalyst, GeminiSettings
from forge_server.api import ApiSettings, create_app
from forge_server.api.domain_adapter import ProductionDomainAdapter
from forge_server.workflow import (
    DeterministicDecisionPipeline,
    ProcurementSubmissionService,
    ProposalBinding,
)


def _live_client(tmp_path: Path) -> TestClient:
    db_file = tmp_path / "forge-workflow.db"
    cfg = ApiSettings(
        database_url=f"sqlite:///{db_file.as_posix()}",
        clock_enabled=False,
        auto_migrate=True,
    )
    app = create_app(domain=ProductionDomainAdapter(), settings=cfg)
    return TestClient(app)


def _mock_gemini_settings(**overrides: Any) -> GeminiSettings:
    defaults = dict(
        enabled=True,
        api_key="test-key-never-logged",
        model="gemini-decision-1",
        api_version="v1beta",
        base_url="https://generativelanguage.googleapis.com",
        timeout_seconds=12.0,
        max_calls_per_decision=2,
        max_session_calls=5,
        confidence_threshold=0.75,
    )
    defaults.update(overrides)
    return GeminiSettings(**defaults)


def _decisions_ok_response(answers: dict[str, Any]) -> httpx.Response:
    return httpx.Response(
        200,
        json={
            "answers": answers,
            "usage": {
                "total_input_tokens": 184,
                "total_output_tokens": 0,
                "total_tokens": 184,
            },
        },
    )


def test_workflow_blocks_paint_unit_ambiguity_and_monitors_gasket(tmp_path: Path) -> None:
    with _live_client(tmp_path) as client:
        # Paint preset: raw=40 unverified unit must block before arithmetic
        paint_snap = client.post("/api/v1/runs", json={"preset": "paint"}).json()
        paint_res = client.post(f"/api/v1/runs/{paint_snap['run']['id']}/decisions/paint/analyze")
        assert paint_res.status_code == 200
        paint_trace = paint_res.json()
        assert paint_trace["outcome"] == "block"
        assert any(
            s["stage"] == "validate_units" and s["status"] == "blocked"
            for s in paint_trace["stages"]
        )

        # Gasket preset: open PO already covers demand -> monitor
        gasket_snap = client.post("/api/v1/runs", json={"preset": "gasket"}).json()
        gasket_res = client.post(f"/api/v1/runs/{gasket_snap['run']['id']}/decisions/gasket/analyze")
        assert gasket_res.status_code == 200
        gasket_trace = gasket_res.json()
        assert gasket_trace["outcome"] == "monitor"


def test_submission_service_enforces_stop_expiry_hash_and_business_uniqueness(tmp_path: Path) -> None:
    with _live_client(tmp_path) as client:
        snap = client.post("/api/v1/runs", json={"preset": "film"}).json()
        run_id = snap["run"]["id"]
        service = client.app.state.service

        decision = next(d for d in snap["decisions"] if d["id"] == "film")
        eligible_quote = next(q for q in decision["quotes"] if q["eligible"])
        now_min = int(snap["clock"]["minute"])

        # Approve first so engine allows submit
        app_resp = client.post(
            f"/api/v1/runs/{run_id}/decisions/film/review",
            json={
                "commandId": "cmd-approve-film",
                "expectedVersion": snap["version"],
                "action": {
                    "type": "review",
                    "decisionId": "film",
                    "revision": int(decision.get("revision", 1)),
                    "supplierId": eligible_quote["supplierId"],
                    "quoteHash": eligible_quote["hash"],
                    "action": "approve",
                    "reason": "Buyer approved WrapNest",
                },
            },
        )
        assert app_resp.status_code == 200
        snap_after = client.get(f"/api/v1/runs/{run_id}/snapshot").json()

        sub = ProcurementSubmissionService()
        base_binding = ProposalBinding(
            run_id=run_id,
            material="film",
            decision_revision=int(decision.get("revision", 1)),
            supplier_id=eligible_quote["supplierId"],
            quote_hash=eligible_quote["hash"],
            evidence_version=1,
            quantity=int(eligible_quote.get("quantity", eligible_quote.get("packs", 1))),
            unit=str(eligible_quote.get("unit", "mm")),
            total=int(eligible_quote["total"]),
            approval_actor="local-buyer",
            approved_at_minute=now_min,
            valid_until_minute=now_min + 30,
            stop_epoch=int(snap_after["run"]["stopEpoch"]),
        )

        # 1. Forged quote hash rejected
        bad_hash = ProposalBinding(**{**base_binding.__dict__, "quote_hash": "forged-hash"})
        code, body = sub.submit_bound_order(
            run_service=service,
            binding=bad_hash,
            command_id="cmd-bad-hash",
            expected_version=snap_after["version"],
            actor="local-buyer",
            role="buyer",
        )
        assert code == 409
        assert body["conflictReason"] == "quote_hash_mismatch"

        # 2. Expired approval rejected
        expired = ProposalBinding(
            **{**base_binding.__dict__, "approved_at_minute": now_min - 40, "valid_until_minute": now_min - 10}
        )
        code, body = sub.submit_bound_order(
            run_service=service,
            binding=expired,
            command_id="cmd-expired",
            expected_version=snap_after["version"],
            actor="local-buyer",
            role="buyer",
        )
        assert code == 409
        assert body["conflictReason"] == "approval_expired"

        # 3. Valid bound order commits once
        code, body = sub.submit_bound_order(
            run_service=service,
            binding=base_binding,
            command_id="cmd-submit-1",
            expected_version=snap_after["version"],
            actor="local-buyer",
            role="buyer",
        )
        assert code == 200
        assert body["ok"] is True

        # 4. Duplicate submission with DIFFERENT commandId for same requirement revision blocked!
        snap_post = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        code2, body2 = sub.submit_bound_order(
            run_service=service,
            binding=base_binding,
            command_id="cmd-submit-duplicate-race",
            expected_version=snap_post["version"],
            actor="local-buyer",
            role="buyer",
        )
        assert code2 == 409
        assert body2["conflictReason"] == "duplicate_requirement_submission"

        # 5. Stop bumps stopEpoch and blocks any queued proposal bound to old stopEpoch
        stop_resp = client.post(
            f"/api/v1/runs/{run_id}/agent/stop",
            json={"commandId": "cmd-stop-1"},
        )
        assert stop_resp.status_code == 200
        sub2 = ProcurementSubmissionService()
        snap_stopped = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        code3, body3 = sub2.submit_bound_order(
            run_service=service,
            binding=base_binding,
            command_id="cmd-post-stop",
            expected_version=snap_stopped["version"],
            actor="local-buyer",
            role="buyer",
        )
        assert code3 == 409
        assert body3["conflictReason"] == "agent_stopped"


def test_gemini_decisions_api_happy_path_probabilities_and_zero_output_tokens(tmp_path: Path) -> None:
    captured_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured_requests.append(request)
        return _decisions_ok_response(
            {
                "flag_human_review": {"type": "noul", "noul": 0.88, "confidence": 0.92},
                "evidence_conflict": {"type": "noul", "noul": 0.22, "confidence": 0.89},
                "disruption_severity": {
                    "type": "score",
                    "score": 2.15,
                    "probabilities": {"0": 0.02, "1": 0.13, "2": 0.53, "3": 0.32},
                    "confidence": 0.86,
                },
                "recommended_supplier": {
                    "type": "choice",
                    "choice": "wrapnest",
                    "probabilities": {"wrapnest": 0.84, "polytrail": 0.16},
                    "confidence": 0.88,
                },
            }
        )

    with _live_client(tmp_path) as client:
        snap = client.post("/api/v1/runs", json={"preset": "film"}).json()

    http_client = httpx.Client(transport=httpx.MockTransport(handler))
    analyst = GeminiDecisionAnalyst(_mock_gemini_settings(), http_client=http_client)
    pipeline = DeterministicDecisionPipeline(analyst=analyst)
    trace = pipeline.evaluate_decision(snap, "film")

    assert len(captured_requests) == 1
    req = captured_requests[0]
    assert str(req.url) == "https://generativelanguage.googleapis.com/v1beta/decisions"
    assert req.headers.get("x-goog-api-key") == "test-key-never-logged"
    assert "test-key-never-logged" not in str(req.url)
    sent_body = json.loads(req.content.decode("utf-8"))
    assert sent_body["model"] == "gemini-decision-1"
    assert set(sent_body["questions"].keys()) == {
        "flag_human_review",
        "evidence_conflict",
        "disruption_severity",
        "recommended_supplier",
    }

    assert trace.advisory.mode == "gemini"
    assert trace.advisory.model_id == "gemini-decision-1"
    assert trace.recommended_supplier_id == "wrapnest"
    assert trace.advisory.token_usage["completionTokens"] == 0
    assert trace.advisory.token_usage["totalTokens"] == 184
    assert trace.advisory.confidence == pytest.approx(0.86)
    assert trace.advisory.candidate_probabilities["wrapnest"] == pytest.approx(0.84)
    assert trace.advisory.severity_score == pytest.approx(2.15)
    assert trace.outcome == "review"


def test_gemini_decisions_low_confidence_escalates_and_rejects_forged_choice(tmp_path: Path) -> None:
    with _live_client(tmp_path) as client:
        snap = client.post("/api/v1/runs", json={"preset": "film"}).json()

    # 1. Forged / ineligible choice ID rejected -> deterministic fallback + flag_review=True
    def forged_handler(_request: httpx.Request) -> httpx.Response:
        return _decisions_ok_response(
            {
                "flag_human_review": {"type": "noul", "noul": 0.05, "confidence": 0.95},
                "evidence_conflict": {"type": "noul", "noul": 0.05, "confidence": 0.95},
                "disruption_severity": {"type": "score", "score": 0.2, "confidence": 0.95},
                "recommended_supplier": {
                    "type": "choice",
                    "choice": "evil-unapproved-vendor",
                    "probabilities": {"evil-unapproved-vendor": 0.99},
                    "confidence": 0.99,
                },
            }
        )

    analyst_forged = GeminiDecisionAnalyst(
        _mock_gemini_settings(),
        http_client=httpx.Client(transport=httpx.MockTransport(forged_handler)),
    )
    trace_forged = DeterministicDecisionPipeline(analyst=analyst_forged).evaluate_decision(snap, "film")
    assert trace_forged.advisory.mode == "deterministic"
    assert trace_forged.advisory.fallback_reason == "forged_candidate_rejected:evil-unapproved-vendor"
    assert trace_forged.advisory.flag_review is True
    assert trace_forged.recommended_supplier_id in trace_forged.eligible_candidate_ids

    # 2. Low calibrated confidence (< 0.75 threshold) forces flag_review=True even if noul < 0.5
    def low_conf_handler(_request: httpx.Request) -> httpx.Response:
        return _decisions_ok_response(
            {
                "flag_human_review": {"type": "noul", "noul": 0.2, "confidence": 0.52},
                "evidence_conflict": {"type": "noul", "noul": 0.1, "confidence": 0.60},
                "disruption_severity": {"type": "score", "score": 0.4, "confidence": 0.58},
                "recommended_supplier": {
                    "type": "choice",
                    "choice": "wrapnest",
                    "probabilities": {"wrapnest": 0.55, "polytrail": 0.45},
                    "confidence": 0.55,
                },
            }
        )

    analyst_low = GeminiDecisionAnalyst(
        _mock_gemini_settings(confidence_threshold=0.75),
        http_client=httpx.Client(transport=httpx.MockTransport(low_conf_handler)),
    )
    trace_low = DeterministicDecisionPipeline(analyst=analyst_low).evaluate_decision(snap, "film")
    assert trace_low.advisory.mode == "gemini"
    assert trace_low.advisory.confidence == pytest.approx(0.52)
    assert trace_low.advisory.flag_review is True


def test_gemini_timeout_and_stop_during_model_execution(tmp_path: Path) -> None:
    with _live_client(tmp_path) as client:
        snap = client.post("/api/v1/runs", json={"preset": "film"}).json()

    # 1. Timeout fallback -> deterministic + flag_review=True
    def timeout_handler(_request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Simulated 12s Gemini Decisions timeout")

    analyst_timeout = GeminiDecisionAnalyst(
        _mock_gemini_settings(max_calls_per_decision=1),
        http_client=httpx.Client(transport=httpx.MockTransport(timeout_handler)),
    )
    trace_timeout = DeterministicDecisionPipeline(analyst=analyst_timeout).evaluate_decision(snap, "film")
    assert trace_timeout.advisory.mode == "deterministic"
    assert trace_timeout.advisory.fallback_reason == "gemini_decisions_timeout"
    assert trace_timeout.advisory.flag_review is True

    # 2. Stop during in-flight Decisions API call -> discarded and outcome="stopped"
    stop_epoch_state = {"epoch": int(snap["run"]["stopEpoch"])}

    def stop_mid_call_handler(_request: httpx.Request) -> httpx.Response:
        stop_epoch_state["epoch"] += 1
        return _decisions_ok_response(
            {
                "flag_human_review": {"type": "noul", "noul": 0.1, "confidence": 0.95},
                "evidence_conflict": {"type": "noul", "noul": 0.1, "confidence": 0.95},
                "disruption_severity": {"type": "score", "score": 0.5, "confidence": 0.95},
                "recommended_supplier": {
                    "type": "choice",
                    "choice": "wrapnest",
                    "probabilities": {"wrapnest": 0.9, "polytrail": 0.1},
                    "confidence": 0.9,
                },
            }
        )

    analyst_stop = GeminiDecisionAnalyst(
        _mock_gemini_settings(),
        http_client=httpx.Client(transport=httpx.MockTransport(stop_mid_call_handler)),
    )
    trace_stop = DeterministicDecisionPipeline(analyst=analyst_stop).evaluate_decision(
        snap,
        "film",
        stop_epoch_getter=lambda: stop_epoch_state["epoch"],
    )
    assert trace_stop.outcome == "stopped"
    assert trace_stop.recommended_supplier_id is None
    assert trace_stop.advisory.fallback_reason == "stopped_during_model_call"
