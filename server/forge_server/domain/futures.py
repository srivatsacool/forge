"""Pure counterfactual forecast simulation (port of web/simulation/futures.ts)."""

from __future__ import annotations

from typing import Literal, TypedDict

from .engine import (
    advance_clock,
    clone_snapshot,
    evaluate_all_decisions,
    sort_pending_events,
    validate_decision_is_managed,
)
from .scoring import evaluate_material_decision, resolve_supplier_route_state
from .seed import day_end, get_bom, get_seed_ref, get_slots
from .types import (
    ForecastBranch,
    ForecastFrame,
    ManagedMaterial,
    PurchaseOrder,
    Snapshot,
)


class _BranchChoice(TypedDict):
    id: Literal["A", "B", "C"]
    supplierId: str
    delayMinutes: int
    packs: int
    cost: int
    leadMinutes: int
    coincidesWith: Literal["A", "B", "C"] | None


def _add_branch_order(
    snap: Snapshot,
    material: ManagedMaterial,
    supplier_id: str,
    packs: int,
    cost: int,
    lead_minutes: int,
) -> PurchaseOrder:
    bom = get_bom()
    order_id = f"forecast-{material}-{supplier_id}"
    qty = packs * bom[material]["packSize"]
    eta = snap["clock"]["minute"] + lead_minutes
    order: PurchaseOrder = {
        "id": order_id,
        "supplierId": supplier_id,
        "material": material,
        "packs": packs,
        "quantity": qty,
        "received": 0,
        "total": cost,
        "orderedAt": snap["clock"]["minute"],
        "eta": eta,
        "source": "agent",
        "status": "confirmed",
    }
    snap["orders"].append(order)
    shipment_id = f"shipment-{order_id}"
    snap["shipments"].append(
        {
            "id": shipment_id,
            "orderId": order_id,
            "eta": eta,
            "quantity": qty,
            "receivedAt": None,
        }
    )
    snap["spent"] += cost
    snap["pending"].append(
        {
            "runId": snap["run"]["id"],
            "sequence": len(snap["pending"]) + len(snap["events"]) + 1,
            "simMinute": eta,
            "type": "receipt",
            "entityId": shipment_id,
            "correlationId": "forecast",
            "payload": {
                "message": "Forecast receipt",
                "orderId": order_id,
                "shipmentId": shipment_id,
            },
        }
    )
    snap["pending"] = sort_pending_events(snap["pending"])
    return order


def _simulate_branch(
    base_snapshot: Snapshot,
    material: ManagedMaterial,
    choice: _BranchChoice,
) -> ForecastBranch:
    snap = clone_snapshot(base_snapshot)
    # Keep exogenous events identical without auto-issuing extra orders in the copy.
    snap["run"]["guided"] = True

    start_minute = snap["clock"]["minute"]
    order_minute = start_minute + choice["delayMinutes"]
    branch_order: PurchaseOrder | None = None

    if choice["delayMinutes"] == 0:
        branch_order = _add_branch_order(
            snap,
            material,
            choice["supplierId"],
            choice["packs"],
            choice["cost"],
            choice["leadMinutes"],
        )

    frames: list[ForecastFrame] = [
        {
            "minute": start_minute,
            "assembled": snap["production"]["assembled"],
            "shipped": snap["production"]["shipped"],
            "dailyShipped": list(snap["production"]["dailyShipped"]),
            "idleSlots": snap["production"]["idleSlots"],
            "packingMisses": snap["production"]["packingMisses"],
            "stock": snap["inventory"][material]["onHand"],
            "arrived": False,
            "spent": snap["spent"],
        }
    ]

    remaining_slots = [t for t in get_slots() if t > start_minute]
    for slot_minute in remaining_slots:
        if branch_order is None and order_minute <= slot_minute:
            to_order = order_minute - snap["clock"]["minute"]
            if to_order > 0:
                advance_clock(snap, to_order, pause_on_guided_checkpoint=False)
            branch_order = _add_branch_order(
                snap,
                material,
                choice["supplierId"],
                choice["packs"],
                choice["cost"],
                choice["leadMinutes"],
            )

        delta = slot_minute - snap["clock"]["minute"]
        if delta > 0:
            advance_clock(snap, delta, pause_on_guided_checkpoint=False)

        frames.append(
            {
                "minute": slot_minute,
                "assembled": snap["production"]["assembled"],
                "shipped": snap["production"]["shipped"],
                "dailyShipped": list(snap["production"]["dailyShipped"]),
                "idleSlots": snap["production"]["idleSlots"],
                "packingMisses": snap["production"]["packingMisses"],
                "stock": snap["inventory"][material]["onHand"],
                "arrived": (
                    branch_order is not None
                    and (
                        branch_order["status"] == "received"
                        or branch_order["received"] >= branch_order["quantity"]
                    )
                ),
                "spent": snap["spent"],
            }
        )

    if branch_order is None:
        seed = get_seed_ref()
        to_end = day_end(seed["days"]) - snap["clock"]["minute"]
        if to_end > 0:
            advance_clock(snap, to_end, pause_on_guided_checkpoint=False)
        branch_order = _add_branch_order(
            snap,
            material,
            choice["supplierId"],
            choice["packs"],
            choice["cost"],
            choice["leadMinutes"],
        )

    return {
        "id": choice["id"],
        "supplierId": choice["supplierId"],
        "delayMinutes": choice["delayMinutes"],
        "cost": choice["cost"],
        "eta": branch_order["eta"],
        "frames": frames,
        "coincidesWith": choice["coincidesWith"],
    }


def compute_futures(
    snapshot: Snapshot,
    decision_id: str,
    target_override: int | None = None,
) -> list[ForecastBranch]:
    """Pure counterfactual fork for branches A, B, and C without mutating snapshot.

    Raises ValueError with a descriptive reason for invalid comparisons.
    """
    if not validate_decision_is_managed(decision_id):
        raise ValueError(f"Unknown decision: {decision_id}")

    base_snap = clone_snapshot(snapshot)
    base_snap["run"]["guided"] = True

    if target_override is not None:
        if (
            isinstance(target_override, bool)
            or not isinstance(target_override, int)
            or target_override <= 0
        ):
            raise ValueError(f"Invalid targetOverride: {target_override}")
        base_snap["run"]["target"] = target_override
        evaluate_all_decisions(
            base_snap,
            log_changes=False,
            preserve_user_statuses=False,
        )
    else:
        evaluate_all_decisions(
            base_snap,
            log_changes=False,
            preserve_user_statuses=True,
        )

    material: ManagedMaterial = decision_id  # type: ignore[assignment]
    lot = base_snap["inventory"][material]
    if lot["onHand"] is None:
        raise ValueError(
            f"Cannot compare futures for {material} while units are unverified"
        )

    decision = next((d for d in base_snap["decisions"] if d["id"] == material), None)
    if decision is not None and len(decision["quotes"]) == 0 and (decision["shortage"] or 0) > 0:
        decision = evaluate_material_decision(
            base_snap,
            material,
            decision,
            force_trigger=True,
        )["decision"]

    if decision is None or decision["shortage"] is None or decision["shortage"] == 0:
        raise ValueError(
            f"Cannot compare futures for {material} when demand is already covered"
        )

    remaining_budget = max(0, base_snap["run"]["budget"] - base_snap["spent"])
    compatible: list[tuple[dict, dict, int]] = []
    for quote in decision["quotes"]:
        supplier = next(
            (s for s in base_snap["suppliers"] if s["id"] == quote["supplierId"]),
            None,
        )
        if supplier is None:
            continue
        route_state = resolve_supplier_route_state(
            supplier,
            base_snap["routes"],
            base_snap["evidence"],
            base_snap["clock"]["minute"],
        )
        if (
            not supplier["approved"]
            or not supplier["specValid"]
            or route_state["effectiveRisk"] == "high"
            or quote["packs"] > supplier["capacity"]
            or quote["total"] > remaining_budget
        ):
            continue
        compatible.append((quote, supplier, route_state["leadMinutes"]))

    if not compatible:
        raise ValueError(
            f"No compatible supplier offers available for {material} within budget and capacity"
        )

    # A: Cheapest compatible offer even if late.
    cheapest = sorted(
        compatible,
        key=lambda item: (item[0]["total"], item[0]["eta"], item[1]["id"]),
    )[0]

    # B: Recommended eligible offer, or fastest compatible fallback if all are late.
    recommended_id = decision["recommended"]
    recommended_item = (
        next((item for item in compatible if item[1]["id"] == recommended_id), None)
        if recommended_id
        else None
    )
    if recommended_item is None:
        recommended_item = sorted(
            compatible,
            key=lambda item: (item[2], item[0]["total"], item[1]["id"]),
        )[0]

    b_coincides_with_a = cheapest[1]["id"] == recommended_item[1]["id"]

    choices: list[_BranchChoice] = [
        {
            "id": "A",
            "supplierId": cheapest[1]["id"],
            "delayMinutes": 0,
            "packs": cheapest[0]["packs"],
            "cost": cheapest[0]["total"],
            "leadMinutes": cheapest[2],
            "coincidesWith": None,
        },
        {
            "id": "B",
            "supplierId": recommended_item[1]["id"],
            "delayMinutes": 0,
            "packs": recommended_item[0]["packs"],
            "cost": recommended_item[0]["total"],
            "leadMinutes": recommended_item[2],
            "coincidesWith": "A" if b_coincides_with_a else None,
        },
        {
            "id": "C",
            "supplierId": recommended_item[1]["id"],
            "delayMinutes": 1440,
            "packs": recommended_item[0]["packs"],
            "cost": recommended_item[0]["total"],
            "leadMinutes": recommended_item[2],
            "coincidesWith": None,
        },
    ]

    return [_simulate_branch(base_snap, material, choice) for choice in choices]
