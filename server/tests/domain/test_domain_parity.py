"""Comprehensive domain parity and edge-case tests for forge_server.domain."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from forge_server.domain import (
    Action,
    ForecastBranch,
    Result,
    Snapshot,
    advance_clock,
    apply_action,
    compute_futures,
    get_coverage_metrics,
    get_shift_summary,
    initialize_run,
    load_seed,
)
from forge_server.domain.seed import day_end, format_time, js_round, money, resolve_seed_path
from forge_server.domain.types import MANAGED_MATERIALS

REPO_ROOT = Path(__file__).resolve().parents[3]
GOLDEN_PATH = REPO_ROOT / "contracts" / "golden.v1.json"
GOLDEN = json.loads(GOLDEN_PATH.read_text(encoding="utf-8"))
SEED_PATH = REPO_ROOT / "contracts" / "seed.v1.json"

ALL_PRESETS = ("film", "bearing", "steel", "gasket", "paint", "monsoon")


def _find_decision(snap: Snapshot, material: str) -> dict[str, Any]:
    return next(d for d in snap["decisions"] if d["id"] == material)


def _find_quote(decision: dict[str, Any], supplier_id: str) -> dict[str, Any]:
    return next(q for q in decision["quotes"] if q["supplierId"] == supplier_id)


def _approve_and_submit(
    snap: Snapshot,
    material: str,
    supplier_id: str,
    *,
    reason: str = "Approved in domain test",
) -> Result:
    decision = _find_decision(snap, material)
    quote = _find_quote(decision, supplier_id)
    approve_action: Action = {
        "type": "review",
        "decisionId": material,
        "revision": decision["revision"],
        "supplierId": supplier_id,
        "quoteHash": quote["hash"],
        "action": "approve",
        "reason": reason,
    }
    res_approve = apply_action(snap, approve_action)
    assert res_approve["ok"] is True, res_approve.get("message")
    submit_action: Action = {
        "type": "review",
        "decisionId": material,
        "revision": _find_decision(snap, material)["revision"],
        "supplierId": supplier_id,
        "quoteHash": quote["hash"],
        "action": "submit",
        "reason": reason,
    }
    return apply_action(snap, submit_action)


class TestBoundaryAndSeed:
    def test_seed_resolution_uses_canonical_contracts_fixture(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("FORGE_SEED_PATH", raising=False)
        assert resolve_seed_path() == SEED_PATH
        seed = load_seed()
        assert seed["days"] == 5
        assert seed["budget"] == 20000000

    def test_seed_resolution_supports_env_override(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv("FORGE_SEED_PATH", str(SEED_PATH))
        assert resolve_seed_path() == SEED_PATH

    def test_js_round_and_indian_money_formatting(self) -> None:
        assert js_round(2.5) == 3
        assert js_round(3.5) == 4
        assert js_round(2.49) == 2
        assert money(20000000) == "₹2,00,000"
        assert money(375000) == "₹3,750"
        assert money(315000) == "₹3,150"
        # Minute 0 is shift start (08:00), minute 5 is 08:05, minute 485 is 16:05.
        assert format_time(5) == "Day 1 · 08:05"
        assert format_time(485) == "Day 1 · 16:05"
        assert format_time(1440 + 5) == "Day 2 · 08:05"

    def test_all_six_presets_initialize_deterministically(self) -> None:
        for preset in ALL_PRESETS:
            s1 = initialize_run(preset, f"run-{preset}-a", 42, True)
            s2 = initialize_run(preset, f"run-{preset}-a", 42, True)
            assert s1 == s2
            assert s1["run"]["preset"] == preset
            assert s1["version"] == 1
            assert len(s1["decisions"]) == len(MANAGED_MATERIALS)
            assert s1["events"]
            seqs = [e["sequence"] for e in s1["events"]]
            assert seqs == sorted(seqs)
            assert len(seqs) == len(set(seqs))

    def test_opening_checkpoints_emit_in_order(self) -> None:
        captured: list[tuple[int, int, str, int]] = []

        def hook(snap: Snapshot, event: dict[str, Any]) -> None:
            captured.append(
                (event["sequence"], event["simMinute"], event["type"], snap["clock"]["minute"])
            )
            assert snap["events"][-1]["sequence"] == event["sequence"]

        final_snap = initialize_run("film", "run-checkpoints", 101, True, on_event=hook)
        assert captured
        emitted_seqs = [c[0] for c in captured]
        assert emitted_seqs == sorted(emitted_seqs)
        assert emitted_seqs[-1] == final_snap["events"][-1]["sequence"]
        assert all(final_ev["sequence"] in emitted_seqs for final_ev in final_snap["events"])

    def test_branch_action_rejected_at_domain_boundary(self) -> None:
        snap = initialize_run("film", "run-branch", 1, True)
        res = apply_action(snap, {"type": "branch", "sequence": 1})
        assert res["ok"] is False
        assert res["version"] == snap["version"]
        assert "branch" in res["message"].lower()


class TestGoldenParity:
    def test_golden_bearing_autonomous(self) -> None:
        snap = initialize_run("bearing", "run-bearing", 7, False)
        bearing_gold = GOLDEN["bearing"]
        assert len(snap["orders"]) == 1
        order = snap["orders"][0]
        assert order["supplierId"] == bearing_gold["winner"]
        assert order["packs"] == bearing_gold["packs"]
        assert order["total"] == bearing_gold["cost"]
        assert snap["run"]["budget"] - snap["spent"] == bearing_gold["available"]

        # Bearing decision is now ordered with remaining shortage covered.
        d = _find_decision(snap, "bearing")
        assert d["status"] == "ordered"

        # Advance to day 5 and verify single receipt.
        advance_clock(snap, day_end(5) - snap["clock"]["minute"])
        received = [o for o in snap["orders"] if o["id"] == order["id"]]
        assert len(received) == 1
        assert received[0]["status"] == "received"
        assert (
            sum(1 for sh in snap["shipments"] if sh["receivedAt"] is not None)
            >= bearing_gold["receipts"]
        )

    def test_golden_steel_shock_requires_review(self) -> None:
        snap = initialize_run("steel", "run-steel", 7, False)
        g = GOLDEN["steel"]
        d = _find_decision(snap, "steel")
        assert d["recommended"] == g["winner"]
        assert d["status"] == ("review" if g["requiresReview"] else "ready")
        # Autonomous ordering must NOT bypass the review hold on +22% shock.
        assert snap["orders"] == []

        win_q = _find_quote(d, g["winner"])
        assert win_q["packs"] == g["packs"]
        assert win_q["total"] == g["cost"]
        assert win_q["review"] is True

        pref_sup = next(s for s in snap["suppliers"] if s["material"] == "steel" and s["preferred"])
        pref_q = _find_quote(d, pref_sup["id"])
        assert pref_q["total"] == g["preferred"]
        assert pref_q["total"] - win_q["total"] == g["savings"]

        late_q = min(
            (q for q in d["quotes"] if not q["eligible"]),
            key=lambda q: q["total"],
        )
        assert late_q["total"] == g["late"]

    def test_golden_film_metrics_and_exact_60_100_80_forecasts(self) -> None:
        snap = initialize_run("film", "run-film-gold", 7, True)
        g = GOLDEN["film"]
        d = _find_decision(snap, "film")
        assert d["recommended"] == g["winner"]
        win_q = _find_quote(d, g["winner"])
        cheap_q = _find_quote(d, "polytrail")
        assert win_q["packs"] == g["packs"]
        assert win_q["total"] - cheap_q["total"] == g["premiumCheapest"]

        cov = get_coverage_metrics(snap, "film")
        assert cov["required"] == g["needed"]
        assert cov["shortage"] == g["short"]

        before = copy.deepcopy(snap)
        branches = compute_futures(snap, "film")
        assert snap == before
        assert len(branches) == 3

        by_id = {b["id"]: b for b in branches}
        for exp in g["branches"]:
            branch: ForecastBranch = by_id[exp["id"]]
            assert branch["supplierId"] == exp["supplierId"]
            assert branch["cost"] == exp["cost"]
            last = branch["frames"][-1]
            assert last["dailyShipped"] == exp["dailyShipped"]
            assert last["shipped"] == exp["shipped"]
            assert last["assembled"] - last["shipped"] == exp["wip"]
            assert sum(1 for d in last["dailyShipped"] if d == 0) == exp["lostShifts"]
            assert last["packingMisses"] == exp["lostShifts"] * 20
            assert branch["coincidesWith"] is None

        assert snap["spent"] == 0
        assert snap["run"]["budget"] == 20000000

    def test_golden_gasket_duplicate_coverage_avoided_spend(self) -> None:
        snap = initialize_run("gasket", "run-gasket", 7, False)
        g = GOLDEN["gasket"]
        new_orders = [o for o in snap["orders"] if o["source"] == "agent"]
        assert len(new_orders) == g["newOrders"]
        assert snap["avoided"] == g["avoided"]
        d = _find_decision(snap, "gasket")
        assert d["status"] == "monitor"
        assert d["shortage"] == 0

    def test_golden_paint_unit_ambiguity_litres_and_drums(self) -> None:
        snap_l = initialize_run("paint", "run-paint-l", 7, True)
        assert snap_l["inventory"]["paint"]["onHand"] is None
        assert _find_decision(snap_l, "paint")["status"] == "clarify"

        # Blank reason blocked.
        bad = apply_action(snap_l, {"type": "resolve", "unit": "L", "reason": "   "})
        assert bad["ok"] is False

        ok_l = apply_action(
            snap_l,
            {"type": "resolve", "unit": "L", "reason": "Count sheet shows litres"},
        )
        assert ok_l["ok"] is True
        assert snap_l["inventory"]["paint"]["unit"] == "mL"
        assert snap_l["inventory"]["paint"]["rawUnit"] == "units"
        assert snap_l["inventory"]["paint"]["onHand"] == 40000

        # Double resolve blocked.
        dup = apply_action(
            snap_l,
            {"type": "resolve", "unit": "drum", "reason": "Second try"},
        )
        assert dup["ok"] is False

        d_l = _find_decision(snap_l, "paint")
        win_q = _find_quote(d_l, d_l["recommended"])
        assert win_q["packs"] == GOLDEN["paint"]["litres"]["packs"]
        assert win_q["total"] == GOLDEN["paint"]["litres"]["cost"]

        snap_d = initialize_run("paint", "run-paint-d", 7, True)
        ok_d = apply_action(
            snap_d,
            {"type": "resolve", "unit": "drum", "reason": "Verified 40x20L drums"},
        )
        assert ok_d["ok"] is True
        assert snap_d["inventory"]["paint"]["onHand"] == GOLDEN["paint"]["drums"]["opening"]
        d_d = _find_decision(snap_d, "paint")
        assert d_d["shortage"] == 0
        assert d_d["status"] == "monitor"


class TestEngineSemantics:
    def test_late_supplier_requires_policy_allow_late_and_reason(self) -> None:
        snap = initialize_run("film", "run-late", 7, True)
        d = _find_decision(snap, "film")
        poly_q = _find_quote(d, "polytrail")
        assert poly_q["eligible"] is False

        # Policy allows late exceptions by default, but blank reason is rejected.
        r_blank = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "polytrail",
                "quoteHash": poly_q["hash"],
                "action": "approve",
                "reason": "   ",
            },
        )
        assert r_blank["ok"] is False

        # Disabling policy.allowLate blocks late supplier approval even with a reason.
        r_pol = apply_action(
            snap,
            {
                "type": "policy",
                "policy": {**snap["policy"], "allowLate": False},
                "budget": snap["run"]["budget"],
            },
        )
        assert r_pol["ok"] is True
        d = _find_decision(snap, "film")
        poly_q = _find_quote(d, "polytrail")
        r_blocked = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "polytrail",
                "quoteHash": poly_q["hash"],
                "action": "approve",
                "reason": "Trying while allowLate is disabled",
            },
        )
        assert r_blocked["ok"] is False

        # Re-enabling policy.allowLate + non-blank reason succeeds and tracks override.
        apply_action(
            snap,
            {
                "type": "policy",
                "policy": {**snap["policy"], "allowLate": True},
                "budget": snap["run"]["budget"],
            },
        )
        overrides_before = snap["overrides"]
        r_ok = _approve_and_submit(
            snap,
            "film",
            "polytrail",
            reason="Accepting 2-day packing delay to save budget",
        )
        assert r_ok["ok"] is True
        assert snap["overrides"] == overrides_before + 1
        assert any(o["supplierId"] == "polytrail" and o["total"] == 315000 for o in snap["orders"])

    def test_approval_expiry_after_30_minutes(self) -> None:
        snap = initialize_run("film", "run-expiry", 7, True)
        d = _find_decision(snap, "film")
        q = _find_quote(d, "wrapnest")
        r_app = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "approve",
                "reason": "Check expiry",
            },
        )
        assert r_app["ok"] is True
        assert snap["approvals"][0]["status"] == "approved"

        # Advance 31 minutes past expiry.
        advance_clock(snap, 31)
        r_sub = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": _find_decision(snap, "film")["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "submit",
                "reason": "Late submit",
            },
        )
        assert r_sub["ok"] is False
        assert snap["approvals"][0]["status"] == "stale"
        assert snap["orders"] == []

    def test_stop_disarms_approvals_blocks_submit_clock_stays_independent(self) -> None:
        snap = initialize_run("film", "run-stop-g", 7, True)
        d = _find_decision(snap, "film")
        q = _find_quote(d, "wrapnest")
        r_app = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "approve",
                "reason": "Pre-stop approval",
            },
        )
        assert r_app["ok"] is True
        epoch_before = snap["run"]["stopEpoch"]

        r_stop = apply_action(snap, {"type": "stop"})
        assert r_stop["ok"] is True
        assert snap["run"]["stopped"] is True
        assert snap["run"]["stopEpoch"] == epoch_before + 1
        assert snap["approvals"][0]["status"] == "stale"

        # Clock still advances independently while stopped.
        t0 = snap["clock"]["minute"]
        advance_clock(snap, 60)
        assert snap["clock"]["minute"] == t0 + 60

        # Submit blocked while stopped.
        r_sub_blocked = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": _find_decision(snap, "film")["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "submit",
                "reason": "Should fail while stopped",
            },
        )
        assert r_sub_blocked["ok"] is False

        # Resume does NOT resurrect approval from previous stopEpoch.
        r_res = apply_action(snap, {"type": "resume"})
        assert r_res["ok"] is True
        assert snap["run"]["stopped"] is False

        r_sub_disarmed = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": _find_decision(snap, "film")["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "submit",
                "reason": "Old approval cannot submit",
            },
        )
        assert r_sub_disarmed["ok"] is False
        assert snap["orders"] == []

    def test_stale_quote_hash_rejected_after_price_injection(self) -> None:
        snap = initialize_run("film", "run-stale-q", 7, True)
        d = _find_decision(snap, "film")
        old_q = _find_quote(d, "wrapnest")
        r_app = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "wrapnest",
                "quoteHash": old_q["hash"],
                "action": "approve",
                "reason": "Approve before price jump",
            },
        )
        assert r_app["ok"] is True

        r_inj = apply_action(
            snap,
            {
                "type": "inject",
                "event": {"kind": "quote", "supplierId": "wrapnest", "price": 150000},
            },
        )
        assert r_inj["ok"] is True
        assert snap["approvals"][0]["status"] == "stale"

        new_q = _find_quote(_find_decision(snap, "film"), "wrapnest")
        assert new_q["hash"] != old_q["hash"]

        r_sub = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": _find_decision(snap, "film")["revision"],
                "supplierId": "wrapnest",
                "quoteHash": old_q["hash"],
                "action": "submit",
                "reason": "Attempt stale submit",
            },
        )
        assert r_sub["ok"] is False

    def test_wait_schedules_reassess_timer_and_hold_clears_it(self) -> None:
        snap = initialize_run("film", "run-wait-hold", 7, True)
        d = _find_decision(snap, "film")
        q = _find_quote(d, "wrapnest")

        r_wait = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "wait",
                "reason": "Wait 24 hours",
            },
        )
        assert r_wait["ok"] is True
        assert _find_decision(snap, "film")["status"] == "waiting"
        assert any(p["type"] == "reassess" and p["entityId"] == "film" for p in snap["pending"])

        r_hold = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": _find_decision(snap, "film")["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "hold",
                "reason": "Manual hold",
            },
        )
        assert r_hold["ok"] is True
        assert _find_decision(snap, "film")["status"] == "held"
        assert not any(p["type"] == "reassess" and p["entityId"] == "film" for p in snap["pending"])

        r_wait2 = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": _find_decision(snap, "film")["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "wait",
                "reason": "Wait 24h again",
            },
        )
        assert r_wait2["ok"] is True
        assert _find_decision(snap, "film")["status"] == "waiting"
        advance_clock(snap, 1441)
        assert any(e["type"] == "reassess" and e["entityId"] == "film" for e in snap["events"])

    def test_manual_po_race_marks_open_approval_stale_and_blocks_duplicate(self) -> None:
        snap = initialize_run("film", "run-manual-race", 7, True)
        d = _find_decision(snap, "film")
        q = _find_quote(d, "wrapnest")
        r_app = apply_action(
            snap,
            {
                "type": "review",
                "decisionId": "film",
                "revision": d["revision"],
                "supplierId": "wrapnest",
                "quoteHash": q["hash"],
                "action": "approve",
                "reason": "Open approval",
            },
        )
        assert r_app["ok"] is True

        r_man = apply_action(
            snap,
            {
                "type": "manual",
                "supplierId": "wrapnest",
                "packs": 3,
                "reason": "Buyer called supplier directly",
            },
        )
        assert r_man["ok"] is True
        assert snap["approvals"][0]["status"] == "stale"
        assert snap["spent"] == 375000

        r_dup = apply_action(
            snap,
            {
                "type": "manual",
                "supplierId": "wrapnest",
                "packs": 1,
                "reason": "Accidental duplicate",
            },
        )
        assert r_dup["ok"] is False

    def test_partial_receipt_and_cancel_refund_reconciliation(self) -> None:
        snap = initialize_run("film", "run-partial-cancel", 7, True)
        res = _approve_and_submit(snap, "film", "wrapnest")
        assert res["ok"] is True
        order = snap["orders"][0]
        order_id = order["id"]
        full_qty = order["quantity"]
        spent_before = snap["spent"]

        partial_qty = 100000
        r_rec = apply_action(
            snap,
            {
                "type": "inject",
                "event": {"kind": "receipt", "orderId": order_id, "quantity": partial_qty},
            },
        )
        assert r_rec["ok"] is True
        assert order["received"] == partial_qty
        assert order["status"] == "partial"

        r_cancel = apply_action(
            snap,
            {"type": "cancel", "orderId": order_id, "reason": "Switching supplier"},
        )
        assert r_cancel["ok"] is True
        assert order["status"] == "cancelRequested"

        advance_clock(snap, 120)
        assert order["status"] == "cancelled"
        expected_refund = js_round(order["total"] * ((full_qty - partial_qty) / full_qty))
        assert snap["spent"] == spent_before - expected_refund

    def test_evidence_expiry_and_unconfirmed_evidence(self) -> None:
        snap = initialize_run("monsoon", "run-monsoon", 7, True)
        assert any(e["id"] == "flood" for e in snap["evidence"])
        advance_clock(snap, 1444 - snap["clock"]["minute"] + 1)
        assert any(e["type"] == "evidence-expire" and e["entityId"] == "flood" for e in snap["events"])

        r_ev = apply_action(
            snap,
            {
                "type": "inject",
                "event": {"kind": "evidence", "confirmed": False},
            },
        )
        assert r_ev["ok"] is True
        assert any(e["confirmed"] is False for e in snap["evidence"])

    def test_clock_transport_and_guided_checkpoint_pause(self) -> None:
        snap = initialize_run("film", "run-clock", 7, True)
        assert apply_action(snap, {"type": "speed", "speed": 20})["ok"] is True
        assert snap["clock"]["speed"] == 20
        assert apply_action(snap, {"type": "play"})["ok"] is True
        assert snap["clock"]["paused"] is False
        assert apply_action(snap, {"type": "pause"})["ok"] is True
        assert snap["clock"]["paused"] is True

        start_min = snap["clock"]["minute"]
        r_step = apply_action(snap, {"type": "step", "minutes": 60})
        assert r_step["ok"] is True
        assert snap["clock"]["minute"] == start_min + 60

        assert apply_action(snap, {"type": "guided", "enabled": False})["ok"] is True
        assert snap["run"]["guided"] is False

        paused = advance_clock(snap, 60, pause_on_guided_checkpoint=True)
        assert isinstance(paused, bool)

    def test_all_remaining_injections_and_policy_update(self) -> None:
        snap = initialize_run("film", "run-inj", 7, True)
        new_pol = {**snap["policy"], "riseLimitPct": 15, "allowLate": False}
        assert apply_action(
            snap,
            {"type": "policy", "policy": new_pol, "budget": 15000000},
        )["ok"] is True
        assert snap["policy"]["riseLimitPct"] == 15
        assert snap["run"]["budget"] == 15000000

        assert apply_action(
            snap,
            {"type": "inject", "event": {"kind": "demand", "target": 120}},
        )["ok"] is True
        assert snap["run"]["target"] == 120

        assert apply_action(
            snap,
            {"type": "inject", "event": {"kind": "stock", "material": "film", "quantity": 50000}},
        )["ok"] is True
        assert snap["inventory"]["film"]["onHand"] == 50000

        assert apply_action(
            snap,
            {"type": "inject", "event": {"kind": "weather", "flood": True}},
        )["ok"] is True

        assert apply_action(
            snap,
            {
                "type": "inject",
                "event": {
                    "kind": "supplier",
                    "supplierId": "wrapnest",
                    "capacity": 20,
                    "quality": 95,
                    "approved": True,
                    "specValid": True,
                },
            },
        )["ok"] is True

        r_man = apply_action(
            snap,
            {
                "type": "manual",
                "supplierId": "wrapnest",
                "packs": 1,
                "reason": "Seed order for delay injection",
            },
        )
        # With stock dropped to 50000 and allowLate=False, wrapnest is late; allow late to seed order.
        assert r_man["ok"] is False
        assert apply_action(
            snap,
            {
                "type": "policy",
                "policy": {**snap["policy"], "allowLate": True},
                "budget": snap["run"]["budget"],
            },
        )["ok"] is True
        r_man = apply_action(
            snap,
            {
                "type": "manual",
                "supplierId": "wrapnest",
                "packs": 1,
                "reason": "Seed order for delay injection",
            },
        )
        assert r_man["ok"] is True, r_man.get("message")
        order_id = snap["orders"][0]["id"]
        old_eta = snap["orders"][0]["eta"]
        assert apply_action(
            snap,
            {
                "type": "inject",
                "event": {"kind": "delay", "orderId": order_id, "minutes": 360},
            },
        )["ok"] is True
        assert snap["orders"][0]["eta"] == old_eta + 360

        summary = get_shift_summary(snap)
        assert "shipped" in summary
        assert "spent" in summary
        assert summary["spent"] == snap["spent"]


class TestFuturesEdgeCases:
    def test_invalid_comparisons_raise_value_error(self) -> None:
        paint_snap = initialize_run("paint", "run-fut-paint", 7, True)
        with pytest.raises(ValueError, match="unverified"):
            compute_futures(paint_snap, "paint")

        gasket_snap = initialize_run("gasket", "run-fut-gasket", 7, True)
        with pytest.raises(ValueError, match="already covered"):
            compute_futures(gasket_snap, "gasket")

        film_snap = initialize_run("film", "run-fut-motor", 7, True)
        with pytest.raises(ValueError, match="Unknown decision"):
            compute_futures(film_snap, "motor")

        for bad_target in (0, -10, True, 1.5):  # type: ignore[list-item]
            with pytest.raises(ValueError, match="Invalid targetOverride"):
                compute_futures(film_snap, "film", target_override=bad_target)

    def test_steel_branches_and_target_override(self) -> None:
        snap = initialize_run("steel", "run-fut-steel", 7, True)
        before = copy.deepcopy(snap)
        branches = compute_futures(snap, "steel")
        assert snap == before
        assert [b["id"] for b in branches] == ["A", "B", "C"]
        # Branch A is cheapest (ironvale, late); B is recommended (alloybridge).
        assert branches[0]["supplierId"] == "ironvale"
        assert branches[1]["supplierId"] == "alloybridge"
        assert branches[1]["coincidesWith"] is None

        higher = compute_futures(snap, "steel", target_override=150)
        assert higher[0]["cost"] >= branches[0]["cost"]
        assert snap["run"]["target"] == before["run"]["target"]

    def test_coincides_with_when_cheapest_equals_recommended(self) -> None:
        # Inject a lower price on wrapnest so the cheapest compatible offer is also recommended.
        snap = initialize_run("film", "run-fut-coincides", 7, True)
        res = apply_action(
            snap,
            {
                "type": "inject",
                "event": {"kind": "quote", "supplierId": "wrapnest", "price": 90000},
            },
        )
        assert res["ok"] is True
        branches = compute_futures(snap, "film")
        assert branches[0]["supplierId"] == "wrapnest"
        assert branches[1]["supplierId"] == "wrapnest"
        assert branches[1]["coincidesWith"] == "A"

    def test_no_compatible_offers_raises_value_error(self) -> None:
        snap = initialize_run("film", "run-fut-empty", 7, True)
        snap["spent"] = snap["run"]["budget"]
        with pytest.raises(ValueError, match="No compatible supplier offers"):
            compute_futures(snap, "film")
