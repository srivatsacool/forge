"""Authoritative deterministic simulation engine with heapq event ordering.

Pure Python parity port of web/simulation/engine.ts exposing:
- initialize_run(...) -> Snapshot
- apply_action(...) -> Result
- advance_clock(...) -> bool
"""

from __future__ import annotations

import copy
import heapq
from typing import Any

from .opening import build_opening
from .scoring import evaluate_material_decision, resolve_supplier_route_state
from .seed import day_end, format_time, get_bom, get_seed_ref, get_slots, money, quantity, stock_metrics
from .types import (
    Action,
    Approval,
    Decision,
    EventHook,
    MANAGED_MATERIALS,
    ManagedMaterial,
    Material,
    Preset,
    PurchaseOrder,
    Result,
    ScenarioEvent,
    ShiftSummary,
    Shipment,
    Snapshot,
)


def clone_snapshot(snapshot: Snapshot) -> Snapshot:
    return copy.deepcopy(snapshot)


def event_priority(event_type: str) -> int:
    if event_type in ("opening-event", "cancel-confirm", "evidence-expire", "reassess"):
        return 0
    if event_type == "receipt":
        return 1
    if event_type == "slot":
        return 2
    if event_type == "shift-end":
        return 3
    return 4


def _event_sort_key(event: ScenarioEvent) -> tuple[int, int, int, str]:
    return (
        event["simMinute"],
        event_priority(event["type"]),
        event["sequence"],
        event["entityId"],
    )


def sort_pending_events(pending: list[ScenarioEvent]) -> list[ScenarioEvent]:
    """Sort pending events canonically using heap ordering (simMinute, priority, sequence, entityId)."""
    heap = [(_event_sort_key(ev), idx, ev) for idx, ev in enumerate(pending)]
    heapq.heapify(heap)
    out: list[ScenarioEvent] = []
    while heap:
        _, _, ev = heapq.heappop(heap)
        out.append(ev)
    return out


def _next_sequence(snapshot: Snapshot) -> int:
    return max((e["sequence"] for e in snapshot["events"]), default=0) + 1


def _next_pending_sequence(snapshot: Snapshot) -> int:
    max_e = _next_sequence(snapshot)
    max_p = max((e["sequence"] for e in snapshot["pending"]), default=0)
    return max(max_e, max_p + 1)


def append_event(
    snapshot: Snapshot,
    sim_minute: int,
    event_type: str,
    entity_id: str,
    message: str,
    extra_payload: dict[str, Any] | None = None,
    correlation_id: str | None = None,
    on_event: EventHook | None = None,
) -> ScenarioEvent:
    payload: dict[str, Any] = {"message": message}
    if extra_payload:
        payload.update(extra_payload)
    event: ScenarioEvent = {
        "runId": snapshot["run"]["id"],
        "sequence": _next_sequence(snapshot),
        "simMinute": sim_minute,
        "type": event_type,
        "entityId": entity_id,
        "correlationId": correlation_id or f"{snapshot['run']['id']}-{sim_minute}",
        "payload": payload,
    }
    snapshot["events"].append(event)
    if on_event is not None:
        on_event(snapshot, event)
    return event


def schedule_pending(
    snapshot: Snapshot,
    sim_minute: int,
    event_type: str,
    entity_id: str,
    message: str,
    extra_payload: dict[str, Any] | None = None,
) -> None:
    payload: dict[str, Any] = {"message": message}
    if extra_payload:
        payload.update(extra_payload)
    snapshot["pending"].append(
        {
            "runId": snapshot["run"]["id"],
            "sequence": _next_pending_sequence(snapshot),
            "simMinute": sim_minute,
            "type": event_type,
            "entityId": entity_id,
            "correlationId": f"{snapshot['run']['id']}-sched-{sim_minute}",
            "payload": payload,
        }
    )
    snapshot["pending"] = sort_pending_events(snapshot["pending"])


def _mark_decision_approvals_stale(snapshot: Snapshot, decision_id: str) -> None:
    for apr in snapshot["approvals"]:
        if apr["decisionId"] == decision_id and apr["status"] in ("pending", "approved"):
            apr["status"] = "stale"


def _mark_all_open_approvals_stale(snapshot: Snapshot) -> None:
    for apr in snapshot["approvals"]:
        if apr["status"] in ("pending", "approved"):
            apr["status"] = "stale"


def _has_active_wait_timer(snapshot: Snapshot, decision_id: str) -> bool:
    now_min = snapshot["clock"]["minute"]
    return any(
        p["type"] == "reassess" and p["entityId"] == decision_id and p["simMinute"] > now_min
        for p in snapshot["pending"]
    )


def validate_decision_is_managed(decision_id: str) -> bool:
    return decision_id in MANAGED_MATERIALS


def evaluate_all_decisions(
    snapshot: Snapshot,
    *,
    log_changes: bool = True,
    preserve_user_statuses: bool = True,
    credit_startup_avoided: bool = False,
    force_materials: list[ManagedMaterial] | None = None,
    on_event: EventHook | None = None,
) -> bool:
    previous_map = {d["id"]: d for d in snapshot["decisions"]}
    forced_set = set(force_materials or ())
    newly_triggered_checkpoint = False

    if len(snapshot["decisions"]) != len(MANAGED_MATERIALS):
        snapshot["decisions"] = [
            previous_map.get(
                mat,
                {
                    "id": mat,
                    "material": mat,
                    "shortage": 0,
                    "neededBy": None,
                    "quotes": [],
                    "recommended": None,
                    "status": "monitor",
                    "reason": "Pending evaluation",
                    "revision": 0,
                },
            )
            for mat in MANAGED_MATERIALS
        ]

    for idx, material in enumerate(MANAGED_MATERIALS):
        prev = previous_map.get(material)
        evaluation = evaluate_material_decision(
            snapshot,
            material,
            prev,
            force_trigger=material in forced_set,
        )
        next_decision: Decision = evaluation["decision"]

        active_wait = (
            next_decision["shortage"] is not None
            and next_decision["shortage"] > 0
            and _has_active_wait_timer(snapshot, material)
        )
        if active_wait and prev is not None and prev["status"] == "waiting":
            next_decision = {**next_decision, "status": "waiting"}
        elif (
            preserve_user_statuses
            and prev is not None
            and next_decision["shortage"] is not None
            and next_decision["shortage"] > 0
            and prev["status"] in ("held", "rejected")
        ):
            next_decision = {**next_decision, "status": prev["status"]}
        elif (
            preserve_user_statuses
            and prev is not None
            and prev["revision"] == next_decision["revision"]
            and prev["status"] == "ordered"
        ):
            next_decision = {**next_decision, "status": prev["status"]}

        if next_decision["shortage"] == 0:
            snapshot["pending"] = [
                p
                for p in snapshot["pending"]
                if not (p["type"] == "reassess" and p["entityId"] == material)
            ]

        if prev is not None and prev["revision"] != next_decision["revision"]:
            _mark_decision_approvals_stale(snapshot, material)

        if credit_startup_avoided and evaluation["avoidedOrderValue"] > 0:
            snapshot["avoided"] += evaluation["avoidedOrderValue"]

        snapshot["decisions"][idx] = next_decision

        became_actionable = next_decision["status"] in ("ready", "review", "clarify", "blocked")
        if prev is not None and became_actionable and (
            prev["status"] == "monitor" or prev["revision"] != next_decision["revision"]
        ):
            newly_triggered_checkpoint = True

        if log_changes:
            changed = (
                prev is None
                or prev["revision"] != next_decision["revision"]
                or prev["status"] != next_decision["status"]
            )
            if changed and (prev is not None or next_decision["status"] != "monitor"):
                append_event(
                    snapshot,
                    snapshot["clock"]["minute"],
                    "decision",
                    material,
                    next_decision["reason"],
                    {
                        "status": next_decision["status"],
                        "revision": next_decision["revision"],
                        "recommended": next_decision["recommended"],
                    },
                    None,
                    on_event,
                )

    return newly_triggered_checkpoint


def _create_order_and_shipment(
    snapshot: Snapshot,
    *,
    supplier_id: str,
    material: Material,
    packs: int,
    total: int,
    eta: int,
    source: str,
) -> tuple[PurchaseOrder, Shipment]:
    line = get_bom()[material]
    order_num = len(snapshot["orders"]) + 1
    order_id = f"po-{snapshot['run']['id']}-{order_num}"
    qty_units = packs * line["packSize"]

    order: PurchaseOrder = {
        "id": order_id,
        "supplierId": supplier_id,
        "material": material,
        "packs": packs,
        "quantity": qty_units,
        "received": 0,
        "total": total,
        "orderedAt": snapshot["clock"]["minute"],
        "eta": eta,
        "source": source,  # type: ignore[typeddict-item]
        "status": "confirmed",
    }
    shipment: Shipment = {
        "id": f"shipment-{order_id}",
        "orderId": order_id,
        "eta": eta,
        "quantity": qty_units,
        "receivedAt": None,
    }
    snapshot["orders"].append(order)
    snapshot["shipments"].append(shipment)
    snapshot["spent"] += total

    schedule_pending(
        snapshot,
        eta,
        "receipt",
        shipment["id"],
        f"Inbound delivery {order_id} ({quantity(material, qty_units)}) scheduled",
        {"orderId": order_id, "shipmentId": shipment["id"]},
    )
    return order, shipment


def auto_submit_eligible_decisions(
    snapshot: Snapshot,
    on_event: EventHook | None = None,
) -> None:
    if snapshot["run"]["stopped"] or snapshot["run"]["guided"]:
        return

    bom = get_bom()
    for decision in snapshot["decisions"]:
        if decision["status"] != "ready" or not decision["recommended"]:
            continue
        if _has_active_wait_timer(snapshot, decision["id"]):
            continue

        quote = next(
            (q for q in decision["quotes"] if q["supplierId"] == decision["recommended"]),
            None,
        )
        if not quote or not quote["eligible"] or quote["review"]:
            continue
        supplier = next(
            (s for s in snapshot["suppliers"] if s["id"] == quote["supplierId"]),
            None,
        )
        if not supplier or not supplier["approved"] or not supplier["specValid"]:
            continue
        if quote["total"] > snapshot["run"]["budget"] - snapshot["spent"]:
            continue

        route_state = resolve_supplier_route_state(
            supplier,
            snapshot["routes"],
            snapshot["evidence"],
            snapshot["clock"]["minute"],
        )
        if route_state["effectiveRisk"] == "high":
            continue
        eta = snapshot["clock"]["minute"] + route_state["leadMinutes"]
        if decision["neededBy"] is not None and eta > decision["neededBy"]:
            continue

        approval: Approval = {
            "id": f"apr-{decision['id']}-{len(snapshot['approvals']) + 1}",
            "decisionId": decision["id"],
            "revision": decision["revision"],
            "quoteHash": quote["hash"],
            "supplierId": supplier["id"],
            "total": quote["total"],
            "packs": quote["packs"],
            "unit": bom[decision["material"]]["unit"],
            "actor": "agent",
            "reason": "Autonomous policy-compliant purchase",
            "expiresAt": snapshot["clock"]["minute"] + 30,
            "stopEpoch": snapshot["run"]["stopEpoch"],
            "status": "used",
        }
        snapshot["approvals"].append(approval)

        order, _ = _create_order_and_shipment(
            snapshot,
            supplier_id=supplier["id"],
            material=decision["material"],
            packs=quote["packs"],
            total=quote["total"],
            eta=eta,
            source="agent",
        )
        decision["status"] = "ordered"
        decision["shortage"] = 0
        decision["neededBy"] = None
        decision["quotes"] = []
        decision["recommended"] = None
        decision["reason"] = f"Covered by inbound order {order['id']} (arrives {format_time(order['eta'])})"
        decision["revision"] += 1
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "order",
            order["id"],
            f"Autonomous PO {order['id']} placed with {supplier['name']} for {quantity(decision['material'], order['quantity'])} ({money(order['total'])})",
            {"orderId": order["id"], "supplierId": supplier["id"], "total": order["total"]},
            None,
            on_event,
        )


def _schedule_base_factory_pending(snap: Snapshot) -> None:
    seed = get_seed_ref()
    for shipment in snap["shipments"]:
        order = next((o for o in snap["orders"] if o["id"] == shipment["orderId"]), None)
        if order and order["status"] not in ("cancelled", "received"):
            schedule_pending(
                snap,
                shipment["eta"],
                "receipt",
                shipment["id"],
                f"Inbound delivery {order['id']} scheduled",
                {"orderId": order["id"], "shipmentId": shipment["id"]},
            )

    for ev in snap["evidence"]:
        if ev["id"] != "history" and ev["expiresAt"] > snap["clock"]["minute"]:
            schedule_pending(
                snap,
                ev["expiresAt"],
                "evidence-expire",
                ev["id"],
                f"Route evidence {ev['id']} expired",
                {"evidenceId": ev["id"]},
            )

    slots = get_slots()
    per_shift = seed["slotsPerShift"]
    for i, minute in enumerate(slots):
        day = (i // per_shift) + 1
        slot_in_shift = (i % per_shift) + 1
        schedule_pending(
            snap,
            minute,
            "slot",
            f"slot-{i + 1}",
            f"Day {day} slot {slot_in_shift}",
            {"slotIndex": i, "day": day},
        )
        if slot_in_shift == per_shift:
            schedule_pending(
                snap,
                day_end(day),
                "shift-end",
                f"day-{day}",
                f"Day {day} shift completed",
                {"day": day},
            )


def initialize_run(
    preset: Preset | str,
    run_id: str,
    seed_number: int,
    guided: bool,
    *,
    on_event: EventHook | None = None,
) -> Snapshot:
    """Initialize full browser-equivalent opening snapshot and invoke on_event for every event.

    Opening events (sequences 1..N) fire with progressive checkpoint snapshots aligned to each
    event's sequence/simMinute, followed by initial decision evaluation and autonomous orders.
    """
    base = build_opening(preset, run_id, seed_number, guided)

    # Emit progressive opening checkpoints matching engine.ts initializeRun
    for i in range(1, len(base["events"]) + 1):
        partial = clone_snapshot(base)
        ev_sim_minute = base["events"][i - 1]["simMinute"]
        partial["events"] = copy.deepcopy(base["events"][:i])
        partial["clock"]["minute"] = max(0, ev_sim_minute)
        partial["evidence"] = [
            copy.deepcopy(e) for e in base["evidence"] if e["minute"] <= ev_sim_minute
        ]
        present_ids = {e["id"] for e in partial["evidence"]}
        new_routes = []
        for r in base["routes"]:
            active_ids = [eid for eid in r["evidenceIds"] if eid in present_ids]
            if r["supplierId"] == "flexora" and "flood" not in present_ids:
                flex = next((s for s in base["suppliers"] if s["id"] == "flexora"), None)
                new_routes.append(
                    {
                        "supplierId": r["supplierId"],
                        "leadMinutes": flex["leadMinutes"] if flex else 1440,
                        "blocked": False,
                        "evidenceIds": active_ids,
                    }
                )
            else:
                new_routes.append({**copy.deepcopy(r), "evidenceIds": active_ids})
        partial["routes"] = new_routes
        _schedule_base_factory_pending(partial)

        for future_ev in base["events"][i:]:
            if future_ev["simMinute"] > ev_sim_minute:
                schedule_pending(
                    partial,
                    future_ev["simMinute"],
                    "opening-event",
                    future_ev["entityId"],
                    str(future_ev["payload"].get("message", future_ev["type"])),
                    {
                        "originalType": future_ev["type"],
                        "originalEntityId": future_ev["entityId"],
                    },
                )

        evaluate_all_decisions(
            partial,
            log_changes=False,
            preserve_user_statuses=False,
            credit_startup_avoided=False,
        )
        partial["version"] = 1
        if on_event is not None:
            on_event(partial, partial["events"][-1])

    snap = clone_snapshot(base)
    snap["version"] = 1
    _schedule_base_factory_pending(snap)

    evaluate_all_decisions(
        snap,
        log_changes=True,
        preserve_user_statuses=False,
        credit_startup_avoided=True,
        on_event=on_event,
    )
    if not guided:
        auto_submit_eligible_decisions(snap, on_event)

    return snap


def _receive_order_quantity(
    snapshot: Snapshot,
    order: PurchaseOrder,
    qty_to_receive: int,
    minute: int,
    on_event: EventHook | None = None,
    injected: bool = False,
) -> int:
    remaining = max(0, order["quantity"] - order["received"])
    actual = min(remaining, max(0, qty_to_receive))
    if actual <= 0:
        return 0

    lot = snapshot["inventory"][order["material"]]
    if lot["onHand"] is not None:
        lot["onHand"] += actual
    order["received"] += actual
    order["status"] = "received" if order["received"] >= order["quantity"] else "partial"

    shipment = next((s for s in snapshot["shipments"] if s["orderId"] == order["id"]), None)
    if shipment and order["status"] == "received":
        shipment["receivedAt"] = minute

    if order["status"] == "received":
        snapshot["pending"] = [
            p
            for p in snapshot["pending"]
            if not (p["type"] == "receipt" and p["payload"].get("orderId") == order["id"])
        ]

    supplier_name = next(
        (s["name"] for s in snapshot["suppliers"] if s["id"] == order["supplierId"]),
        order["supplierId"],
    )
    append_event(
        snapshot,
        minute,
        "receipt",
        order["id"],
        f"Received {quantity(order['material'], actual)} from {supplier_name} ({order['id']})",
        {
            "orderId": order["id"],
            "material": order["material"],
            "quantity": actual,
            "status": order["status"],
            "injected": injected,
        },
        None,
        on_event,
    )
    return actual


def _process_slot(
    snapshot: Snapshot,
    slot_index: int,
    minute: int,
    on_event: EventHook | None = None,
) -> None:
    seed = get_seed_ref()
    bom = get_bom()
    day_index = slot_index // seed["slotsPerShift"]
    assembly_materials = [b["id"] for b in seed["bom"] if b["id"] != "film"]

    if snapshot["production"]["assembled"] < snapshot["run"]["target"]:
        missing: list[str] = []
        for mat in assembly_materials:
            lot = snapshot["inventory"][mat]
            avail = None if lot["onHand"] is None else max(0, lot["onHand"] - lot["reserved"])
            if avail is None or avail < bom[mat]["perPump"]:
                missing.append(mat)

        if not missing:
            for mat in assembly_materials:
                lot = snapshot["inventory"][mat]
                lot["onHand"] = lot["onHand"] - bom[mat]["perPump"]  # type: ignore[operator]
            snapshot["production"]["assembled"] += 1
        else:
            snapshot["production"]["idleSlots"] += 1
            missing_key = ",".join(missing)
            last_block = next(
                (e for e in reversed(snapshot["events"]) if e["type"] == "blocked"),
                None,
            )
            already_logged = (
                last_block is not None
                and last_block["payload"].get("assembledAtBlock")
                == snapshot["production"]["assembled"]
                and last_block["payload"].get("missingKey") == missing_key
            )
            if not already_logged:
                names = ", ".join(bom[m]["name"] for m in missing)
                append_event(
                    snapshot,
                    minute,
                    "blocked",
                    missing[0],
                    f"Assembly stalled: {names} unavailable",
                    {
                        "missing": missing,
                        "missingKey": missing_key,
                        "assembledAtBlock": snapshot["production"]["assembled"],
                    },
                    None,
                    on_event,
                )

    if snapshot["production"]["shipped"] < snapshot["production"]["assembled"]:
        film_lot = snapshot["inventory"]["film"]
        film_avail = (
            None
            if film_lot["onHand"] is None
            else max(0, film_lot["onHand"] - film_lot["reserved"])
        )
        if film_avail is not None and film_avail >= bom["film"]["perPump"]:
            film_lot["onHand"] = film_lot["onHand"] - bom["film"]["perPump"]  # type: ignore[operator]
            snapshot["production"]["shipped"] += 1
            snapshot["production"]["dailyShipped"][day_index] += 1
        else:
            snapshot["production"]["packingMisses"] += 1
            last_miss = next(
                (e for e in reversed(snapshot["events"]) if e["type"] == "packing-miss"),
                None,
            )
            already_logged = (
                last_miss is not None
                and last_miss["payload"].get("shippedAtMiss")
                == snapshot["production"]["shipped"]
                and last_miss["payload"].get("filmAtMiss") == film_lot["onHand"]
            )
            if not already_logged:
                append_event(
                    snapshot,
                    minute,
                    "packing-miss",
                    "film",
                    "Packing stalled: packaging film depleted; WIP queuing",
                    {
                        "wip": snapshot["production"]["assembled"]
                        - snapshot["production"]["shipped"],
                        "shippedAtMiss": snapshot["production"]["shipped"],
                        "filmAtMiss": film_lot["onHand"],
                    },
                    None,
                    on_event,
                )


def advance_clock(
    snapshot: Snapshot,
    delta_minutes: int,
    *,
    pause_on_guided_checkpoint: bool = False,
    on_event: EventHook | None = None,
) -> bool:
    """Advance simulation clock processing pending events via heapq order.

    Returns True if paused early for a guided inspection checkpoint.
    """
    seed = get_seed_ref()
    bom = get_bom()
    max_minute = day_end(seed["days"])
    target_minute = min(max_minute, snapshot["clock"]["minute"] + delta_minutes)

    if target_minute <= snapshot["clock"]["minute"]:
        return False

    paused_for_checkpoint = False
    while True:
        if not snapshot["pending"]:
            break
        # Maintain strict heap order across mutations inside callbacks
        snapshot["pending"] = sort_pending_events(snapshot["pending"])
        nxt = snapshot["pending"][0]
        if nxt["simMinute"] > target_minute:
            break

        snapshot["pending"].pop(0)
        snapshot["clock"]["minute"] = max(snapshot["clock"]["minute"], nxt["simMinute"])
        ev_type = nxt["type"]

        if ev_type == "opening-event":
            orig_type = str(nxt["payload"].get("originalType", "bulletin"))
            orig_entity = str(nxt["payload"].get("originalEntityId", nxt["entityId"]))
            if orig_type == "bulletin" and orig_entity == "flexora":
                route = next(
                    (r for r in snapshot["routes"] if r["supplierId"] == "flexora"),
                    None,
                )
                if route:
                    route["blocked"] = True
                    route["leadMinutes"] = seed["floodLeadMinutes"]
                    if "flood" not in route["evidenceIds"]:
                        route["evidenceIds"].append("flood")
                    if "history" not in route["evidenceIds"]:
                        route["evidenceIds"].append("history")
                if not any(e["id"] == "flood" for e in snapshot["evidence"]):
                    snapshot["evidence"].append(
                        {
                            "id": "flood",
                            "source": "Simulated bulletin",
                            "summary": "The east crossing is closed to freight.",
                            "minute": 4,
                            "expiresAt": 1444,
                            "mode": "scripted",
                            "observedAt": None,
                            "confirmed": True,
                        }
                    )
                    schedule_pending(
                        snapshot,
                        1444,
                        "evidence-expire",
                        "flood",
                        "Route evidence flood expired",
                        {"evidenceId": "flood"},
                    )
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                orig_type,
                orig_entity,
                str(nxt["payload"].get("message", orig_type)),
                {},
                None,
                on_event,
            )
            newly = evaluate_all_decisions(
                snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
            )
            auto_submit_eligible_decisions(snapshot, on_event)
            if pause_on_guided_checkpoint and snapshot["run"]["guided"] and newly:
                snapshot["clock"]["paused"] = True
                paused_for_checkpoint = True
                break

        elif ev_type == "evidence-expire":
            ev_id = str(nxt["payload"].get("evidenceId", nxt["entityId"]))
            snapshot["evidence"] = [e for e in snapshot["evidence"] if e["id"] != ev_id]
            for route in snapshot["routes"]:
                route["evidenceIds"] = [eid for eid in route["evidenceIds"] if eid != ev_id]
                supplier = next(
                    (s for s in snapshot["suppliers"] if s["id"] == route["supplierId"]),
                    None,
                )
                if supplier:
                    st = resolve_supplier_route_state(
                        supplier,
                        snapshot["routes"],
                        snapshot["evidence"],
                        snapshot["clock"]["minute"],
                    )
                    if not st["blocked"]:
                        route["blocked"] = False
                        route["leadMinutes"] = supplier["leadMinutes"]
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "evidence-expire",
                ev_id,
                f"Route evidence {ev_id} expired; routes refreshed",
                {"evidenceId": ev_id},
                None,
                on_event,
            )
            newly = evaluate_all_decisions(
                snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
            )
            auto_submit_eligible_decisions(snapshot, on_event)
            if pause_on_guided_checkpoint and snapshot["run"]["guided"] and newly:
                snapshot["clock"]["paused"] = True
                paused_for_checkpoint = True
                break

        elif ev_type == "cancel-confirm":
            order_id = str(nxt["payload"].get("orderId", nxt["entityId"]))
            order = next((o for o in snapshot["orders"] if o["id"] == order_id), None)
            if order and order["status"] == "cancelRequested":
                order["status"] = "cancelled"
                rem_qty = max(0, order["quantity"] - order["received"])
                refund = (
                    (order["total"] * rem_qty) // order["quantity"]
                    if order["orderedAt"] >= 0
                    else 0
                )
                snapshot["spent"] = max(0, snapshot["spent"] - refund)
                snapshot["pending"] = [
                    p
                    for p in snapshot["pending"]
                    if not (p["type"] == "receipt" and p["payload"].get("orderId") == order["id"])
                ]
                append_event(
                    snapshot,
                    snapshot["clock"]["minute"],
                    "cancelled",
                    order["id"],
                    f"Supplier confirmed cancellation of {order['id']}; released {money(refund)}",
                    {"orderId": order["id"], "refund": refund},
                    None,
                    on_event,
                )
                newly = evaluate_all_decisions(
                    snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
                )
                auto_submit_eligible_decisions(snapshot, on_event)
                if pause_on_guided_checkpoint and snapshot["run"]["guided"] and newly:
                    snapshot["clock"]["paused"] = True
                    paused_for_checkpoint = True
                    break

        elif ev_type == "reassess":
            decision_id = nxt["entityId"]
            decision = next((d for d in snapshot["decisions"] if d["id"] == decision_id), None)
            if decision and decision["status"] == "waiting":
                decision["status"] = "review"
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "reassess",
                decision_id,
                f"Scheduled reassessment triggered for {bom.get(decision_id, {}).get('name', decision_id)}",
                {"decisionId": decision_id},
                None,
                on_event,
            )
            evaluate_all_decisions(
                snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
            )
            if pause_on_guided_checkpoint and snapshot["run"]["guided"]:
                snapshot["clock"]["paused"] = True
                paused_for_checkpoint = True
                break
            auto_submit_eligible_decisions(snapshot, on_event)

        elif ev_type == "receipt":
            order_id = str(nxt["payload"].get("orderId", ""))
            order = next((o for o in snapshot["orders"] if o["id"] == order_id), None)
            if order and order["status"] not in ("cancelled", "cancelRequested", "received"):
                _receive_order_quantity(
                    snapshot,
                    order,
                    order["quantity"] - order["received"],
                    snapshot["clock"]["minute"],
                    on_event,
                )
                evaluate_all_decisions(
                    snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
                )
                auto_submit_eligible_decisions(snapshot, on_event)

        elif ev_type == "slot":
            slot_index = int(nxt["payload"]["slotIndex"])
            _process_slot(snapshot, slot_index, snapshot["clock"]["minute"], on_event)
            newly = evaluate_all_decisions(
                snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
            )
            auto_submit_eligible_decisions(snapshot, on_event)
            if pause_on_guided_checkpoint and snapshot["run"]["guided"] and newly:
                snapshot["clock"]["paused"] = True
                paused_for_checkpoint = True
                break

        elif ev_type == "shift-end":
            day = int(nxt["payload"].get("day", 1))
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "shift-end",
                f"day-{day}",
                f"Day {day} shift closed ({snapshot['production']['shipped']}/{snapshot['run']['target']} shipped)",
                {
                    "day": day,
                    "shipped": snapshot["production"]["shipped"],
                    "dailyShipped": snapshot["production"]["dailyShipped"][day - 1],
                },
                None,
                on_event,
            )

    if not paused_for_checkpoint:
        advanced_quietly = target_minute > snapshot["clock"]["minute"]
        snapshot["clock"]["minute"] = target_minute
        if snapshot["clock"]["minute"] >= max_minute:
            snapshot["clock"]["paused"] = True
        if advanced_quietly:
            evaluate_all_decisions(
                snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
            )
            auto_submit_eligible_decisions(snapshot, on_event)

    return paused_for_checkpoint


def _apply_injection(
    snapshot: Snapshot,
    injection: dict[str, Any],
    on_event: EventHook | None = None,
) -> tuple[bool, str]:
    seed = get_seed_ref()
    bom = get_bom()
    kind = injection.get("kind")

    if kind == "demand":
        target = int(injection["target"])
        snapshot["run"]["target"] = target
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "inject",
            "factory",
            f"Demand target updated to {target} pumps",
            {"kind": "demand", "target": target},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, f"Target updated to {target}"

    if kind == "weather":
        flood = bool(injection["flood"])
        flexora = next((s for s in snapshot["suppliers"] if s["id"] == "flexora"), None)
        route = next((r for r in snapshot["routes"] if r["supplierId"] == "flexora"), None)
        if route and flexora:
            route["blocked"] = flood
            route["leadMinutes"] = seed["floodLeadMinutes"] if flood else flexora["leadMinutes"]
            if flood:
                if "flood" not in route["evidenceIds"]:
                    route["evidenceIds"].append("flood")
                expires_at = snapshot["clock"]["minute"] + 1440
                existing = next((e for e in snapshot["evidence"] if e["id"] == "flood"), None)
                if existing:
                    existing["confirmed"] = True
                    existing["minute"] = snapshot["clock"]["minute"]
                    existing["expiresAt"] = expires_at
                else:
                    snapshot["evidence"].append(
                        {
                            "id": "flood",
                            "source": "Simulated bulletin",
                            "summary": "The east crossing is closed to freight.",
                            "minute": snapshot["clock"]["minute"],
                            "expiresAt": expires_at,
                            "mode": "scripted",
                            "observedAt": None,
                            "confirmed": True,
                        }
                    )
                snapshot["pending"] = [
                    p
                    for p in snapshot["pending"]
                    if not (p["type"] == "evidence-expire" and p["entityId"] == "flood")
                ]
                schedule_pending(
                    snapshot,
                    expires_at,
                    "evidence-expire",
                    "flood",
                    "Route evidence flood expired",
                    {"evidenceId": "flood"},
                )
            else:
                route["evidenceIds"] = [eid for eid in route["evidenceIds"] if eid != "flood"]
                snapshot["evidence"] = [e for e in snapshot["evidence"] if e["id"] != "flood"]
                snapshot["pending"] = [
                    p
                    for p in snapshot["pending"]
                    if not (p["type"] == "evidence-expire" and p["entityId"] == "flood")
                ]
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "inject",
            "flexora",
            "Weather update: east crossing flooded"
            if flood
            else "Weather cleared: east crossing reopened",
            {"kind": "weather", "flood": flood},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, "Flood applied" if flood else "Flood cleared"

    if kind == "quote":
        sup_id = str(injection["supplierId"])
        price = int(injection["price"])
        supplier = next((s for s in snapshot["suppliers"] if s["id"] == sup_id), None)
        if not supplier:
            return False, f"Unknown supplier: {sup_id}"
        supplier["price"] = price
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "inject",
            sup_id,
            f"{supplier['name']} quote updated to {money(price)}",
            {"kind": "quote", "supplierId": sup_id, "price": price},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, f"Quote updated for {supplier['name']}"

    if kind == "supplier":
        sup_id = str(injection["supplierId"])
        supplier = next((s for s in snapshot["suppliers"] if s["id"] == sup_id), None)
        if not supplier:
            return False, f"Unknown supplier: {sup_id}"
        supplier["capacity"] = int(injection["capacity"])
        supplier["quality"] = int(injection["quality"])
        supplier["approved"] = bool(injection["approved"])
        supplier["specValid"] = bool(injection["specValid"])
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "inject",
            sup_id,
            f"{supplier['name']} capability updated (cap {supplier['capacity']}, qual {supplier['quality']}%)",
            {
                "kind": "supplier",
                "supplierId": sup_id,
                "capacity": supplier["capacity"],
                "quality": supplier["quality"],
                "approved": supplier["approved"],
                "specValid": supplier["specValid"],
            },
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, f"Supplier {supplier['name']} updated"

    if kind == "delay":
        order_id = str(injection["orderId"])
        minutes = int(injection["minutes"])
        order = next((o for o in snapshot["orders"] if o["id"] == order_id), None)
        if not order:
            return False, f"Unknown order: {order_id}"
        if order["status"] in ("cancelled", "cancelRequested", "received"):
            return False, f"Cannot delay {order_id} in status {order['status']}"
        order["eta"] += minutes
        for sh in snapshot["shipments"]:
            if sh["orderId"] == order_id and sh["receivedAt"] is None:
                sh["eta"] = order["eta"]
        for pend in snapshot["pending"]:
            if pend["type"] == "receipt" and pend["payload"].get("orderId") == order_id:
                pend["simMinute"] = order["eta"]
        snapshot["pending"] = sort_pending_events(snapshot["pending"])
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "delay",
            order_id,
            f"Order {order_id} delayed by {minutes} min (new ETA {format_time(order['eta'])})",
            {"kind": "delay", "orderId": order_id, "minutes": minutes, "eta": order["eta"]},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, f"Order {order_id} delayed to {format_time(order['eta'])}"

    if kind == "receipt":
        order_id = str(injection["orderId"])
        qty = int(injection["quantity"])
        order = next((o for o in snapshot["orders"] if o["id"] == order_id), None)
        if not order:
            return False, f"Unknown order: {order_id}"
        if order["status"] in ("cancelled", "cancelRequested", "received"):
            return False, f"Cannot receive {order_id} in status {order['status']}"
        remaining = max(0, order["quantity"] - order["received"])
        if remaining == 0:
            return False, f"No remaining quantity on {order_id}"
        if qty > remaining:
            return (
                False,
                f"Receipt quantity ({quantity(order['material'], qty)}) exceeds remaining order quantity ({quantity(order['material'], remaining)})",
            )
        received = _receive_order_quantity(
            snapshot, order, qty, snapshot["clock"]["minute"], on_event, injected=True
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, f"Received {quantity(order['material'], received)} for {order_id}"

    if kind == "stock":
        mat = str(injection["material"])
        qty = int(injection["quantity"])
        lot = snapshot["inventory"][mat]
        if lot["onHand"] is None or lot["unit"] is None:
            return (
                False,
                f"Cannot inject stock for {bom[mat]['name']} while unit is unverified; resolve unit first",
            )
        lot["onHand"] = qty
        lot["unit"] = bom[mat]["unit"]
        lot["rawValue"] = qty
        lot["rawUnit"] = bom[mat]["unit"]
        stock_dec = next((d for d in snapshot["decisions"] if d["id"] == mat), None)
        if stock_dec and stock_dec["status"] not in ("held", "rejected", "waiting"):
            stock_dec["status"] = "monitor"
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "inject",
            mat,
            f"Stock count adjusted for {bom[mat]['name']}: {quantity(mat, qty)}",
            {"kind": "stock", "material": mat, "quantity": qty},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, f"{bom[mat]['name']} stock set to {quantity(mat, qty)}"

    if kind == "evidence":
        confirmed = bool(injection["confirmed"])
        updated = False
        for ev in snapshot["evidence"]:
            if ev["id"] == "flood":
                ev["confirmed"] = confirmed
                updated = True
        if not updated:
            expires_at = snapshot["clock"]["minute"] + 1440
            snapshot["evidence"].append(
                {
                    "id": "flood",
                    "source": "Simulated bulletin",
                    "summary": "The east crossing is closed to freight.",
                    "minute": snapshot["clock"]["minute"],
                    "expiresAt": expires_at,
                    "mode": "scripted",
                    "observedAt": None,
                    "confirmed": confirmed,
                }
            )
            route = next((r for r in snapshot["routes"] if r["supplierId"] == "flexora"), None)
            if route and "flood" not in route["evidenceIds"]:
                route["evidenceIds"].append("flood")
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "inject",
            "flood",
            "Route flood evidence confirmed"
            if confirmed
            else "Route flood evidence marked unconfirmed (uncertain)",
            {"kind": "evidence", "confirmed": confirmed},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        return True, "Evidence confirmed" if confirmed else "Evidence marked uncertain"

    return False, f"Unknown injection kind: {kind}"


def apply_action(
    snapshot: Snapshot,
    action: Action,
    *,
    on_event: EventHook | None = None,
) -> Result:
    """Mutate caller-owned snapshot according to exact TS engine action/version semantics."""
    bom = get_bom()
    seed = get_seed_ref()
    atype = action.get("type")

    if atype == "play":
        snapshot["clock"]["paused"] = False
        snapshot["version"] += 1
        return {"ok": True, "version": snapshot["version"], "message": "Simulation running"}

    if atype == "pause":
        snapshot["clock"]["paused"] = True
        snapshot["version"] += 1
        return {"ok": True, "version": snapshot["version"], "message": "Simulation paused"}

    if atype == "speed":
        snapshot["clock"]["speed"] = action["speed"]
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": f"Speed set to {action['speed']}×",
        }

    if atype == "step":
        advance_clock(
            snapshot,
            int(action["minutes"]),
            pause_on_guided_checkpoint=False,
            on_event=on_event,
        )
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": f"Advanced to {format_time(snapshot['clock']['minute'])}",
        }

    if atype == "stop":
        snapshot["run"]["stopped"] = True
        snapshot["run"]["stopEpoch"] += 1
        _mark_all_open_approvals_stale(snapshot)
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "stop",
            "agent",
            f"Purchasing agent stopped (epoch {snapshot['run']['stopEpoch']}); open approvals disarmed",
            {"stopEpoch": snapshot["run"]["stopEpoch"]},
            None,
            on_event,
        )
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": f"Agent stopped at epoch {snapshot['run']['stopEpoch']}",
        }

    if atype == "resume":
        snapshot["run"]["stopped"] = False
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "resume",
            "agent",
            "Purchasing agent resumed; re-evaluating open decisions",
            {"stopEpoch": snapshot["run"]["stopEpoch"]},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": "Purchasing agent resumed",
        }

    if atype == "guided":
        enabled = bool(action["enabled"])
        snapshot["run"]["guided"] = enabled
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "mode",
            "agent",
            "Switched to guided inspection mode"
            if enabled
            else "Switched to autonomous simulation mode",
            {"guided": enabled},
            None,
            on_event,
        )
        if not enabled:
            auto_submit_eligible_decisions(snapshot, on_event)
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": "Guided mode enabled" if enabled else "Autonomous mode enabled",
        }

    if atype == "resolve":
        lot = snapshot["inventory"]["paint"]
        if lot["onHand"] is not None or lot["unit"] is not None:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": "Paint unit is already verified; repeat resolution blocked",
            }
        clean_reason = str(action["reason"]).strip()
        if not clean_reason:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": "Verification reason is required",
            }
        unit = str(action["unit"])
        if unit not in ("L", "drum"):
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Invalid paint unit: {unit}",
            }
        converted = (
            lot["rawValue"] * 1000
            if unit == "L"
            else lot["rawValue"] * bom["paint"]["packSize"]
        )
        lot["onHand"] = converted
        lot["unit"] = "mL"
        snapshot["evidence"] = [e for e in snapshot["evidence"] if e["id"] != "paint-resolve"]
        snapshot["evidence"].append(
            {
                "id": "paint-resolve",
                "source": "Buyer verification",
                "summary": f"Resolved {lot['rawValue']} {lot['rawUnit']} as {unit}: {clean_reason}",
                "minute": snapshot["clock"]["minute"],
                "expiresAt": day_end(seed["days"]),
                "mode": "scripted",
                "observedAt": None,
                "confirmed": True,
            }
        )
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "resolve",
            "paint",
            f"Paint verified as {lot['rawValue']} {unit} ({quantity('paint', converted)}): {clean_reason}",
            {
                "unit": unit,
                "rawUnit": lot["rawUnit"],
                "onHand": converted,
                "reason": clean_reason,
                "evidenceId": "paint-resolve",
            },
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot,
            log_changes=True,
            preserve_user_statuses=False,
            force_materials=["paint"],
            on_event=on_event,
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": f"Paint resolved to {quantity('paint', converted)}",
        }

    if atype == "policy":
        budget = int(action["budget"])
        if budget < snapshot["spent"]:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Policy budget ({money(budget)}) cannot be below already committed spend ({money(snapshot['spent'])})",
            }
        pol_in = copy.deepcopy(action["policy"])
        pol_in["version"] = max(int(pol_in["version"]), snapshot["policy"]["version"] + 1)
        snapshot["policy"] = pol_in
        snapshot["run"]["budget"] = budget
        _mark_all_open_approvals_stale(snapshot)
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "policy",
            "policy",
            f"Policy v{pol_in['version']} updated (auto limit {money(pol_in['autoLimit'])}, budget {money(budget)})",
            {"policy": pol_in, "budget": budget},
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=True, on_event=on_event
        )
        auto_submit_eligible_decisions(snapshot, on_event)
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": "Policy and budget updated",
        }

    if atype == "inject":
        ok, msg = _apply_injection(snapshot, action["event"], on_event)
        if not ok:
            return {"ok": False, "version": snapshot["version"], "message": msg}
        snapshot["version"] += 1
        return {"ok": True, "version": snapshot["version"], "message": msg}

    if atype == "manual":
        if snapshot["run"]["stopped"]:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": "Purchasing agent is stopped; resume before placing orders",
            }
        reason = str(action["reason"])
        if not reason.strip():
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": "Manual order reason is required",
            }
        sup_id = str(action["supplierId"])
        packs = int(action["packs"])
        supplier = next((s for s in snapshot["suppliers"] if s["id"] == sup_id), None)
        if not supplier:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Unknown supplier: {sup_id}",
            }
        if not supplier["approved"] or not supplier["specValid"]:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"{supplier['name']} is not eligible for purchase",
            }
        mat = supplier["material"]
        lot = snapshot["inventory"][mat]
        if lot["onHand"] is None or lot["unit"] is None:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"{bom[mat]['name']} unit is unverified; verify before ordering",
            }
        if packs < supplier["moq"] or packs > supplier["capacity"]:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Packs {packs} outside MOQ ({supplier['moq']}) / capacity ({supplier['capacity']})",
            }
        route_state = resolve_supplier_route_state(
            supplier, snapshot["routes"], snapshot["evidence"], snapshot["clock"]["minute"]
        )
        if route_state["effectiveRisk"] == "high":
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"{supplier['name']} has confirmed high-risk route; order blocked",
            }
        metrics = stock_metrics(snapshot, mat)
        qty_needed = max(metrics["shortage"] or 0, metrics["gap"] or 0)
        if qty_needed == 0:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"{bom[mat]['name']} demand is already covered; duplicate manual order blocked",
            }
        import math

        needed_packs = max(supplier["moq"], math.ceil(qty_needed / bom[mat]["packSize"]))
        if packs > needed_packs:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Manual order ({packs} packs) exceeds remaining net demand ({needed_packs} packs)",
            }
        eta = snapshot["clock"]["minute"] + route_state["leadMinutes"]
        is_late = metrics["neededBy"] is not None and eta > metrics["neededBy"]
        if is_late and not snapshot["policy"]["allowLate"]:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"{supplier['name']} arrives after needed time and late exceptions are disabled",
            }
        total = packs * supplier["price"]
        available_budget = snapshot["run"]["budget"] - snapshot["spent"]
        if total > available_budget:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Manual order {money(total)} exceeds available budget {money(available_budget)}",
            }

        prev_decision = next((d for d in snapshot["decisions"] if d["id"] == mat), None)
        open_approval = next(
            (
                a
                for a in snapshot["approvals"]
                if a["decisionId"] == mat and a["status"] in ("pending", "approved")
            ),
            None,
        )
        prev_rec_quote = (
            next(
                (q for q in prev_decision["quotes"] if q["supplierId"] == prev_decision["recommended"]),
                None,
            )
            if prev_decision
            else None
        )

        order, _ = _create_order_and_shipment(
            snapshot,
            supplier_id=supplier["id"],
            material=mat,
            packs=packs,
            total=total,
            eta=eta,
            source="manual",
        )
        if is_late or (
            prev_decision
            and prev_decision["recommended"]
            and prev_decision["recommended"] != supplier["id"]
        ):
            snapshot["overrides"] += 1

        snapshot["pending"] = [
            p for p in snapshot["pending"] if not (p["type"] == "reassess" and p["entityId"] == mat)
        ]
        append_event(
            snapshot,
            snapshot["clock"]["minute"],
            "manual",
            order["id"],
            f"Manual PO {order['id']} placed with {supplier['name']} for {quantity(mat, order['quantity'])} ({money(total)}): {reason}",
            {
                "orderId": order["id"],
                "supplierId": supplier["id"],
                "material": mat,
                "packs": order["packs"],
                "total": total,
                "reason": reason,
                "lateException": is_late,
            },
            None,
            on_event,
        )
        evaluate_all_decisions(
            snapshot, log_changes=True, preserve_user_statuses=False, on_event=on_event
        )
        after_decision = next((d for d in snapshot["decisions"] if d["id"] == mat), None)
        if (
            after_decision
            and (after_decision["shortage"] == 0 or open_approval)
            and prev_rec_quote
        ):
            _mark_decision_approvals_stale(snapshot, mat)
            if after_decision["shortage"] == 0:
                snapshot["avoided"] += prev_rec_quote["total"]
                append_event(
                    snapshot,
                    snapshot["clock"]["minute"],
                    "duplicate-suppressed",
                    mat,
                    f"Manual order {order['id']} covered {bom[mat]['name']}; suppressed duplicate automated proposal ({money(prev_rec_quote['total'])})",
                    {"orderId": order["id"], "avoided": prev_rec_quote["total"]},
                    None,
                    on_event,
                )
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": f"Manual order {order['id']} confirmed",
        }

    if atype == "cancel":
        order_id = str(action["orderId"])
        order = next((o for o in snapshot["orders"] if o["id"] == order_id), None)
        if not order:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Order {order_id} not found",
            }
        if order["status"] in ("cancelled", "cancelRequested"):
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Order {order_id} already {order['status']}",
            }
        if order["status"] in ("received", "shipped"):
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Order {order_id} is {order['status']} and requires return handling",
            }
        order["status"] = "cancelRequested"
        now_min = snapshot["clock"]["minute"]
        confirm_at = min(now_min + 15, max(now_min + 1, order["eta"] - 1))
        schedule_pending(
            snapshot,
            confirm_at,
            "cancel-confirm",
            order_id,
            f"Supplier cancellation confirmation for {order_id}",
            {"orderId": order_id},
        )
        append_event(
            snapshot,
            now_min,
            "cancelRequested",
            order_id,
            f"Cancellation requested for {order_id}: {action['reason']}",
            {"orderId": order_id, "reason": action["reason"], "confirmAt": confirm_at},
            None,
            on_event,
        )
        snapshot["version"] += 1
        return {
            "ok": True,
            "version": snapshot["version"],
            "message": f"Cancellation requested for {order_id}",
        }

    if atype == "review":
        decision_id = str(action["decisionId"])
        decision = next((d for d in snapshot["decisions"] if d["id"] == decision_id), None)
        if not decision:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Decision {decision_id} not found",
            }
        revision = int(action["revision"])
        if decision["revision"] != revision:
            return {
                "ok": False,
                "version": snapshot["version"],
                "message": f"Stale decision revision {revision} (current {decision['revision']})",
            }
        sub = str(action["action"])
        mat = decision["material"]
        sup_id = str(action["supplierId"])
        quote_hash = str(action["quoteHash"])
        reason = str(action.get("reason", ""))

        if sub == "hold":
            if decision["status"] == "ordered":
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Cannot hold an already ordered decision",
                }
            _mark_decision_approvals_stale(snapshot, decision["id"])
            snapshot["pending"] = [
                p
                for p in snapshot["pending"]
                if not (p["type"] == "reassess" and p["entityId"] == decision["id"])
            ]
            decision["status"] = "held"
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "hold",
                decision["id"],
                f"Order held for {bom[mat]['name']}: {reason or 'Buyer hold'}",
                {"decisionId": decision["id"], "reason": reason},
                None,
                on_event,
            )
            snapshot["version"] += 1
            return {
                "ok": True,
                "version": snapshot["version"],
                "message": f"{bom[mat]['name']} held",
            }

        if sub == "clarify":
            _mark_decision_approvals_stale(snapshot, decision["id"])
            snapshot["pending"] = [
                p
                for p in snapshot["pending"]
                if not (p["type"] == "reassess" and p["entityId"] == decision["id"])
            ]
            decision["status"] = "clarify"
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "clarify",
                decision["id"],
                f"Clarification requested for {bom[mat]['name']}: {reason or 'Verification requested'}",
                {"decisionId": decision["id"], "reason": reason},
                None,
                on_event,
            )
            snapshot["version"] += 1
            return {
                "ok": True,
                "version": snapshot["version"],
                "message": f"Clarification requested for {decision['id']}",
            }

        if sub == "wait":
            _mark_decision_approvals_stale(snapshot, decision["id"])
            decision["status"] = "waiting"
            reassess_at = min(day_end(seed["days"]), snapshot["clock"]["minute"] + 1440)
            snapshot["pending"] = [
                p
                for p in snapshot["pending"]
                if not (p["type"] == "reassess" and p["entityId"] == decision["id"])
            ]
            schedule_pending(
                snapshot,
                reassess_at,
                "reassess",
                decision["id"],
                f"Reassess {bom[mat]['name']} after 24h wait",
                {"decisionId": decision["id"]},
            )
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "wait",
                decision["id"],
                f"Waiting 24h before reordering {bom[mat]['name']} (reassess {format_time(reassess_at)})",
                {"decisionId": decision["id"], "reassessAt": reassess_at, "reason": reason},
                None,
                on_event,
            )
            snapshot["version"] += 1
            return {
                "ok": True,
                "version": snapshot["version"],
                "message": f"Scheduled reassessment at {format_time(reassess_at)}",
            }

        if sub == "reject":
            if not reason.strip():
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Rejection reason is required",
                }
            touched = False
            for apr in snapshot["approvals"]:
                if apr["decisionId"] == decision["id"] and apr["status"] in ("pending", "approved"):
                    apr["status"] = "rejected"
                    apr["reason"] = reason
                    touched = True
            if not touched:
                q = next((q for q in decision["quotes"] if q["supplierId"] == sup_id), None)
                if q:
                    snapshot["approvals"].append(
                        {
                            "id": f"apr-{decision['id']}-{len(snapshot['approvals']) + 1}",
                            "decisionId": decision["id"],
                            "revision": decision["revision"],
                            "quoteHash": q["hash"],
                            "supplierId": q["supplierId"],
                            "total": q["total"],
                            "packs": max(1, q["packs"]),
                            "unit": bom[mat]["unit"],
                            "actor": "buyer",
                            "reason": reason,
                            "expiresAt": snapshot["clock"]["minute"] + 30,
                            "stopEpoch": snapshot["run"]["stopEpoch"],
                            "status": "rejected",
                        }
                    )
            _mark_decision_approvals_stale(snapshot, decision["id"])
            snapshot["pending"] = [
                p
                for p in snapshot["pending"]
                if not (p["type"] == "reassess" and p["entityId"] == decision["id"])
            ]
            decision["status"] = "rejected"
            if sup_id == decision["recommended"]:
                snapshot["overrides"] += 1
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "reject",
                decision["id"],
                f"Proposal rejected for {bom[mat]['name']}: {reason}",
                {"decisionId": decision["id"], "supplierId": sup_id, "reason": reason},
                None,
                on_event,
            )
            snapshot["version"] += 1
            return {
                "ok": True,
                "version": snapshot["version"],
                "message": f"Proposal rejected: {reason}",
            }

        if sub == "approve":
            if snapshot["run"]["stopped"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Purchasing agent is stopped; resume before approving",
                }
            q = next(
                (q for q in decision["quotes"] if q["supplierId"] == sup_id and q["hash"] == quote_hash),
                None,
            )
            if not q:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Quote hash not found or refreshed; reload decision",
                }
            if q["expiresAt"] <= snapshot["clock"]["minute"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Quote expired; refresh evaluation before approving",
                }
            if decision["shortage"] is None or decision["shortage"] == 0 or q["packs"] <= 0:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "No active uncovered shortage to approve",
                }
            supplier = next((s for s in snapshot["suppliers"] if s["id"] == sup_id), None)
            if not supplier or not supplier["approved"] or not supplier["specValid"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Supplier is unapproved or specification invalid",
                }
            if q["packs"] > supplier["capacity"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Order exceeds supplier capacity",
                }
            if q["risk"] == "high":
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Confirmed high-risk route cannot be approved",
                }
            available_budget = snapshot["run"]["budget"] - snapshot["spent"]
            if q["total"] > available_budget:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": f"Quote {money(q['total'])} exceeds available budget {money(available_budget)}",
                }
            if not q["eligible"]:
                is_late_only = decision["neededBy"] is not None and q["eta"] > decision["neededBy"]
                if not is_late_only or not snapshot["policy"]["allowLate"]:
                    return {
                        "ok": False,
                        "version": snapshot["version"],
                        "message": f"Ineligible offer: {'; '.join(q['reasons'])}",
                    }
                if not reason.strip():
                    return {
                        "ok": False,
                        "version": snapshot["version"],
                        "message": "Late supplier exception requires a documented reason",
                    }
            _mark_decision_approvals_stale(snapshot, decision["id"])
            snapshot["pending"] = [
                p
                for p in snapshot["pending"]
                if not (p["type"] == "reassess" and p["entityId"] == decision["id"])
            ]
            approval: Approval = {
                "id": f"apr-{decision['id']}-{len(snapshot['approvals']) + 1}",
                "decisionId": decision["id"],
                "revision": decision["revision"],
                "quoteHash": q["hash"],
                "supplierId": supplier["id"],
                "total": q["total"],
                "packs": q["packs"],
                "unit": bom[mat]["unit"],
                "actor": "buyer",
                "reason": reason.strip() or "Buyer approved",
                "expiresAt": snapshot["clock"]["minute"] + 30,
                "stopEpoch": snapshot["run"]["stopEpoch"],
                "status": "approved",
            }
            snapshot["approvals"].append(approval)
            if decision["recommended"] and supplier["id"] != decision["recommended"]:
                snapshot["overrides"] += 1
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "approve",
                approval["id"],
                f"Approved {supplier['name']} for {bom[mat]['name']} ({money(q['total'])}, expires {format_time(approval['expiresAt'])})",
                {
                    "approvalId": approval["id"],
                    "decisionId": decision["id"],
                    "supplierId": supplier["id"],
                    "quoteHash": q["hash"],
                    "expiresAt": approval["expiresAt"],
                },
                None,
                on_event,
            )
            snapshot["version"] += 1
            return {
                "ok": True,
                "version": snapshot["version"],
                "message": f"Approved {supplier['name']} (valid 30 min)",
            }

        if sub == "submit":
            if snapshot["run"]["stopped"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Purchasing agent is stopped; resume and revalidate before submitting",
                }
            matching = next(
                (
                    a
                    for a in reversed(snapshot["approvals"])
                    if a["decisionId"] == decision["id"]
                    and a["revision"] == revision
                    and a["supplierId"] == sup_id
                    and a["quoteHash"] == quote_hash
                ),
                None,
            )
            if not matching:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Approval required before submitting order",
                }
            if matching["status"] == "used":
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Approval already used; duplicate submission blocked",
                }
            if matching["status"] == "rejected":
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Approval was rejected",
                }
            if matching["status"] == "stale" or matching["stopEpoch"] != snapshot["run"]["stopEpoch"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Approval is stale (stop or state change); re-approve required",
                }
            if snapshot["clock"]["minute"] >= matching["expiresAt"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Approval expired after 30 simulated minutes",
                }
            if not validate_decision_is_managed(mat):
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": f"Decision {decision['id']} is not a managed material",
                }
            recheck = evaluate_material_decision(snapshot, mat, decision)  # type: ignore[arg-type]
            if recheck["decision"]["shortage"] is None or recheck["decision"]["shortage"] == 0:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Shortage already covered; duplicate PO prevented",
                }
            q = next(
                (
                    q
                    for q in recheck["decision"]["quotes"]
                    if q["supplierId"] == matching["supplierId"]
                    and q["hash"] == matching["quoteHash"]
                ),
                None,
            )
            supplier = next((s for s in snapshot["suppliers"] if s["id"] == matching["supplierId"]), None)
            if not q or not supplier or not supplier["approved"] or not supplier["specValid"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Quote or supplier changed; re-approval required",
                }
            if (
                matching["packs"] != q["packs"]
                or matching["total"] != q["total"]
                or matching["unit"] != bom[mat]["unit"]
            ):
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Approval facts do not match live quote; re-approve required",
                }
            if q["risk"] == "high" or q["packs"] > supplier["capacity"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Supplier risk or capacity changed; re-approval required",
                }
            if not q["eligible"]:
                is_late_only = (
                    recheck["decision"]["neededBy"] is not None
                    and q["eta"] > recheck["decision"]["neededBy"]
                )
                if (
                    not is_late_only
                    or not snapshot["policy"]["allowLate"]
                    or not matching["reason"].strip()
                ):
                    return {
                        "ok": False,
                        "version": snapshot["version"],
                        "message": "Offer no longer meets policy/exception criteria; re-approve required",
                    }
            available_budget = snapshot["run"]["budget"] - snapshot["spent"]
            if matching["total"] > available_budget:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": f"Insufficient budget ({money(matching['total'])} > {money(available_budget)})",
                }
            route_state = resolve_supplier_route_state(
                supplier, snapshot["routes"], snapshot["evidence"], snapshot["clock"]["minute"]
            )
            eta = snapshot["clock"]["minute"] + route_state["leadMinutes"]
            order, _ = _create_order_and_shipment(
                snapshot,
                supplier_id=supplier["id"],
                material=mat,
                packs=matching["packs"],
                total=matching["total"],
                eta=eta,
                source="agent",
            )
            matching["status"] = "used"
            decision["status"] = "ordered"
            append_event(
                snapshot,
                snapshot["clock"]["minute"],
                "order",
                order["id"],
                f"PO {order['id']} submitted to {supplier['name']} for {quantity(mat, order['quantity'])} ({money(order['total'])})",
                {
                    "orderId": order["id"],
                    "approvalId": matching["id"],
                    "supplierId": supplier["id"],
                    "total": order["total"],
                },
                None,
                on_event,
            )
            evaluate_all_decisions(
                snapshot, log_changes=False, preserve_user_statuses=True, on_event=on_event
            )
            snapshot["version"] += 1
            return {
                "ok": True,
                "version": snapshot["version"],
                "message": f"Order {order['id']} submitted to {supplier['name']}",
            }

        return {
            "ok": False,
            "version": snapshot["version"],
            "message": f"Unknown review action: {sub}",
        }

    if atype == "branch":
        return {
            "ok": False,
            "version": snapshot["version"],
            "message": "Branch must be invoked through SimulationPort",
        }

    return {
        "ok": False,
        "version": snapshot["version"],
        "message": f"Unknown action type: {atype}",
    }


def get_shift_summary(snapshot: Snapshot) -> ShiftSummary:
    seed = get_seed_ref()
    open_orders = sum(
        1
        for o in snapshot["orders"]
        if o["status"] not in ("cancelled", "received") and o["received"] < o["quantity"]
    )
    completed_orders = sum(1 for o in snapshot["orders"] if o["status"] == "received")
    overdue_units = (
        max(0, snapshot["run"]["target"] - snapshot["production"]["shipped"])
        if snapshot["clock"]["minute"] >= day_end(seed["days"])
        else 0
    )
    late_units = max(0, snapshot["run"]["target"] - snapshot["production"]["shipped"])
    approval_count = sum(1 for a in snapshot["approvals"] if a["status"] in ("approved", "used"))

    return {
        "runId": snapshot["run"]["id"],
        "preset": snapshot["run"]["preset"],
        "minute": snapshot["clock"]["minute"],
        "target": snapshot["run"]["target"],
        "assembled": snapshot["production"]["assembled"],
        "shipped": snapshot["production"]["shipped"],
        "wip": max(0, snapshot["production"]["assembled"] - snapshot["production"]["shipped"]),
        "overdueUnits": overdue_units,
        "lateUnits": late_units,
        "dailyShipped": list(snapshot["production"]["dailyShipped"]),
        "spent": snapshot["spent"],
        "availableBudget": max(0, snapshot["run"]["budget"] - snapshot["spent"]),
        "avoided": snapshot["avoided"],
        "idleSlots": snapshot["production"]["idleSlots"],
        "packingMisses": snapshot["production"]["packingMisses"],
        "approvalCount": approval_count,
        "overrides": snapshot["overrides"],
        "openOrders": open_orders,
        "completedOrders": completed_orders,
    }


def get_coverage_metrics(snapshot: Snapshot, material: Material | str):
    return stock_metrics(snapshot, material)
