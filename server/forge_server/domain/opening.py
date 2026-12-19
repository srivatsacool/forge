"""Pure opening-state generator matching contracts/opening.ts exactly."""

from __future__ import annotations

import copy
from typing import Any

from .seed import get_bom, get_seed_ref
from .types import InventoryLot, Preset, PurchaseOrder, RiskEvidence, Route, ScenarioEvent, Snapshot


def build_opening(
    preset: Preset | str = "film",
    run_id: str = "preview",
    seed_number: int | None = None,
    guided: bool = True,
) -> Snapshot:
    """Build opening facts only (before initial engine decision evaluation)."""
    seed = get_seed_ref()
    if preset not in seed["presets"]:
        raise ValueError(f"Unknown preset: {preset}")
    bom = get_bom()
    resolved_seed = seed["seed"] if seed_number is None else int(seed_number)

    def active(which: str) -> bool:
        return preset == which or preset == "monsoon"

    preset_overrides: dict[str, int | None] = seed["presets"][preset]
    inventory: dict[str, InventoryLot] = {}
    for b in seed["bom"]:
        mat_id = b["id"]
        if mat_id in preset_overrides:
            on_hand = preset_overrides[mat_id]
        else:
            on_hand = seed["target"] * b["perPump"]
        inventory[mat_id] = {
            "material": mat_id,
            "onHand": on_hand,
            "reserved": 0,
            "rawValue": seed["paintImport"]["rawValue"] if on_hand is None else on_hand,
            "rawUnit": seed["paintImport"]["rawUnit"] if on_hand is None else b["unit"],
            "unit": None if on_hand is None else b["unit"],
        }

    events: list[ScenarioEvent] = []

    def log(sim_minute: int, ev_type: str, entity_id: str, message: str) -> None:
        events.append(
            {
                "runId": run_id,
                "simMinute": sim_minute,
                "sequence": len(events) + 1,
                "type": ev_type,
                "entityId": entity_id,
                "correlationId": f"{run_id}-opening",
                "payload": {"message": message},
            }
        )

    orders: list[PurchaseOrder] = []
    if active("gasket"):
        manual = seed["gasketOrder"]
        orders.append(
            {
                "supplierId": manual["supplierId"],
                "packs": manual["packs"],
                "orderedAt": manual["orderedAt"],
                "eta": manual["eta"],
                "source": manual["source"],
                "id": "po-manual",
                "material": "gasket",
                "quantity": manual["packs"] * bom["gasket"]["packSize"],
                "received": 0,
                "total": manual["packs"] * bom["gasket"]["lastPrice"],
                "status": "confirmed",
            }
        )
        log(manual["orderedAt"], "manual", "po-manual", "Manual gasket order confirmed")

    log(0, "shift", "factory", "Shift started")
    log(2, "inventory", "factory", "Inventory checked")
    if active("film"):
        log(3, "shortage", "film", "Packaging film low")
    if active("bearing"):
        log(3, "shortage", "bearing", "Bearings low")
    if active("paint"):
        log(3, "unknown", "paint", "Paint unit unverified")
    if active("gasket"):
        log(3, "covered", "gasket", "Inbound covers gaskets")
    if active("steel"):
        log(3, "price", "steel", "Steel quote up 22%")
    if active("film"):
        log(4, "bulletin", "flexora", "Bridge flooded")

    suppliers: list[dict[str, Any]] = []
    for s in seed["suppliers"]:
        s_copy = copy.deepcopy(s)
        if s_copy["id"] == "ferropeak" and active("steel"):
            s_copy["price"] = seed["steelShock"]
        suppliers.append(s_copy)

    routes: list[Route] = []
    for s in suppliers:
        blocked = s["id"] == "flexora" and active("film")
        routes.append(
            {
                "supplierId": s["id"],
                "leadMinutes": seed["floodLeadMinutes"] if blocked else s["leadMinutes"],
                "blocked": blocked,
                "evidenceIds": ["flood", "history"] if blocked else [],
            }
        )

    evidence: list[RiskEvidence] = []
    if active("film"):
        evidence = [
            {
                "id": "flood",
                "source": "Simulated bulletin",
                "summary": "The east crossing is closed to freight.",
                "minute": 4,
                "expiresAt": 1444,
                "mode": "scripted",
                "observedAt": None,
                "confirmed": True,
            },
            {
                "id": "history",
                "source": "Simulated receiving log",
                "summary": "Recent Flexora deliveries arrived late.",
                "minute": 2,
                "expiresAt": 7200,
                "mode": "scripted",
                "observedAt": None,
                "confirmed": True,
            },
        ]

    shipments = [
        {
            "id": f"shipment-{o['id']}",
            "orderId": o["id"],
            "eta": o["eta"],
            "quantity": o["quantity"],
            "receivedAt": None,
        }
        for o in orders
    ]

    return {
        "schemaVersion": 1,
        "version": 0,
        "run": {
            "id": run_id,
            "seed": resolved_seed,
            "preset": preset,  # type: ignore[typeddict-item]
            "target": seed["target"],
            "guided": guided,
            "stopEpoch": 0,
            "stopped": False,
            "budget": seed["budget"],
        },
        "clock": {
            "minute": seed["start"],
            "paused": guided,
            "speed": 1,
        },
        "policy": copy.deepcopy(seed["policy"]),
        "inventory": inventory,
        "suppliers": suppliers,  # type: ignore[typeddict-item]
        "routes": routes,
        "evidence": evidence,
        "orders": orders,
        "shipments": shipments,
        "decisions": [],
        "approvals": [],
        "events": events,
        "pending": [],
        "production": {
            "assembled": 0,
            "shipped": 0,
            "dailyShipped": [0, 0, 0, 0, 0],
            "idleSlots": 0,
            "packingMisses": 0,
        },
        "spent": 0,
        "avoided": 0,
        "overrides": 0,
    }
