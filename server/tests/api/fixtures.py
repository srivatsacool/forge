from __future__ import annotations

import copy
from typing import Any

from forge_server.api.domain_adapter import EventHook


class DeterministicFixtureDomain:
    """
    Deterministic pure-Python fixture domain strictly for API/storage unit testing
    while the real forge_server.domain engine is validated separately.
    """

    def __init__(self) -> None:
        self.fail_on_action: str | None = None
        self.advance_calls: list[int] = []

    def _next_event(
        self,
        snapshot: dict[str, Any],
        ev_type: str,
        entity_id: str,
        payload: dict[str, Any],
        on_event: EventHook | None,
    ) -> dict[str, Any]:
        seq = int(snapshot["events"][-1]["sequence"]) + 1 if snapshot["events"] else 1
        ev = {
            "runId": snapshot["run"]["id"],
            "sequence": seq,
            "simMinute": int(snapshot["clock"]["minute"]),
            "type": ev_type,
            "entityId": entity_id,
            "correlationId": f"{snapshot['run']['id']}-{seq}",
            "payload": payload,
        }
        snapshot["events"].append(ev)
        if on_event is not None:
            on_event(copy.deepcopy(snapshot), copy.deepcopy(ev))
        return ev

    def initialize_run(
        self,
        preset: str,
        run_id: str,
        seed_number: int,
        guided: bool,
        *,
        on_event: EventHook | None = None,
    ) -> dict[str, Any]:
        snapshot: dict[str, Any] = {
            "schemaVersion": 1,
            "version": 1,
            "run": {
                "id": run_id,
                "seed": seed_number,
                "preset": preset,
                "target": 100,
                "guided": guided,
                "stopEpoch": 0,
                "stopped": False,
                "budget": 20000000,
            },
            "clock": {
                "minute": 5,
                "paused": True,
                "speed": 1,
            },
            "policy": {
                "version": 1,
                "autoLimit": 5000000,
                "riseLimitPct": 10,
                "urgent": False,
                "allowLate": True,
            },
            "inventory": {
                "film": {
                    "material": "film",
                    "onHand": 160000,
                    "reserved": 0,
                    "rawValue": 160000,
                    "rawUnit": "mm",
                    "unit": "mm",
                },
                "paint": {
                    "material": "paint",
                    "onHand": None,
                    "reserved": 0,
                    "rawValue": 40,
                    "rawUnit": "units",
                    "unit": None,
                },
            },
            "suppliers": [
                {
                    "id": "flexora",
                    "name": "Flexora",
                    "material": "film",
                    "preferred": True,
                    "price": 120000,
                    "leadMinutes": 5760,
                    "reliability": 94,
                    "risk": "high",
                    "quality": 95,
                    "approved": True,
                    "capacity": 20,
                    "moq": 1,
                    "specValid": True,
                },
                {
                    "id": "wrapnest",
                    "name": "WrapNest",
                    "material": "film",
                    "preferred": False,
                    "price": 125000,
                    "leadMinutes": 2880,
                    "reliability": 98,
                    "risk": "low",
                    "quality": 98,
                    "approved": True,
                    "capacity": 20,
                    "moq": 1,
                    "specValid": True,
                },
            ],
            "routes": [
                {
                    "supplierId": "flexora",
                    "leadMinutes": 5760,
                    "blocked": True,
                    "evidenceIds": ["ev-bridge"],
                },
                {
                    "supplierId": "wrapnest",
                    "leadMinutes": 2880,
                    "blocked": False,
                    "evidenceIds": [],
                },
            ],
            "evidence": [
                {
                    "id": "ev-bridge",
                    "source": "Simulated district bulletin",
                    "summary": "East crossing flooded and closed to freight.",
                    "minute": 4,
                    "expiresAt": 1444,
                    "mode": "scripted",
                    "observedAt": None,
                    "confirmed": True,
                }
            ],
            "orders": [],
            "shipments": [],
            "decisions": [
                {
                    "id": "film",
                    "material": "film",
                    "shortage": 240000,
                    "neededBy": 2880,
                    "quotes": [
                        {
                            "supplierId": "flexora",
                            "price": 120000,
                            "packs": 3,
                            "total": 360000,
                            "eta": 5765,
                            "risk": "high",
                            "expiresAt": 35,
                            "score": 0.0,
                            "reasons": ["Route blocked: bridge flooded"],
                            "eligible": False,
                            "review": True,
                            "hash": "q-flexora-1",
                        },
                        {
                            "supplierId": "wrapnest",
                            "price": 125000,
                            "packs": 3,
                            "total": 375000,
                            "eta": 2885,
                            "risk": "low",
                            "expiresAt": 35,
                            "score": 96.5,
                            "reasons": ["Feasible 2-day delivery"],
                            "eligible": True,
                            "review": False,
                            "hash": "q-wrapnest-1",
                        },
                    ],
                    "recommended": "wrapnest",
                    "status": "review",
                    "reason": "WrapNest costs ₹150 more and arrives as stock runs out.",
                    "revision": 1,
                }
            ],
            "approvals": [
                {
                    "id": "app-film-1",
                    "decisionId": "film",
                    "revision": 1,
                    "quoteHash": "q-wrapnest-1",
                    "supplierId": "wrapnest",
                    "total": 375000,
                    "packs": 3,
                    "unit": "mm",
                    "actor": "local-buyer",
                    "reason": "Initial pending approval",
                    "expiresAt": 35,
                    "stopEpoch": 0,
                    "status": "pending",
                }
            ],
            "events": [],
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
        self._next_event(snapshot, "opening", run_id, {"preset": preset}, on_event)
        return snapshot

    def apply_action(
        self,
        snapshot: dict[str, Any],
        action: dict[str, Any],
        *,
        on_event: EventHook | None = None,
    ) -> dict[str, Any]:
        atype = action["type"]
        if self.fail_on_action == atype:
            # Mutate before raising to prove DB transaction rollback keeps state & events atomic
            snapshot["orders"].append(
                {
                    "id": "PO-FAIL-1",
                    "supplierId": "wrapnest",
                    "material": "film",
                    "packs": 3,
                    "quantity": 300000,
                    "received": 0,
                    "total": 375000,
                    "orderedAt": snapshot["clock"]["minute"],
                    "eta": 2885,
                    "source": "manual",
                    "status": "confirmed",
                }
            )
            self._next_event(snapshot, "order-created", "PO-FAIL-1", {"total": 375000}, on_event)
            raise RuntimeError("Simulated mid-transition storage/engine failure")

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
            return {"ok": True, "version": snapshot["version"], "message": f"Speed set to {action['speed']}x"}

        if atype == "step":
            self.advance_clock(snapshot, int(action["minutes"]), pause_on_guided_checkpoint=False, on_event=on_event)
            snapshot["version"] += 1
            return {"ok": True, "version": snapshot["version"], "message": f"Stepped {action['minutes']}m"}

        if atype == "stop":
            snapshot["run"]["stopped"] = True
            snapshot["run"]["stopEpoch"] += 1
            for app in snapshot["approvals"]:
                if app["status"] in ("pending", "approved"):
                    app["status"] = "stale"
            snapshot["version"] += 1
            self._next_event(
                snapshot,
                "agent-stopped",
                snapshot["run"]["id"],
                {"stopEpoch": snapshot["run"]["stopEpoch"]},
                on_event,
            )
            return {"ok": True, "version": snapshot["version"], "message": "Agent stopped; approvals disarmed"}

        if atype == "resume":
            snapshot["run"]["stopped"] = False
            snapshot["version"] += 1
            self._next_event(
                snapshot,
                "agent-resumed",
                snapshot["run"]["id"],
                {"stopEpoch": snapshot["run"]["stopEpoch"]},
                on_event,
            )
            return {"ok": True, "version": snapshot["version"], "message": "Agent resumed"}

        if atype == "manual":
            if snapshot["run"]["stopped"]:
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Agent is stopped; resume before ordering",
                }
            po_id = f"PO-M-{len(snapshot['orders']) + 1}"
            total = int(action["packs"]) * 125000
            snapshot["orders"].append(
                {
                    "id": po_id,
                    "supplierId": action["supplierId"],
                    "material": "film",
                    "packs": int(action["packs"]),
                    "quantity": int(action["packs"]) * 100000,
                    "received": 0,
                    "total": total,
                    "orderedAt": snapshot["clock"]["minute"],
                    "eta": snapshot["clock"]["minute"] + 2880,
                    "source": "manual",
                    "status": "confirmed",
                }
            )
            snapshot["shipments"].append(
                {
                    "id": f"SH-{po_id}",
                    "orderId": po_id,
                    "eta": snapshot["clock"]["minute"] + 2880,
                    "quantity": int(action["packs"]) * 100000,
                    "receivedAt": None,
                }
            )
            snapshot["spent"] += total
            snapshot["version"] += 1
            self._next_event(
                snapshot,
                "order-confirmed",
                po_id,
                {"supplierId": action["supplierId"], "total": total, "secretApiToken": "must-not-leak"},
                on_event,
            )
            return {"ok": True, "version": snapshot["version"], "message": f"Manual order {po_id} confirmed"}

        if atype == "review":
            if snapshot["run"]["stopped"] and action["action"] in ("approve", "submit"):
                return {
                    "ok": False,
                    "version": snapshot["version"],
                    "message": "Purchasing agent is stopped; cannot approve or submit",
                }
            dec = next((d for d in snapshot["decisions"] if d["id"] == action["decisionId"]), None)
            if dec is None:
                return {"ok": False, "version": snapshot["version"], "message": "Decision not found"}
            if action["action"] == "hold":
                dec["status"] = "held"
            elif action["action"] == "reject":
                dec["status"] = "rejected"
            elif action["action"] == "approve":
                dec["status"] = "ordered"
                snapshot["approvals"].append(
                    {
                        "id": f"app-{len(snapshot['approvals']) + 1}",
                        "decisionId": dec["id"],
                        "revision": dec["revision"],
                        "quoteHash": action["quoteHash"],
                        "supplierId": action["supplierId"],
                        "total": 375000,
                        "packs": 3,
                        "unit": "mm",
                        "actor": "local-buyer",
                        "reason": action["reason"],
                        "expiresAt": int(snapshot["clock"]["minute"]) + 30,
                        "stopEpoch": int(snapshot["run"]["stopEpoch"]),
                        "status": "approved",
                    }
                )
            snapshot["version"] += 1
            self._next_event(
                snapshot,
                f"review-{action['action']}",
                dec["id"],
                {"supplierId": action["supplierId"], "reason": action["reason"]},
                on_event,
            )
            return {"ok": True, "version": snapshot["version"], "message": f"Review {action['action']} applied"}

        if atype == "cancel":
            po = next((o for o in snapshot["orders"] if o["id"] == action["orderId"]), None)
            if po is None:
                return {"ok": False, "version": snapshot["version"], "message": "Order not found"}
            po["status"] = "cancelRequested"
            snapshot["version"] += 1
            self._next_event(snapshot, "cancel-requested", po["id"], {"reason": action["reason"]}, on_event)
            return {"ok": True, "version": snapshot["version"], "message": f"Cancellation requested for {po['id']}"}

        if atype == "guided":
            snapshot["run"]["guided"] = bool(action["enabled"])
            snapshot["version"] += 1
            return {"ok": True, "version": snapshot["version"], "message": "Guided flag updated"}

        return {"ok": False, "version": snapshot["version"], "message": f"Unsupported fixture action: {atype}"}

    def advance_clock(
        self,
        snapshot: dict[str, Any],
        delta_minutes: int,
        *,
        pause_on_guided_checkpoint: bool = False,
        on_event: EventHook | None = None,
    ) -> bool:
        self.advance_calls.append(delta_minutes)
        step = max(1, int(delta_minutes))
        snapshot["clock"]["minute"] = int(snapshot["clock"]["minute"]) + step
        self._next_event(
            snapshot,
            "tick",
            snapshot["run"]["id"],
            {"delta": step, "stopped": snapshot["run"]["stopped"]},
            on_event,
        )
        return False

    def compute_futures(
        self,
        snapshot: dict[str, Any],
        decision_id: str,
        target_override: int | None = None,
    ) -> list[dict[str, Any]]:
        if decision_id != "film":
            raise ValueError(f"Futures comparison unavailable for decision {decision_id}")
        base_frame = {
            "minute": 6240,
            "assembled": 100,
            "shipped": 100,
            "dailyShipped": [20, 20, 20, 20, 20],
            "idleSlots": 0,
            "packingMisses": 0,
            "stock": 60000,
            "arrived": True,
            "spent": 375000,
        }
        return [
            {
                "id": "A",
                "supplierId": "polytrail",
                "delayMinutes": 0,
                "cost": 315000,
                "eta": 5765,
                "frames": [{**base_frame, "shipped": 60, "dailyShipped": [20, 20, 0, 0, 20], "spent": 315000}],
                "coincidesWith": None,
            },
            {
                "id": "B",
                "supplierId": "wrapnest",
                "delayMinutes": 0,
                "cost": 375000,
                "eta": 2885,
                "frames": [base_frame],
                "coincidesWith": None,
            },
            {
                "id": "C",
                "supplierId": "wrapnest",
                "delayMinutes": 1440,
                "cost": 375000,
                "eta": 4325,
                "frames": [{**base_frame, "shipped": 80, "dailyShipped": [20, 20, 0, 20, 20], "spent": 375000}],
                "coincidesWith": None,
            },
        ]
