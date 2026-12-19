"""Compare the authoritative engine with the accepted browser engine."""

import json
from pathlib import Path

import pytest

from forge_server.domain import apply_action, compute_futures, initialize_run


FIXTURE_PATH = (
    Path(__file__).resolve().parents[2] / "reports/backend/browser-parity.v1.json"
)
FIXTURES = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))


def project(snapshot: dict) -> dict:
    keys = (
        "version", "clock", "inventory", "production", "orders", "shipments",
        "approvals", "spent", "avoided",
    )
    projected = {key: snapshot[key] for key in keys}
    projected.update(
        {key: snapshot["run"][key] for key in ("stopped", "stopEpoch", "budget")}
    )
    decision_keys = ("material", "status", "revision", "recommended")
    quote_keys = ("supplierId", "packs", "total", "eta", "risk", "eligible", "hash")
    projected["decisions"] = [
        {
            **{key: decision[key] for key in decision_keys},
            "quotes": [
                {key: quote[key] for key in quote_keys} for quote in decision["quotes"]
            ],
        }
        for decision in snapshot["decisions"]
    ]
    event_keys = ("sequence", "simMinute", "type", "entityId")
    projected["events"] = [
        {key: event[key] for key in event_keys} for event in snapshot["events"]
    ]
    return projected


def initialize(fixture: dict) -> dict:
    return initialize_run(
        fixture["preset"], fixture["runId"], fixture["seed"], fixture["guided"]
    )


def assert_snapshot(snapshot: dict, expected: dict, stage: str) -> None:
    for key, value in project(snapshot).items():
        assert value == expected[key], f"{stage}: {key} differs"


@pytest.mark.parametrize("fixture", FIXTURES["runs"], ids=lambda fixture: fixture["name"])
def test_command_sequence_matches_browser(fixture: dict) -> None:
    snapshot = initialize(fixture)
    assert_snapshot(snapshot, fixture["opening"], "opening")
    for index, record in enumerate(fixture["actions"], start=1):
        action = record["action"]
        stage = f"step {index} ({action['type']})"
        result = apply_action(snapshot, action)
        assert {key: result[key] for key in ("ok", "version")} == record["result"], stage
        assert_snapshot(snapshot, record["expected"], stage)


def test_film_forecasts_match_and_keep_live_state() -> None:
    forecast = FIXTURES["forecasts"][0]
    fixture = next(run for run in FIXTURES["runs"] if run["name"] == forecast["run"])
    snapshot = initialize(fixture)
    assert compute_futures(snapshot, forecast["decisionId"]) == forecast["expected"]
    assert_snapshot(snapshot, fixture["opening"], "after forecast")
