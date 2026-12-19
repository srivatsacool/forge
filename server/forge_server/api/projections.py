from __future__ import annotations

from datetime import datetime
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .models import (
    ApprovalRow,
    BudgetReservationRow,
    DecisionRow,
    EvidenceRow,
    MaterialLedgerRow,
    PurchaseOrderRow,
    QuoteRow,
    ShipmentRow,
)


def sync_snapshot_projections(
    session: Session,
    run_id: str,
    snapshot: dict[str, Any],
    wall_now: datetime,
) -> None:
    """
    Synchronizes all normalized relational projection tables from an authoritative
    committed snapshot inside the SAME database transaction as snapshot/events/outbox.

    Never touches immutable run_events, run_checkpoints, or run_commands.
    """
    version = int(snapshot.get("version", 0))
    run_meta = snapshot.get("run") or {}
    stop_epoch = int(run_meta.get("stopEpoch", 0))

    # 1. Material Ledger
    inventory = snapshot.get("inventory") or {}
    existing_ledger = {
        row.material: row
        for row in session.execute(
            select(MaterialLedgerRow).where(MaterialLedgerRow.run_id == run_id)
        ).scalars()
    }
    for material, lot in inventory.items():
        row = existing_ledger.get(material)
        if row is None:
            row = MaterialLedgerRow(run_id=run_id, material=material)
            session.add(row)
        row.on_hand = int(lot["onHand"]) if lot.get("onHand") is not None else None
        row.reserved = int(lot.get("reserved", 0))
        row.raw_value = int(lot.get("rawValue", 0))
        row.raw_unit = str(lot.get("rawUnit", ""))
        row.unit = str(lot["unit"]) if lot.get("unit") is not None else None
        row.updated_version = version

    # 2. Evidence (preserve independent wall-clock retrieval time on first insert)
    evidence_list = snapshot.get("evidence") or []
    existing_ev = {
        row.evidence_id: row
        for row in session.execute(
            select(EvidenceRow).where(EvidenceRow.run_id == run_id)
        ).scalars()
    }
    for ev in evidence_list:
        ev_id = str(ev["id"])
        row = existing_ev.get(ev_id)
        if row is None:
            row = EvidenceRow(
                run_id=run_id,
                evidence_id=ev_id,
                retrieved_wall_at=wall_now,
            )
            session.add(row)
        row.source = str(ev.get("source", ""))
        row.summary = str(ev.get("summary", ""))
        row.sim_minute = int(ev.get("minute", 0))
        row.expires_at = int(ev.get("expiresAt", 0))
        row.mode = str(ev.get("mode", "scripted"))
        row.observed_at = ev.get("observedAt")
        row.confirmed = bool(ev.get("confirmed", False))

    # 3. Decisions & Quotes (upsert decisions; refresh derived quotes for this run)
    decisions_list = snapshot.get("decisions") or []
    existing_dec = {
        row.decision_id: row
        for row in session.execute(
            select(DecisionRow).where(DecisionRow.run_id == run_id)
        ).scalars()
    }
    active_quote_keys: set[tuple[str, str]] = set()
    existing_quotes = {
        (row.decision_id, row.supplier_id): row
        for row in session.execute(
            select(QuoteRow).where(QuoteRow.run_id == run_id)
        ).scalars()
    }
    for dec in decisions_list:
        dec_id = str(dec["id"])
        drow = existing_dec.get(dec_id)
        if drow is None:
            drow = DecisionRow(run_id=run_id, decision_id=dec_id)
            session.add(drow)
        drow.material = str(dec.get("material", dec_id))
        drow.shortage = int(dec["shortage"]) if dec.get("shortage") is not None else None
        drow.needed_by = int(dec["neededBy"]) if dec.get("neededBy") is not None else None
        drow.recommended = str(dec["recommended"]) if dec.get("recommended") is not None else None
        drow.status = str(dec.get("status", "monitor"))
        drow.reason = str(dec.get("reason", ""))
        drow.revision = int(dec.get("revision", 0))

        for q in dec.get("quotes") or []:
            sup_id = str(q["supplierId"])
            key = (dec_id, sup_id)
            active_quote_keys.add(key)
            qrow = existing_quotes.get(key)
            if qrow is None:
                qrow = QuoteRow(run_id=run_id, decision_id=dec_id, supplier_id=sup_id)
                session.add(qrow)
            qrow.quote_hash = str(q.get("hash", ""))
            qrow.price = int(q.get("price", 0))
            qrow.packs = int(q.get("packs", 0))
            qrow.total = int(q.get("total", 0))
            qrow.eta = int(q.get("eta", 0))
            qrow.risk = str(q.get("risk", "low"))
            qrow.expires_at = int(q.get("expiresAt", 0))
            qrow.score = float(q.get("score", 0.0))
            qrow.eligible = bool(q.get("eligible", False))
            qrow.review = bool(q.get("review", False))
            qrow.reasons_json = list(q.get("reasons") or [])

    for key, qrow in existing_quotes.items():
        if key not in active_quote_keys:
            session.execute(
                delete(QuoteRow).where(
                    QuoteRow.id == qrow.id,
                )
            )

    # 4. Approvals
    existing_app = {
        row.approval_id: row
        for row in session.execute(
            select(ApprovalRow).where(ApprovalRow.run_id == run_id)
        ).scalars()
    }
    for app in snapshot.get("approvals") or []:
        app_id = str(app["id"])
        arow = existing_app.get(app_id)
        if arow is None:
            arow = ApprovalRow(run_id=run_id, approval_id=app_id)
            session.add(arow)
        arow.decision_id = str(app.get("decisionId", ""))
        arow.revision = int(app.get("revision", 0))
        arow.quote_hash = str(app.get("quoteHash", ""))
        arow.supplier_id = str(app.get("supplierId", ""))
        arow.total = int(app.get("total", 0))
        arow.packs = int(app.get("packs", 0))
        arow.unit = str(app.get("unit", "pc"))
        arow.actor = str(app.get("actor", "buyer"))
        arow.reason = str(app.get("reason", ""))
        arow.expires_at = int(app.get("expiresAt", 0))
        arow.stop_epoch = int(app.get("stopEpoch", stop_epoch))
        arow.status = str(app.get("status", "pending"))

    # 5. Purchase Orders & Budget Reservations
    existing_orders = {
        row.order_id: row
        for row in session.execute(
            select(PurchaseOrderRow).where(PurchaseOrderRow.run_id == run_id)
        ).scalars()
    }
    existing_res = {
        row.order_id: row
        for row in session.execute(
            select(BudgetReservationRow).where(BudgetReservationRow.run_id == run_id)
        ).scalars()
    }
    for po in snapshot.get("orders") or []:
        order_id = str(po["id"])
        prow = existing_orders.get(order_id)
        if prow is None:
            prow = PurchaseOrderRow(run_id=run_id, order_id=order_id)
            session.add(prow)
        prow.supplier_id = str(po.get("supplierId", ""))
        prow.material = str(po.get("material", ""))
        prow.packs = int(po.get("packs", 1))
        prow.quantity = int(po.get("quantity", 1))
        prow.received = int(po.get("received", 0))
        prow.total = int(po.get("total", 0))
        prow.ordered_at = int(po.get("orderedAt", 0))
        prow.eta = int(po.get("eta", 0))
        prow.source = str(po.get("source", "manual"))
        prow.status = str(po.get("status", "confirmed"))

        # Maintain one budget reservation per order ID
        res_status = (
            "released"
            if prow.status == "cancelled"
            else "settled"
            if prow.status == "received"
            else "reserved"
        )
        rrow = existing_res.get(order_id)
        if rrow is None:
            rrow = BudgetReservationRow(
                run_id=run_id,
                order_id=order_id,
                stop_epoch=stop_epoch,
            )
            session.add(rrow)
        rrow.material = prow.material
        rrow.supplier_id = prow.supplier_id
        rrow.amount = 0 if res_status == "released" else prow.total
        rrow.status = res_status
        rrow.updated_at = wall_now

    # 6. Shipments
    existing_ship = {
        row.shipment_id: row
        for row in session.execute(
            select(ShipmentRow).where(ShipmentRow.run_id == run_id)
        ).scalars()
    }
    for sh in snapshot.get("shipments") or []:
        sh_id = str(sh["id"])
        srow = existing_ship.get(sh_id)
        if srow is None:
            srow = ShipmentRow(run_id=run_id, shipment_id=sh_id)
            session.add(srow)
        srow.order_id = str(sh.get("orderId", ""))
        srow.eta = int(sh.get("eta", 0))
        srow.quantity = int(sh.get("quantity", 1))
        srow.received_at = int(sh["receivedAt"]) if sh.get("receivedAt") is not None else None
