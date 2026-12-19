"""Typed wire shapes for the authoritative pure Python FORGE simulation engine.

All dictionary keys preserve case-sensitive camelCase matching contracts/index.ts.
Quantities are integer base units (pc, mm, mL) and money is integer paise.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, Literal, TypeAlias, TypedDict

Material: TypeAlias = Literal[
    "bearing",
    "steel",
    "film",
    "gasket",
    "paint",
    "motor",
    "impeller",
    "housing",
    "fasteners",
]
Preset: TypeAlias = Literal[
    "film",
    "bearing",
    "steel",
    "gasket",
    "paint",
    "monsoon",
]
Unit: TypeAlias = Literal["pc", "mm", "mL"]
RiskLevel: TypeAlias = Literal["low", "medium", "high"]
ManagedMaterial: TypeAlias = Literal["bearing", "steel", "film", "gasket", "paint"]

MANAGED_MATERIALS: tuple[ManagedMaterial, ...] = (
    "bearing",
    "steel",
    "film",
    "gasket",
    "paint",
)


class Run(TypedDict):
    id: str
    seed: int
    preset: Preset
    target: int
    guided: bool
    stopEpoch: int
    stopped: bool
    budget: int


class Clock(TypedDict):
    minute: int
    paused: bool
    speed: Literal[1, 5, 20]


class InventoryLot(TypedDict):
    material: Material
    onHand: int | None
    reserved: int
    rawValue: int
    rawUnit: str
    unit: Unit | None


class BOMLine(TypedDict):
    id: Material
    name: str
    perPump: int
    packSize: int
    unit: Unit
    packName: str
    lastPrice: int


class Supplier(TypedDict):
    id: str
    name: str
    material: Material
    preferred: bool
    price: int
    leadMinutes: int
    reliability: int
    risk: RiskLevel
    quality: int
    approved: bool
    capacity: int
    moq: int
    specValid: bool


class Quote(TypedDict):
    supplierId: str
    price: int
    packs: int
    total: int
    eta: int
    risk: RiskLevel
    expiresAt: int
    score: float
    reasons: list[str]
    eligible: bool
    review: bool
    hash: str


class Route(TypedDict):
    supplierId: str
    leadMinutes: int
    blocked: bool
    evidenceIds: list[str]


class RiskEvidence(TypedDict):
    id: str
    source: str
    summary: str
    minute: int
    expiresAt: int
    mode: Literal["scripted", "live"]
    observedAt: str | None
    confirmed: bool


class PurchaseOrder(TypedDict):
    id: str
    supplierId: str
    material: Material
    packs: int
    quantity: int
    received: int
    total: int
    orderedAt: int
    eta: int
    source: Literal["manual", "agent"]
    status: Literal[
        "confirmed",
        "partial",
        "shipped",
        "received",
        "cancelRequested",
        "cancelled",
    ]


class Shipment(TypedDict):
    id: str
    orderId: str
    eta: int
    quantity: int
    receivedAt: int | None


DecisionStatus: TypeAlias = Literal[
    "monitor",
    "blocked",
    "review",
    "ready",
    "held",
    "rejected",
    "ordered",
    "waiting",
    "clarify",
]


class Decision(TypedDict):
    id: str
    material: Material
    shortage: int | None
    neededBy: int | None
    quotes: list[Quote]
    recommended: str | None
    status: DecisionStatus
    reason: str
    revision: int


class Approval(TypedDict):
    id: str
    decisionId: str
    revision: int
    quoteHash: str
    supplierId: str
    total: int
    packs: int
    unit: Unit
    actor: str
    reason: str
    expiresAt: int
    stopEpoch: int
    status: Literal["pending", "approved", "rejected", "stale", "used"]


class Policy(TypedDict):
    version: int
    autoLimit: int
    riseLimitPct: int
    urgent: bool
    allowLate: bool


class ScenarioEvent(TypedDict):
    runId: str
    sequence: int
    simMinute: int
    type: str
    entityId: str
    correlationId: str
    payload: dict[str, Any]


class Production(TypedDict):
    assembled: int
    shipped: int
    dailyShipped: list[int]
    idleSlots: int
    packingMisses: int


class Snapshot(TypedDict):
    schemaVersion: Literal[1]
    version: int
    run: Run
    clock: Clock
    policy: Policy
    inventory: dict[str, InventoryLot]
    suppliers: list[Supplier]
    routes: list[Route]
    evidence: list[RiskEvidence]
    orders: list[PurchaseOrder]
    shipments: list[Shipment]
    decisions: list[Decision]
    approvals: list[Approval]
    events: list[ScenarioEvent]
    pending: list[ScenarioEvent]
    production: Production
    spent: int
    avoided: int
    overrides: int


class ForecastFrame(TypedDict):
    minute: int
    assembled: int
    shipped: int
    dailyShipped: list[int]
    idleSlots: int
    packingMisses: int
    stock: int | None
    arrived: bool
    spent: int


class ForecastBranch(TypedDict):
    id: Literal["A", "B", "C"]
    supplierId: str
    delayMinutes: int
    cost: int
    eta: int
    frames: list[ForecastFrame]
    coincidesWith: Literal["A", "B", "C"] | None


Action: TypeAlias = dict[str, Any]


class Result(TypedDict):
    ok: bool
    message: str
    version: int


EventHook: TypeAlias = Callable[[Snapshot, ScenarioEvent], None]


class ShiftSummary(TypedDict):
    runId: str
    preset: Preset
    minute: int
    target: int
    assembled: int
    shipped: int
    wip: int
    overdueUnits: int
    lateUnits: int
    dailyShipped: list[int]
    spent: int
    availableBudget: int
    avoided: int
    idleSlots: int
    packingMisses: int
    approvalCount: int
    overrides: int
    openOrders: int
    completedOrders: int


class StockMetrics(TypedDict):
    available: int | None
    required: int
    inbound: list[PurchaseOrder]
    daily: int
    coverage: float | None
    projected: int | None
    neededBy: int | None
    shortage: int | None
    gap: int | None


class DecisionEvaluation(TypedDict):
    decision: Decision
    signature: str
    uncertainEvidence: bool
    preferredRisePct: float
    winnerReview: bool
    avoidedOrderValue: int
