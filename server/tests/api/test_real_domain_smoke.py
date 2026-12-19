from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from forge_server.api import ApiSettings, create_app


def test_production_domain_binding_film_smoke(tmp_path: Path) -> None:
    """Smoke-tests default ProductionDomainAdapter against real forge_server.domain on temp SQLite WAL."""
    db_file = tmp_path / "real-domain.db"
    cfg = ApiSettings(
        database_url=f"sqlite:///{db_file.as_posix()}",
        clock_enabled=False,
        auto_migrate=True,
    )
    app = create_app(settings=cfg)
    with TestClient(app) as client:
        res = client.post("/api/v1/runs", json={"preset": "film", "seed": 1005, "guided": True})
        assert res.status_code == 201
        snap = res.json()
        run_id = snap["run"]["id"]
        assert snap["run"]["preset"] == "film"
        assert snap["clock"]["minute"] == 5

        # Decision detail & real futures 60/100/80
        dec = client.get(f"/api/v1/runs/{run_id}/decisions/film")
        assert dec.status_code == 200
        assert dec.json()["decision"]["recommended"] == "wrapnest"

        fc = client.post(f"/api/v1/runs/{run_id}/forecasts", json={"decisionId": "film"})
        assert fc.status_code == 200
        branches = fc.json()
        shipped = [b["frames"][-1]["shipped"] for b in branches]
        assert shipped == [60, 100, 80]

        # Real step + stop + ordered WS stream catch-up
        step_res = client.post(
            f"/api/v1/runs/{run_id}/commands",
            json={"commandId": "real-step-1", "expectedVersion": snap["version"], "action": {"type": "step", "minutes": 30}},
        )
        assert step_res.status_code == 200

        stop_res = client.post(f"/api/v1/runs/{run_id}/agent/stop", json={"commandId": "real-stop-1"})
        assert stop_res.status_code == 200
        after_stop = client.get(f"/api/v1/runs/{run_id}/snapshot").json()
        assert after_stop["run"]["stopped"] is True
        assert after_stop["run"]["stopEpoch"] == 1
