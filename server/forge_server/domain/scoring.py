"""Deterministic supplier scoring, route/evidence resolution, and quote hashing.

Exact parity port of web/simulation/scoring.ts including 32-bit FNV-1a quote hashes.
"""

from __future__ import annotations

import math
from typing import Any

from .seed import get_bom, get_seed_ref, js_round, money, quantity, stock_metrics, format_time
from .types import (
    Decision,
    DecisionEvaluation,
    ManagedMaterial,
    Material,
    Policy,
    Quote,
    RiskEvidence,
    RiskLevel,
    Route,
    Snapshot,
    Supplier,
)


def _fnv1a(text: str) -> str:
    """Exact 32-bit FNV-1a matching JavaScript Math.imul semantics."""
    h = 0x811C9DC5
    for ch in text:
        h ^= ord(ch)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return f"{h:08x}"


def _active_evidence_for_route(
    route: Route | None,
    evidence: list[RiskEvidence],
    minute: int,
) -> list[RiskEvidence]:
    if not route or not route["evidenceIds"]:
        return []
    ids = set(route["evidenceIds"])
    return [e for e in evidence if e["id"] in ids and e["expiresAt"] > minute]


def resolve_supplier_route_state(
    supplier: Supplier,
    routes: list[Route],
    evidence: list[RiskEvidence],
    minute: int,
) -> dict[str, Any]:
    """Resolve effective lead time, block flag, risk, and uncertainty at `minute`."""
    route = next((r for r in routes if r["supplierId"] == supplier["id"]), None)
    active_evidence = _active_evidence_for_route(route, evidence, minute)
    closure_evidence = [e for e in active_evidence if e["id"] != "history"]
    history_evidence = [e for e in active_evidence if e["id"] == "history"]
    raw_blocked = route["blocked"] if route else False

    has_confirmed_closure = any(e["confirmed"] for e in closure_evidence)
    has_uncertain_evidence = any(not e["confirmed"] for e in active_evidence)

    effective_blocked = False
    lead_minutes = supplier["leadMinutes"]
    effective_risk: RiskLevel = supplier["risk"]

    if raw_blocked and has_confirmed_closure:
        effective_blocked = True
        lead_minutes = route["leadMinutes"] if route else supplier["leadMinutes"]
        effective_risk = "high"
    elif raw_blocked and any(not e["confirmed"] for e in closure_evidence):
        effective_blocked = False
        lead_minutes = route["leadMinutes"] if route else supplier["leadMinutes"]
        if effective_risk == "low":
            effective_risk = "medium"
    else:
        effective_blocked = False
        lead_minutes = supplier["leadMinutes"]
        if any(e["confirmed"] for e in history_evidence) and effective_risk == "low":
            effective_risk = "medium"

    return {
        "leadMinutes": lead_minutes,
        "blocked": effective_blocked,
        "effectiveRisk": effective_risk,
        "uncertainEvidence": has_uncertain_evidence,
        "activeEvidence": active_evidence,
    }


def _round_score(value: float) -> float:
    return max(0.0, min(100.0, js_round(value * 100.0) / 100.0))


def build_quote_hash(
    *,
    material: Material | str,
    supplier_id: str,
    packs: int,
    price: int,
    total: int,
    lead_minutes: int,
    risk: str,
    eligible: bool,
    quality: int,
    reliability: int,
    capacity: int,
    moq: int,
    approved: bool,
    spec_valid: bool,
    preferred: bool,
    route_blocked: bool,
    uncertain_evidence: bool,
    evidence_signature: str,
    policy_version: int,
    auto_limit: int,
    rise_limit_pct: int,
    urgent: bool,
    allow_late: bool,
    needed_by: int | None,
) -> str:
    payload = "|".join(
        str(part)
        for part in (
            material,
            supplier_id,
            packs,
            price,
            total,
            lead_minutes,
            risk,
            1 if eligible else 0,
            quality,
            reliability,
            capacity,
            moq,
            1 if approved else 0,
            1 if spec_valid else 0,
            1 if preferred else 0,
            1 if route_blocked else 0,
            1 if uncertain_evidence else 0,
            evidence_signature,
            policy_version,
            auto_limit,
            rise_limit_pct,
            1 if urgent else 0,
            1 if allow_late else 0,
            "none" if needed_by is None else needed_by,
        )
    )
    return "q-" + _fnv1a(payload)


def evaluate_material_decision(
    snapshot: Snapshot,
    material: ManagedMaterial,
    previous: Decision | None = None,
    *,
    force_trigger: bool = False,
) -> DecisionEvaluation:
    """Evaluate shortage, eligibility, weighted scores, policy holds, and quote hashes."""
    seed = get_seed_ref()
    line = get_bom()[material]
    policy: Policy = snapshot["policy"]
    minute = snapshot["clock"]["minute"]
    remaining_budget = max(0, snapshot["run"]["budget"] - snapshot["spent"])
    metrics = stock_metrics(snapshot, material)
    material_suppliers = [s for s in snapshot["suppliers"] if s["material"] == material]
    preferred_supplier = next((s for s in material_suppliers if s["preferred"]), None)
    preferred_rise_pct = (
        ((preferred_supplier["price"] - line["lastPrice"]) * 100.0) / line["lastPrice"]
        if preferred_supplier
        else 0.0
    )
    preferred_spike = (
        (preferred_supplier["price"] - line["lastPrice"]) * 100
        > policy["riseLimitPct"] * line["lastPrice"]
        if preferred_supplier
        else False
    )

    # Unverified quantity must never enter arithmetic.
    if metrics["available"] is None or metrics["shortage"] is None:
        lot = snapshot["inventory"][material]
        signature = f"clarify|{lot['rawValue']}|{lot['rawUnit']}"
        revision = (
            previous["revision"]
            if previous and previous["status"] == "clarify" and "Verify" in previous["reason"]
            else (previous["revision"] if previous else 0) + 1
        )
        return {
            "decision": {
                "id": material,
                "material": material,
                "shortage": None,
                "neededBy": None,
                "quotes": [],
                "recommended": None,
                "status": "clarify",
                "reason": (
                    f"Verify {line['name'].lower()} unit "
                    f"({lot['rawValue']} {lot['rawUnit']}; "
                    f"previous {seed['paintImport']['previousUnit']})"
                ),
                "revision": revision,
            },
            "signature": signature,
            "uncertainEvidence": False,
            "preferredRisePct": preferred_rise_pct,
            "winnerReview": True,
            "avoidedOrderValue": 0,
        }

    net_shortage = metrics["shortage"]
    timing_gap = metrics["gap"] or 0
    qty_to_cover = max(net_shortage, timing_gap)
    has_in_run_agent_order = any(
        o["material"] == material
        and o["source"] == "agent"
        and o["orderedAt"] >= 0
        and o["status"] not in ("cancelled", "cancelRequested")
        for o in snapshot["orders"]
    )

    # Fully covered: no shortage and no timing gap.
    if qty_to_cover == 0:
        uncovered_without_inbound = max(0, metrics["required"] - metrics["available"])
        avoided_order_value = (
            math.ceil(uncovered_without_inbound / line["packSize"]) * line["lastPrice"]
            if uncovered_without_inbound > 0
            and metrics["coverage"] is not None
            and metrics["coverage"] < 3
            and len(metrics["inbound"]) > 0
            else 0
        )
        status: Decision["status"] = (  # type: ignore[valid-type]
            "ordered"
            if has_in_run_agent_order and len(metrics["inbound"]) > 0
            else "monitor"
        )
        if uncovered_without_inbound == 0:
            reason = "Stock covers remaining demand"
        elif metrics["inbound"]:
            po = metrics["inbound"][0]
            reason = f"Covered by inbound order {po['id']} (arrives {format_time(po['eta'])})"
        else:
            reason = "Stock covers ≥ 3 shifts"

        inbound_sig = ",".join(
            f"{o['id']}:{o['eta']}:{o['quantity'] - o['received']}"
            for o in metrics["inbound"]
        )
        signature = (
            f"covered|{status}|{inbound_sig}|{metrics['required']}|"
            f"{1 if uncovered_without_inbound == 0 else 0}"
        )
        unchanged = (
            previous is not None
            and previous["status"] in ("monitor", "ordered")
            and previous["shortage"] == 0
            and len(previous["quotes"]) == 0
            and previous["reason"] == reason
        )
        return {
            "decision": {
                "id": material,
                "material": material,
                "shortage": 0,
                "neededBy": None,
                "quotes": [],
                "recommended": None,
                "status": status,  # type: ignore[typeddict-item]
                "reason": reason,
                "revision": (
                    previous["revision"]
                    if unchanged and previous is not None
                    else (previous["revision"] if previous else 0) + 1
                ),
            },
            "signature": signature,
            "uncertainEvidence": False,
            "preferredRisePct": preferred_rise_pct,
            "winnerReview": False,
            "avoidedOrderValue": avoided_order_value,
        }

    has_active_evidence = any(
        (
            st["blocked"]
            or st["uncertainEvidence"]
            or len(st["activeEvidence"]) > 0
        )
        for s in material_suppliers
        for st in (
            resolve_supplier_route_state(
                s, snapshot["routes"], snapshot["evidence"], minute
            ),
        )
    )
    already_triggered = previous is not None and previous["status"] != "monitor"
    under_three_shifts = metrics["coverage"] is not None and metrics["coverage"] < 3
    has_inbound_timing_gap = len(metrics["inbound"]) > 0 and (
        timing_gap > net_shortage
        or (
            metrics["neededBy"] is not None
            and any(o["eta"] > metrics["neededBy"] for o in metrics["inbound"])
        )
    )

    if (
        not force_trigger
        and not under_three_shifts
        and not already_triggered
        and len(metrics["inbound"]) == 0
        and not has_active_evidence
        and not has_inbound_timing_gap
    ):
        cov = metrics["coverage"] if metrics["coverage"] is not None else 0.0
        reason = f"Stock covers {cov:.1f} shifts (≥ 3 shifts)"
        unchanged = (
            previous is not None
            and previous["status"] == "monitor"
            and previous["shortage"] == qty_to_cover
            and len(previous["quotes"]) == 0
            and previous["reason"] == reason
        )
        return {
            "decision": {
                "id": material,
                "material": material,
                "shortage": qty_to_cover,
                "neededBy": metrics["neededBy"],
                "quotes": [],
                "recommended": None,
                "status": "monitor",
                "reason": reason,
                "revision": (
                    previous["revision"]
                    if unchanged and previous is not None
                    else (previous["revision"] if previous else 0) + 1
                ),
            },
            "signature": f"monitor-above-3|{qty_to_cover}|{'none' if metrics['neededBy'] is None else metrics['neededBy']}",
            "uncertainEvidence": False,
            "preferredRisePct": preferred_rise_pct,
            "winnerReview": False,
            "avoidedOrderValue": 0,
        }

    any_uncertain_evidence = False
    candidate_meta: list[dict[str, Any]] = []
    for supplier in material_suppliers:
        route_state = resolve_supplier_route_state(
            supplier, snapshot["routes"], snapshot["evidence"], minute
        )
        if route_state["uncertainEvidence"]:
            any_uncertain_evidence = True

        raw_packs = math.ceil(qty_to_cover / line["packSize"])
        packs = max(supplier["moq"], raw_packs)
        total = packs * supplier["price"]
        eta = minute + route_state["leadMinutes"]
        is_late = metrics["neededBy"] is not None and eta > metrics["neededBy"]
        over_capacity = packs > supplier["capacity"]
        over_budget = total > remaining_budget
        high_risk = route_state["effectiveRisk"] == "high"

        exclusions: list[str] = []
        if not supplier["specValid"]:
            exclusions.append("Invalid specification")
        if not supplier["approved"]:
            exclusions.append("Supplier not approved")
        if over_capacity:
            exclusions.append(
                f"Insufficient capacity ({supplier['capacity']} < {packs})"
            )
        if high_risk:
            exclusions.append("High risk: route blocked or elevated")
        if is_late:
            exclusions.append(
                f"Too late: arrives {format_time(eta)} after needed {format_time(metrics['neededBy'])}"  # type: ignore[arg-type]
            )
        if over_budget:
            exclusions.append(
                f"Exceeds remaining budget ({money(total)} > {money(remaining_budget)})"
            )

        eligible = len(exclusions) == 0
        evidence_signature = ",".join(
            sorted(
                f"{e['id']}:{1 if e['confirmed'] else 0}:{e['expiresAt']}"
                for e in route_state["activeEvidence"]
            )
        )
        q_hash = build_quote_hash(
            material=material,
            supplier_id=supplier["id"],
            packs=packs,
            price=supplier["price"],
            total=total,
            lead_minutes=route_state["leadMinutes"],
            risk=route_state["effectiveRisk"],
            eligible=eligible,
            quality=supplier["quality"],
            reliability=supplier["reliability"],
            capacity=supplier["capacity"],
            moq=supplier["moq"],
            approved=supplier["approved"],
            spec_valid=supplier["specValid"],
            preferred=supplier["preferred"],
            route_blocked=route_state["blocked"],
            uncertain_evidence=route_state["uncertainEvidence"],
            evidence_signature=evidence_signature,
            policy_version=policy["version"],
            auto_limit=policy["autoLimit"],
            rise_limit_pct=policy["riseLimitPct"],
            urgent=policy["urgent"],
            allow_late=policy["allowLate"],
            needed_by=metrics["neededBy"],
        )
        candidate_meta.append(
            {
                "supplier": supplier,
                "routeState": route_state,
                "packs": packs,
                "total": total,
                "eta": eta,
                "isLate": is_late,
                "exclusions": exclusions,
                "eligible": eligible,
                "hash": q_hash,
            }
        )

    feasible = [c for c in candidate_meta if c["eligible"]]
    lowest_total = min((c["total"] for c in feasible), default=1)
    fastest_lead = min((c["routeState"]["leadMinutes"] for c in feasible), default=1)

    prelim_scores: dict[str, float] = {}
    for c in feasible:
        s = c["supplier"]
        rs = c["routeState"]
        cost_score = 100.0 * (lowest_total / c["total"])
        delivery_score = (
            100.0 * (fastest_lead / rs["leadMinutes"]) if policy["urgent"] else 100.0
        )
        reliability_score = float(s["reliability"])
        risk_score = (
            100.0
            if rs["effectiveRisk"] == "low"
            else 50.0
            if rs["effectiveRisk"] == "medium"
            else 0.0
        )
        quality_score = float(s["quality"])
        capacity_score = 100.0 * min(1.0, s["capacity"] / c["packs"])
        if policy["urgent"]:
            raw = (
                0.15 * cost_score
                + 0.4 * delivery_score
                + 0.15 * reliability_score
                + 0.15 * risk_score
                + 0.1 * quality_score
                + 0.05 * capacity_score
            )
        else:
            raw = (
                0.3 * cost_score
                + 0.25 * delivery_score
                + 0.15 * reliability_score
                + 0.15 * risk_score
                + 0.1 * quality_score
                + 0.05 * capacity_score
            )
        prelim_scores[s["id"]] = _round_score(raw)

    sorted_meta = sorted(
        candidate_meta,
        key=lambda c: (
            0 if c["eligible"] else 1,
            -prelim_scores.get(c["supplier"]["id"], 0.0),
            c["eta"],
            c["supplier"]["id"],
        ),
    )

    winner_meta = sorted_meta[0] if feasible else None
    winner_score = (
        prelim_scores.get(winner_meta["supplier"]["id"], 0.0) if winner_meta else 0.0
    )

    committed_inbound = sum(o["quantity"] - o["received"] for o in metrics["inbound"])
    timing_gap_review = has_inbound_timing_gap
    winner_spike = (
        (winner_meta["supplier"]["price"] - line["lastPrice"]) * 100
        > policy["riseLimitPct"] * line["lastPrice"]
        if winner_meta
        else False
    )
    winner_needs_review = (
        winner_meta is None
        or preferred_spike
        or winner_spike
        or winner_meta["routeState"]["effectiveRisk"] == "medium"
        or winner_meta["total"] > policy["autoLimit"]
        or any_uncertain_evidence
        or timing_gap_review
    )

    prev_by_supplier = (
        {q["supplierId"]: q for q in previous["quotes"]} if previous else {}
    )
    can_preserve_revision = (
        previous is not None
        and previous["status"] not in ("monitor", "clarify")
        and previous["shortage"] == qty_to_cover
        and previous["neededBy"] == metrics["neededBy"]
        and len(previous["quotes"]) == len(candidate_meta)
        and all(
            (pq := prev_by_supplier.get(c["supplier"]["id"])) is not None
            and pq["hash"] == c["hash"]
            and pq["expiresAt"] > minute
            and pq["eligible"] == c["eligible"]
            for c in candidate_meta
        )
    )

    quotes: list[Quote] = []
    for c in sorted_meta:
        s = c["supplier"]
        rs = c["routeState"]
        score = prelim_scores.get(s["id"], 0.0)
        reasons: list[str] = []
        if not c["eligible"]:
            reasons.extend(c["exclusions"])
        elif winner_meta and s["id"] == winner_meta["supplier"]["id"]:
            buf = (
                metrics["neededBy"] - c["eta"]
                if metrics["neededBy"] is not None
                else None
            )
            buf_str = f", {buf} min buffer" if buf is not None else ""
            reasons.append(f"Recommended ({score:.1f}/100){buf_str}")
            if preferred_spike and not s["preferred"] and preferred_supplier:
                pref_total = c["packs"] * preferred_supplier["price"]
                if pref_total > c["total"]:
                    reasons.append(
                        f"Saves {money(pref_total - c['total'])} vs {preferred_supplier['name']}"
                    )
        elif winner_meta:
            if c["total"] > winner_meta["total"]:
                reasons.append(
                    f"Lost: {money(c['total'] - winner_meta['total'])} higher landed cost "
                    f"(score {score:.1f} vs {winner_score:.1f})"
                )
            elif policy["urgent"] and rs["leadMinutes"] > winner_meta["routeState"]["leadMinutes"]:
                reasons.append(
                    f"Lost: slower delivery in urgent mode (score {score:.1f} vs {winner_score:.1f})"
                )
            else:
                reasons.append(
                    f"Lost: lower weighted score ({score:.1f} vs {winner_score:.1f})"
                )

        if preferred_spike and s["preferred"]:
            reasons.append(
                f"Preferred price +{js_round(preferred_rise_pct)}% exceeds {policy['riseLimitPct']}% policy limit"
            )

        quote_price_spike = (
            (s["price"] - line["lastPrice"]) * 100
            > policy["riseLimitPct"] * line["lastPrice"]
        )
        quote_review = (
            winner_needs_review
            or c["total"] > policy["autoLimit"]
            or rs["effectiveRisk"] == "medium"
            or quote_price_spike
            if c["eligible"]
            else True
        )
        prev_quote = prev_by_supplier.get(s["id"]) if can_preserve_revision else None
        quotes.append(
            {
                "supplierId": s["id"],
                "price": s["price"],
                "packs": c["packs"],
                "total": c["total"],
                "eta": c["eta"],
                "risk": rs["effectiveRisk"],
                "expiresAt": prev_quote["expiresAt"] if prev_quote else minute + 1440,
                "score": score,
                "reasons": reasons,
                "eligible": c["eligible"],
                "review": quote_review,
                "hash": c["hash"],
            }
        )

    if winner_meta is None:
        has_late_alt = policy["allowLate"] and any(
            c["supplier"]["approved"]
            and c["supplier"]["specValid"]
            and c["packs"] <= c["supplier"]["capacity"]
            and c["routeState"]["effectiveRisk"] != "high"
            and c["total"] <= remaining_budget
            for c in candidate_meta
        )
        status = "review" if has_late_alt else "blocked"
        reason = (
            "No on-time feasible supplier; late exception review required"
            if has_late_alt
            else "No feasible supplier within budget, capacity, and risk policy"
        )
    elif winner_needs_review:
        status = "review"
        if preferred_spike and preferred_supplier:
            reason = (
                f"{preferred_supplier['name']} price +{js_round(preferred_rise_pct)}% exceeds "
                f"{policy['riseLimitPct']}% limit; review {winner_meta['supplier']['name']}"
            )
        elif timing_gap_review:
            inbound_id = metrics["inbound"][0]["id"] if metrics["inbound"] else "inbound PO"
            reason = (
                f"Delayed {inbound_id} commits {quantity(material, committed_inbound)}; "
                f"reconcile before buying {quantity(material, qty_to_cover)} replacement"
                if committed_inbound > 0
                else f"Inbound delay creates {quantity(material, timing_gap)} timing gap; review reconciliation"
            )
        elif any_uncertain_evidence:
            reason = f"Unconfirmed route evidence affects {line['name'].lower()} eligibility"
        elif winner_meta["total"] > policy["autoLimit"]:
            reason = f"{money(winner_meta['total'])} exceeds {money(policy['autoLimit'])} auto-approval limit"
        else:
            reason = f"Medium-risk supplier {winner_meta['supplier']['name']} requires review"
    else:
        status = "ready"
        plural = "s" if winner_meta["packs"] > 1 else ""
        reason = (
            f"{winner_meta['supplier']['name']} eligible for "
            f"{winner_meta['packs']} {line['packName']}{plural} ({money(winner_meta['total'])})"
        )

    signature = "|".join(
        [
            str(qty_to_cover),
            "none" if metrics["neededBy"] is None else str(metrics["neededBy"]),
            status,
            winner_meta["supplier"]["id"] if winner_meta else "none",
            ",".join(q["hash"] for q in quotes),
        ]
    )
    revision = (
        previous["revision"]
        if can_preserve_revision and previous is not None
        else (previous["revision"] if previous else 0) + 1
    )

    return {
        "decision": {
            "id": material,
            "material": material,
            "shortage": qty_to_cover,
            "neededBy": metrics["neededBy"],
            "quotes": quotes,
            "recommended": winner_meta["supplier"]["id"] if winner_meta else None,
            "status": status,
            "reason": reason,
            "revision": revision,
        },
        "signature": signature,
        "uncertainEvidence": any_uncertain_evidence,
        "preferredRisePct": preferred_rise_pct,
        "winnerReview": winner_needs_review,
        "avoidedOrderValue": 0,
    }
