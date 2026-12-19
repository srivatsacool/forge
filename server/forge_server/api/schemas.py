from __future__ import annotations

from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, model_validator

Material = Literal[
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
Preset = Literal["film", "bearing", "steel", "gasket", "paint", "monsoon"]
Unit = Literal["pc", "mm", "mL"]
RiskLevel = Literal["low", "medium", "high"]
SimSpeed = Literal[1, 5, 20]
OrderSource = Literal["manual", "agent"]
OrderStatus = Literal[
    "confirmed",
    "partial",
    "shipped",
    "received",
    "cancelRequested",
    "cancelled",
]
DecisionStatus = Literal[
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
ApprovalStatus = Literal["pending", "approved", "rejected", "stale", "used"]
ReviewActionKind = Literal["approve", "reject", "clarify", "hold", "submit", "wait"]
RunMode = Literal["scripted", "hybrid", "live"]


class StrictModel(BaseModel):
    """Base strict Pydantic v2 model rejecting unexpected fields while preserving camelCase."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True, str_strip_whitespace=False)


class PolicyModel(StrictModel):
    version: int = Field(ge=1)
    autoLimit: int = Field(ge=0)
    riseLimitPct: int = Field(ge=0, le=100)
    urgent: bool
    allowLate: bool


# ── Injection discriminated union ────────────────────────────────────


class DemandInjection(StrictModel):
    kind: Literal["demand"]
    target: int = Field(ge=1)


class WeatherInjection(StrictModel):
    kind: Literal["weather"]
    flood: bool


class QuoteInjection(StrictModel):
    kind: Literal["quote"]
    supplierId: str = Field(min_length=1)
    price: int = Field(ge=1)


class SupplierInjection(StrictModel):
    kind: Literal["supplier"]
    supplierId: str = Field(min_length=1)
    capacity: int = Field(ge=0)
    quality: int = Field(ge=0, le=100)
    approved: bool
    specValid: bool


class DelayInjection(StrictModel):
    kind: Literal["delay"]
    orderId: str = Field(min_length=1)
    minutes: int = Field(ge=1)


class ReceiptInjection(StrictModel):
    kind: Literal["receipt"]
    orderId: str = Field(min_length=1)
    quantity: int = Field(ge=1)


class StockInjection(StrictModel):
    kind: Literal["stock"]
    material: Material
    quantity: int = Field(ge=0)


class EvidenceInjection(StrictModel):
    kind: Literal["evidence"]
    confirmed: bool


Injection = Annotated[
    Union[
        DemandInjection,
        WeatherInjection,
        QuoteInjection,
        SupplierInjection,
        DelayInjection,
        ReceiptInjection,
        StockInjection,
        EvidenceInjection,
    ],
    Field(discriminator="kind"),
]


# ── Action discriminated union ───────────────────────────────────────


class PlayAction(StrictModel):
    type: Literal["play"]


class PauseAction(StrictModel):
    type: Literal["pause"]


class SpeedAction(StrictModel):
    type: Literal["speed"]
    speed: SimSpeed


class StepAction(StrictModel):
    type: Literal["step"]
    minutes: int = Field(ge=1, le=7200)


class StopAction(StrictModel):
    type: Literal["stop"]


class ResumeAction(StrictModel):
    type: Literal["resume"]


class GuidedAction(StrictModel):
    type: Literal["guided"]
    enabled: bool


class ResolveAction(StrictModel):
    type: Literal["resolve"]
    unit: Literal["L", "drum"]
    reason: str = Field(min_length=1)


class PolicyAction(StrictModel):
    type: Literal["policy"]
    policy: PolicyModel
    budget: int = Field(ge=0)


class InjectAction(StrictModel):
    type: Literal["inject"]
    event: Injection


class ManualOrderAction(StrictModel):
    type: Literal["manual"]
    supplierId: str = Field(min_length=1)
    packs: int = Field(ge=1)
    reason: str = Field(min_length=1)


class CancelOrderAction(StrictModel):
    type: Literal["cancel"]
    orderId: str = Field(min_length=1)
    reason: str = Field(min_length=1)


class ReviewAction(StrictModel):
    type: Literal["review"]
    decisionId: str = Field(min_length=1)
    revision: int = Field(ge=0)
    supplierId: str = Field(min_length=1)
    quoteHash: str = Field(min_length=1)
    action: ReviewActionKind
    reason: str


class BranchAction(StrictModel):
    type: Literal["branch"]
    sequence: int = Field(ge=1)


Action = Annotated[
    Union[
        PlayAction,
        PauseAction,
        SpeedAction,
        StepAction,
        StopAction,
        ResumeAction,
        GuidedAction,
        ResolveAction,
        PolicyAction,
        InjectAction,
        ManualOrderAction,
        CancelOrderAction,
        ReviewAction,
        BranchAction,
    ],
    Field(discriminator="type"),
]


# ── API Request Models ───────────────────────────────────────────────


class CommandRequest(StrictModel):
    commandId: str = Field(min_length=1, max_length=160)
    expectedVersion: int = Field(ge=0)
    action: Action


class CreateRunRequest(StrictModel):
    preset: Preset = "film"
    seed: int = Field(default=1005, ge=0)
    mode: RunMode = "scripted"
    guided: bool = True
    runId: str | None = Field(default=None, min_length=1, max_length=120)


class ForecastRequest(StrictModel):
    decisionId: str = Field(min_length=1, max_length=120)
    targetOverride: int | None = Field(default=None, ge=1)
    expectedVersion: int | None = Field(default=None, ge=0)


class AgentStopRequest(StrictModel):
    commandId: str = Field(min_length=1, max_length=160)


class AgentResumeRequest(StrictModel):
    commandId: str = Field(min_length=1, max_length=160)
    expectedVersion: int = Field(ge=0)


# ── API Response Models ──────────────────────────────────────────────


class ResultResponse(BaseModel):
    ok: bool
    message: str
    version: int = Field(ge=0)
    runId: str | None = None
    snapshotPath: str | None = None
    conflictReason: str | None = None

    model_config = ConfigDict(extra="allow")


class SessionRequest(StrictModel):
    role: Literal["buyer", "observer"] = "buyer"
    token: str | None = Field(default=None, max_length=256)
    actor: str | None = Field(default=None, min_length=1, max_length=80)


class SessionResponse(BaseModel):
    authenticated: bool
    role: Literal["buyer", "observer"]
    actor: str
    authRequired: bool


class HealthResponse(BaseModel):
    status: Literal["ok"]
    schemaVersion: int
    mode: str
    dialect: str
    serverWallTime: str


class ScenarioDescriptor(BaseModel):
    id: Preset
    name: str
    summary: str
    defaultSeed: int
    defaultTarget: int
    defaultBudget: int
    openingMaterials: dict[str, int | None]


class ModelDescriptor(BaseModel):
    id: str
    label: str
    role: str
    mode: str


class EventsPageResponse(BaseModel):
    events: list[dict[str, Any]]
    nextAfter: int
    snapshotVersion: int


class DecisionDetailResponse(BaseModel):
    decision: dict[str, Any]
    policy: dict[str, Any]
    evidence: list[dict[str, Any]]
    scores: list[dict[str, Any]]
    eligibility: dict[str, dict[str, Any]]
    approvals: list[dict[str, Any]]
    snapshotVersion: int
    stopEpoch: int
    stopped: bool
    evidenceWallTime: str


class DecisionAnalyzeResponse(BaseModel):
    runId: str
    decisionId: str
    material: str
    decisionRevision: int
    snapshotVersion: int
    stopEpoch: int
    outcome: Literal["auto", "review", "block", "monitor", "stopped"]
    eligibleCandidateIds: list[str]
    recommendedSupplierId: str | None = None
    stages: list[dict[str, Any]]
    advisory: dict[str, Any]


class AuditExportResponse(BaseModel):
    runId: str
    schemaVersion: int
    exportedAt: str
    snapshotVersion: int
    stopEpoch: int
    stopped: bool
    preset: str
    seed: int
    mode: str
    budget: int
    spent: int
    avoided: int
    overrides: int
    events: list[dict[str, Any]]
    commands: list[dict[str, Any]]
    orders: list[dict[str, Any]]
    approvals: list[dict[str, Any]]
    budgetReservations: list[dict[str, Any]]


class RunSummaryModel(StrictModel):
    id: str
    seed: int = Field(ge=0)
    preset: Preset
    target: int = Field(ge=1)
    guided: bool
    stopEpoch: int = Field(ge=0)
    stopped: bool
    budget: int = Field(ge=0)


class ClockModel(StrictModel):
    minute: int = Field(ge=0)
    paused: bool
    speed: SimSpeed


class InventoryLotModel(StrictModel):
    material: Material
    onHand: int | None = Field(default=None, ge=0)
    reserved: int = Field(ge=0)
    rawValue: int = Field(ge=0)
    rawUnit: str = Field(min_length=1)
    unit: Unit | None = None

    @model_validator(mode="after")
    def validate_unverified_pair(self) -> InventoryLotModel:
        if (self.unit is None) != (self.onHand is None):
            raise ValueError("Unverified quantities must remain null")
        return self


class WsEventMessage(BaseModel):
    type: Literal["event"]
    event: dict[str, Any]
    snapshotVersion: int


class WsHeartbeatMessage(BaseModel):
    type: Literal["heartbeat"]
    latestSequence: int
    snapshotVersion: int
