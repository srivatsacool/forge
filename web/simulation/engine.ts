import {
  bom,
  dayEnd,
  money,
  quantity,
  seed,
  slots,
  stock,
  time,
  SimulationSnapshot as SimulationSnapshotSchema,
  type Action,
  type Approval,
  type Injection,
  type Material,
  type Preset,
  type PurchaseOrder,
  type Result,
  type ScenarioEvent,
  type Shipment,
  type SimulationSnapshot,
} from "../../contracts";
import { opening } from "../../contracts/opening";
import { evaluateMaterialDecision, resolveSupplierRouteState } from "./scoring";
import { MANAGED_MATERIALS, type ManagedMaterial, type ShiftSummary } from "./types";

export function cloneSnapshot(snapshot: SimulationSnapshot): SimulationSnapshot {
  return structuredClone(snapshot);
}

export function freezeSnapshot<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const key of Object.keys(value)) {
    const child = (value as Record<string, unknown>)[key];
    freezeSnapshot(child);
  }
  return value;
}

function eventPriority(type: string): number {
  switch (type) {
    case "opening-event":
    case "cancel-confirm":
    case "evidence-expire":
    case "reassess":
      return 0;
    case "receipt":
      return 1;
    case "slot":
      return 2;
    case "shift-end":
      return 3;
    default:
      return 4;
  }
}

export function sortPendingEvents(pending: ScenarioEvent[]): ScenarioEvent[] {
  return [...pending].sort((a, b) => {
    if (a.simMinute !== b.simMinute) return a.simMinute - b.simMinute;
    const pa = eventPriority(a.type);
    const pb = eventPriority(b.type);
    if (pa !== pb) return pa - pb;
    if (a.sequence !== b.sequence) return a.sequence - b.sequence;
    return a.entityId.localeCompare(b.entityId);
  });
}

function nextSequence(snapshot: SimulationSnapshot): number {
  const maxEventSeq = snapshot.events.reduce(
    (max, e) => (e.sequence > max ? e.sequence : max),
    0,
  );
  return maxEventSeq + 1;
}

function nextPendingSequence(snapshot: SimulationSnapshot): number {
  const maxE = nextSequence(snapshot);
  const maxP = snapshot.pending.reduce(
    (max, e) => (e.sequence > max ? e.sequence : max),
    0,
  );
  return Math.max(maxE, maxP + 1);
}

export function appendEvent(
  snapshot: SimulationSnapshot,
  simMinute: number,
  type: string,
  entityId: string,
  message: string,
  extraPayload: Record<string, unknown> = {},
  correlationId?: string,
  onEvent?: (snapshotAfterEvent: SimulationSnapshot, event: ScenarioEvent) => void,
): ScenarioEvent {
  const event: ScenarioEvent = {
    runId: snapshot.run.id,
    sequence: nextSequence(snapshot),
    simMinute,
    type,
    entityId,
    correlationId: correlationId ?? `${snapshot.run.id}-${simMinute}`,
    payload: {
      message,
      ...(extraPayload as Record<string, never>),
    },
  };
  snapshot.events.push(event);
  onEvent?.(snapshot, event);
  return event;
}

function schedulePending(
  snapshot: SimulationSnapshot,
  simMinute: number,
  type: string,
  entityId: string,
  message: string,
  extraPayload: Record<string, unknown> = {},
): void {
  snapshot.pending.push({
    runId: snapshot.run.id,
    sequence: nextPendingSequence(snapshot),
    simMinute,
    type,
    entityId,
    correlationId: `${snapshot.run.id}-sched-${simMinute}`,
    payload: {
      message,
      ...(extraPayload as Record<string, never>),
    },
  });
  snapshot.pending = sortPendingEvents(snapshot.pending);
}

function markDecisionApprovalsStale(
  snapshot: SimulationSnapshot,
  decisionId: string,
): void {
  for (const approval of snapshot.approvals) {
    if (
      approval.decisionId === decisionId &&
      (approval.status === "pending" || approval.status === "approved")
    ) {
      approval.status = "stale";
    }
  }
}

export function markAllOpenApprovalsStale(snapshot: SimulationSnapshot): void {
  for (const approval of snapshot.approvals) {
    if (approval.status === "pending" || approval.status === "approved") {
      approval.status = "stale";
    }
  }
}

function hasActiveWaitTimer(
  snapshot: SimulationSnapshot,
  decisionId: string,
): boolean {
  return snapshot.pending.some(
    (p) =>
      p.type === "reassess" &&
      p.entityId === decisionId &&
      p.simMinute > snapshot.clock.minute,
  );
}

export function evaluateAllDecisions(
  snapshot: SimulationSnapshot,
  options: {
    logChanges?: boolean;
    preserveUserStatuses?: boolean;
    creditStartupAvoided?: boolean;
    forceMaterials?: ManagedMaterial[];
    onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void;
  } = {},
): { newlyTriggeredCheckpoint: boolean } {
  const {
    logChanges = true,
    preserveUserStatuses = true,
    creditStartupAvoided = false,
    forceMaterials = [],
    onEvent,
  } = options;

  let newlyTriggeredCheckpoint = false;
  const previousMap = new Map(snapshot.decisions.map((d) => [d.id, d]));
  const forcedSet = new Set<ManagedMaterial>(forceMaterials);

  // Initialize placeholder array in deterministic order so incremental updates
  // inside the loop are immediately reflected in snapshot.decisions on events.
  if (snapshot.decisions.length !== MANAGED_MATERIALS.length) {
    snapshot.decisions = MANAGED_MATERIALS.map(
      (mat) =>
        previousMap.get(mat) ?? {
          id: mat,
          material: mat,
          shortage: 0,
          neededBy: null,
          quotes: [],
          recommended: null,
          status: "monitor",
          reason: "Pending evaluation",
          revision: 0,
        },
    );
  }

  for (let idx = 0; idx < MANAGED_MATERIALS.length; idx += 1) {
    const material = MANAGED_MATERIALS[idx];
    const prev = previousMap.get(material);
    const evaluation = evaluateMaterialDecision(snapshot, material, prev, {
      forceTrigger: forcedSet.has(material),
    });
    let nextDecision = evaluation.decision;

    const activeWait =
      nextDecision.shortage !== null &&
      nextDecision.shortage > 0 &&
      hasActiveWaitTimer(snapshot, material);

    if (activeWait && prev?.status === "waiting") {
      // Wait lock prevents auto-execution or clearing until reassess timer expires.
      nextDecision = { ...nextDecision, status: "waiting" };
    } else if (
      preserveUserStatuses &&
      prev &&
      nextDecision.shortage !== null &&
      nextDecision.shortage > 0 &&
      (prev.status === "held" || prev.status === "rejected")
    ) {
      nextDecision = { ...nextDecision, status: prev.status };
    } else if (
      preserveUserStatuses &&
      prev &&
      prev.revision === nextDecision.revision &&
      prev.status === "ordered"
    ) {
      nextDecision = { ...nextDecision, status: prev.status };
    }

    if (nextDecision.shortage === 0) {
      snapshot.pending = snapshot.pending.filter(
        (p) => !(p.type === "reassess" && p.entityId === material),
      );
    }

    if (prev && prev.revision !== nextDecision.revision) {
      markDecisionApprovalsStale(snapshot, material);
    }

    if (creditStartupAvoided && evaluation.avoidedOrderValue > 0) {
      snapshot.avoided += evaluation.avoidedOrderValue;
    }

    snapshot.decisions[idx] = nextDecision;

    const becameActionable =
      nextDecision.status === "ready" ||
      nextDecision.status === "review" ||
      nextDecision.status === "clarify" ||
      nextDecision.status === "blocked";

    if (
      prev &&
      becameActionable &&
      (prev.status === "monitor" || prev.revision !== nextDecision.revision)
    ) {
      newlyTriggeredCheckpoint = true;
    }

    if (logChanges) {
      const changed =
        !prev ||
        prev.revision !== nextDecision.revision ||
        prev.status !== nextDecision.status;
      if (changed && (prev !== undefined || nextDecision.status !== "monitor")) {
        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "decision",
          material,
          nextDecision.reason,
          {
            status: nextDecision.status,
            revision: nextDecision.revision,
            recommended: nextDecision.recommended,
          },
          undefined,
          onEvent,
        );
      }
    }
  }

  return { newlyTriggeredCheckpoint };
}

function createOrderAndShipment(
  snapshot: SimulationSnapshot,
  params: {
    supplierId: string;
    material: Material;
    packs: number;
    total: number;
    eta: number;
    source: "manual" | "agent";
  },
): { order: PurchaseOrder; shipment: Shipment } {
  const line = bom[params.material];
  const orderNumber = snapshot.orders.length + 1;
  const orderId = `po-${snapshot.run.id}-${orderNumber}`;
  const quantityUnits = params.packs * line.packSize;

  const order: PurchaseOrder = {
    id: orderId,
    supplierId: params.supplierId,
    material: params.material,
    packs: params.packs,
    quantity: quantityUnits,
    received: 0,
    total: params.total,
    orderedAt: snapshot.clock.minute,
    eta: params.eta,
    source: params.source,
    status: "confirmed",
  };

  const shipment: Shipment = {
    id: `shipment-${orderId}`,
    orderId,
    eta: params.eta,
    quantity: quantityUnits,
    receivedAt: null,
  };

  snapshot.orders.push(order);
  snapshot.shipments.push(shipment);
  snapshot.spent += params.total;

  schedulePending(
    snapshot,
    params.eta,
    "receipt",
    shipment.id,
    `Inbound delivery ${orderId} (${quantity(params.material, quantityUnits)}) scheduled`,
    { orderId, shipmentId: shipment.id },
  );

  return { order, shipment };
}

export function autoSubmitEligibleDecisions(
  snapshot: SimulationSnapshot,
  onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void,
): void {
  if (snapshot.run.stopped || snapshot.run.guided) return;

  for (const decision of snapshot.decisions) {
    if (decision.status !== "ready" || !decision.recommended) continue;
    if (hasActiveWaitTimer(snapshot, decision.id)) continue;

    const quote = decision.quotes.find(
      (q) => q.supplierId === decision.recommended,
    );
    if (!quote || !quote.eligible || quote.review) continue;
    const supplier = snapshot.suppliers.find((s) => s.id === quote.supplierId);
    if (!supplier || !supplier.approved || !supplier.specValid) continue;
    if (quote.total > snapshot.run.budget - snapshot.spent) continue;

    const routeState = resolveSupplierRouteState(
      supplier,
      snapshot.routes,
      snapshot.evidence,
      snapshot.clock.minute,
    );
    if (routeState.effectiveRisk === "high") continue;
    const eta = snapshot.clock.minute + routeState.leadMinutes;
    if (decision.neededBy !== null && eta > decision.neededBy) continue;

    const approval: Approval = {
      id: `apr-${decision.id}-${snapshot.approvals.length + 1}`,
      decisionId: decision.id,
      revision: decision.revision,
      quoteHash: quote.hash,
      supplierId: supplier.id,
      total: quote.total,
      packs: quote.packs,
      unit: bom[decision.material].unit,
      actor: "agent",
      reason: "Autonomous policy-compliant purchase",
      expiresAt: snapshot.clock.minute + 30,
      stopEpoch: snapshot.run.stopEpoch,
      status: "used",
    };
    snapshot.approvals.push(approval);

    const { order } = createOrderAndShipment(snapshot, {
      supplierId: supplier.id,
      material: decision.material,
      packs: quote.packs,
      total: quote.total,
      eta,
      source: "agent",
    });

    decision.status = "ordered";
    decision.shortage = 0;
    decision.neededBy = null;
    decision.quotes = [];
    decision.recommended = null;
    decision.reason = `Covered by inbound order ${order.id} (arrives ${time(order.eta)})`;
    decision.revision += 1;
    appendEvent(
      snapshot,
      snapshot.clock.minute,
      "order",
      order.id,
      `Autonomous PO ${order.id} placed with ${supplier.name} for ${quantity(decision.material, order.quantity)} (${money(order.total)})`,
      { orderId: order.id, supplierId: supplier.id, total: order.total },
      undefined,
      onEvent,
    );
  }
}

function scheduleBaseFactoryPending(snap: SimulationSnapshot): void {
  for (const shipment of snap.shipments) {
    const order = snap.orders.find((o) => o.id === shipment.orderId);
    if (order && order.status !== "cancelled" && order.status !== "received") {
      schedulePending(
        snap,
        shipment.eta,
        "receipt",
        shipment.id,
        `Inbound delivery ${order.id} scheduled`,
        { orderId: order.id, shipmentId: shipment.id },
      );
    }
  }

  for (const ev of snap.evidence) {
    if (ev.id !== "history" && ev.expiresAt > snap.clock.minute) {
      schedulePending(
        snap,
        ev.expiresAt,
        "evidence-expire",
        ev.id,
        `Route evidence ${ev.id} expired`,
        { evidenceId: ev.id },
      );
    }
  }

  for (let i = 0; i < slots.length; i += 1) {
    const minute = slots[i];
    const day = Math.floor(i / seed.slotsPerShift) + 1;
    const slotInShift = (i % seed.slotsPerShift) + 1;
    schedulePending(
      snap,
      minute,
      "slot",
      `slot-${i + 1}`,
      `Day ${day} slot ${slotInShift}`,
      { slotIndex: i, day },
    );
    if (slotInShift === seed.slotsPerShift) {
      schedulePending(
        snap,
        dayEnd(day),
        "shift-end",
        `day-${day}`,
        `Day ${day} shift completed`,
        { day },
      );
    }
  }
}

export function initializeRun(
  preset: Preset = "film",
  runId = "run-1",
  seedNumber = seed.seed,
  guided = true,
  onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void,
): { snapshot: SimulationSnapshot; openingCheckpoints: SimulationSnapshot[] } {
  const base = opening(preset, runId, seedNumber, guided);
  const openingCheckpoints: SimulationSnapshot[] = [];

  // Record progressive opening snapshots for sequences 1..base.events.length
  // with full pending factory slots and strictly filtered evidence/routes up to that minute.
  for (let i = 1; i <= base.events.length; i += 1) {
    const partial = cloneSnapshot(base);
    const evSimMinute = base.events[i - 1].simMinute;
    partial.events = base.events.slice(0, i);
    partial.clock.minute = Math.max(0, evSimMinute);
    partial.evidence = base.evidence.filter((e) => e.minute <= evSimMinute);

    const presentIds = new Set(partial.evidence.map((e) => e.id));
    partial.routes = base.routes.map((r) => {
      const activeIds = r.evidenceIds.filter((id) => presentIds.has(id));
      if (r.supplierId === "flexora" && !presentIds.has("flood")) {
        const flex = base.suppliers.find((s) => s.id === "flexora");
        return {
          supplierId: r.supplierId,
          leadMinutes: flex?.leadMinutes ?? 1440,
          blocked: false,
          evidenceIds: activeIds,
        };
      }
      return {
        ...r,
        evidenceIds: activeIds,
      };
    });

    scheduleBaseFactoryPending(partial);

    // Schedule any later opening bulletins/events so branching from an early seq replays them.
    for (const futureEv of base.events.slice(i)) {
      if (futureEv.simMinute > evSimMinute) {
        schedulePending(
          partial,
          futureEv.simMinute,
          "opening-event",
          futureEv.entityId,
          String(futureEv.payload.message ?? futureEv.type),
          {
            originalType: futureEv.type,
            originalEntityId: futureEv.entityId,
          },
        );
      }
    }

    evaluateAllDecisions(partial, {
      logChanges: false,
      preserveUserStatuses: false,
      creditStartupAvoided: false,
    });
    partial.version = 1;
    openingCheckpoints.push(partial);
  }

  const snap = cloneSnapshot(base);
  snap.version = 1;
  scheduleBaseFactoryPending(snap);

  evaluateAllDecisions(snap, {
    logChanges: true,
    preserveUserStatuses: false,
    creditStartupAvoided: true,
    onEvent,
  });

  if (!guided) {
    autoSubmitEligibleDecisions(snap, onEvent);
  }

  return {
    snapshot: SimulationSnapshotSchema.parse(snap),
    openingCheckpoints,
  };
}

function receiveOrderQuantity(
  snapshot: SimulationSnapshot,
  order: PurchaseOrder,
  qtyToReceive: number,
  minute: number,
  onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void,
  injected = false,
): number {
  const remaining = Math.max(0, order.quantity - order.received);
  const actual = Math.min(remaining, Math.max(0, qtyToReceive));
  if (actual <= 0) return 0;

  const lot = snapshot.inventory[order.material];
  if (lot.onHand !== null) {
    lot.onHand += actual;
  }
  order.received += actual;
  order.status = order.received >= order.quantity ? "received" : "partial";

  const shipment = snapshot.shipments.find((s) => s.orderId === order.id);
  if (shipment && order.status === "received") {
    shipment.receivedAt = minute;
  }

  if (order.status === "received") {
    snapshot.pending = snapshot.pending.filter(
      (p) => !(p.type === "receipt" && p.payload.orderId === order.id),
    );
  }

  const supplierName =
    snapshot.suppliers.find((s) => s.id === order.supplierId)?.name ??
    order.supplierId;
  appendEvent(
    snapshot,
    minute,
    "receipt",
    order.id,
    `Received ${quantity(order.material, actual)} from ${supplierName} (${order.id})`,
    {
      orderId: order.id,
      material: order.material,
      quantity: actual,
      status: order.status,
      injected,
    },
    undefined,
    onEvent,
  );

  return actual;
}

function processSlot(
  snapshot: SimulationSnapshot,
  slotIndex: number,
  minute: number,
  onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void,
): void {
  const dayIndex = Math.floor(slotIndex / seed.slotsPerShift);
  const assemblyMaterials = seed.bom
    .map((b) => b.id)
    .filter((id) => id !== "film");

  if (snapshot.production.assembled < snapshot.run.target) {
    const missing: Material[] = [];
    for (const mat of assemblyMaterials) {
      const lot = snapshot.inventory[mat];
      const available =
        lot.onHand === null ? null : Math.max(0, lot.onHand - lot.reserved);
      if (available === null || available < bom[mat].perPump) {
        missing.push(mat);
      }
    }

    if (missing.length === 0) {
      for (const mat of assemblyMaterials) {
        const lot = snapshot.inventory[mat];
        lot.onHand = lot.onHand! - bom[mat].perPump;
      }
      snapshot.production.assembled += 1;
    } else {
      snapshot.production.idleSlots += 1;
      const missingKey = missing.join(",");
      const lastBlock = [...snapshot.events]
        .reverse()
        .find((e) => e.type === "blocked");
      const alreadyLogged =
        lastBlock !== undefined &&
        lastBlock.payload.assembledAtBlock === snapshot.production.assembled &&
        lastBlock.payload.missingKey === missingKey;
      if (!alreadyLogged) {
        appendEvent(
          snapshot,
          minute,
          "blocked",
          missing[0],
          `Assembly stalled: ${missing.map((m) => bom[m].name).join(", ")} unavailable`,
          {
            missing,
            missingKey,
            assembledAtBlock: snapshot.production.assembled,
          },
          undefined,
          onEvent,
        );
      }
    }
  }

  if (snapshot.production.shipped < snapshot.production.assembled) {
    const filmLot = snapshot.inventory.film;
    const filmAvailable =
      filmLot.onHand === null
        ? null
        : Math.max(0, filmLot.onHand - filmLot.reserved);
    if (filmAvailable !== null && filmAvailable >= bom.film.perPump) {
      filmLot.onHand = filmLot.onHand! - bom.film.perPump;
      snapshot.production.shipped += 1;
      snapshot.production.dailyShipped[dayIndex] += 1;
    } else {
      snapshot.production.packingMisses += 1;
      const lastMiss = [...snapshot.events]
        .reverse()
        .find((e) => e.type === "packing-miss");
      const alreadyLogged =
        lastMiss !== undefined &&
        lastMiss.payload.shippedAtMiss === snapshot.production.shipped &&
        lastMiss.payload.filmAtMiss === snapshot.inventory.film.onHand;
      if (!alreadyLogged) {
        appendEvent(
          snapshot,
          minute,
          "packing-miss",
          "film",
          "Packing stalled: packaging film depleted; WIP queuing",
          {
            wip: snapshot.production.assembled - snapshot.production.shipped,
            shippedAtMiss: snapshot.production.shipped,
            filmAtMiss: snapshot.inventory.film.onHand,
          },
          undefined,
          onEvent,
        );
      }
    }
  }
}

export function advanceClock(
  snapshot: SimulationSnapshot,
  deltaMinutes: number,
  options: {
    pauseOnGuidedCheckpoint?: boolean;
    onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void;
  } = {},
): { pausedForCheckpoint: boolean } {
  const { pauseOnGuidedCheckpoint = false, onEvent } = options;
  const maxMinute = dayEnd(seed.days);
  const targetMinute = Math.min(maxMinute, snapshot.clock.minute + deltaMinutes);

  if (targetMinute <= snapshot.clock.minute) {
    return { pausedForCheckpoint: false };
  }

  let pausedForCheckpoint = false;

  while (true) {
    const next = snapshot.pending[0];
    if (!next || next.simMinute > targetMinute) {
      break;
    }

    snapshot.pending.shift();
    snapshot.clock.minute = Math.max(snapshot.clock.minute, next.simMinute);

    if (next.type === "opening-event") {
      const originalType = String(next.payload.originalType ?? "bulletin");
      const originalEntity = String(next.payload.originalEntityId ?? next.entityId);
      if (originalType === "bulletin" && originalEntity === "flexora") {
        const route = snapshot.routes.find((r) => r.supplierId === "flexora");
        if (route) {
          route.blocked = true;
          route.leadMinutes = seed.floodLeadMinutes;
          if (!route.evidenceIds.includes("flood")) route.evidenceIds.push("flood");
          if (!route.evidenceIds.includes("history")) route.evidenceIds.push("history");
        }
        if (!snapshot.evidence.some((e) => e.id === "flood")) {
          snapshot.evidence.push({
            id: "flood",
            source: "Simulated bulletin",
            summary: "The east crossing is closed to freight.",
            minute: 4,
            expiresAt: 1444,
            mode: "scripted",
            observedAt: null,
            confirmed: true,
          });
          schedulePending(
            snapshot,
            1444,
            "evidence-expire",
            "flood",
            "Route evidence flood expired",
            { evidenceId: "flood" },
          );
        }
      }
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        originalType,
        originalEntity,
        String(next.payload.message ?? originalType),
        {},
        undefined,
        onEvent,
      );
      const evalRes = evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      if (
        pauseOnGuidedCheckpoint &&
        snapshot.run.guided &&
        evalRes.newlyTriggeredCheckpoint
      ) {
        snapshot.clock.paused = true;
        pausedForCheckpoint = true;
        break;
      }
    } else if (next.type === "evidence-expire") {
      const evId = String(next.payload.evidenceId ?? next.entityId);
      snapshot.evidence = snapshot.evidence.filter((e) => e.id !== evId);
      for (const route of snapshot.routes) {
        route.evidenceIds = route.evidenceIds.filter((id) => id !== evId);
        const supplier = snapshot.suppliers.find((s) => s.id === route.supplierId);
        if (supplier) {
          const st = resolveSupplierRouteState(
            supplier,
            snapshot.routes,
            snapshot.evidence,
            snapshot.clock.minute,
          );
          if (!st.blocked) {
            route.blocked = false;
            route.leadMinutes = supplier.leadMinutes;
          }
        }
      }
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "evidence-expire",
        evId,
        `Route evidence ${evId} expired; routes refreshed`,
        { evidenceId: evId },
        undefined,
        onEvent,
      );
      const evalRes = evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      if (
        pauseOnGuidedCheckpoint &&
        snapshot.run.guided &&
        evalRes.newlyTriggeredCheckpoint
      ) {
        snapshot.clock.paused = true;
        pausedForCheckpoint = true;
        break;
      }
    } else if (next.type === "cancel-confirm") {
      const orderId = String(next.payload.orderId ?? next.entityId);
      const order = snapshot.orders.find((o) => o.id === orderId);
      if (order && order.status === "cancelRequested") {
        order.status = "cancelled";
        const remainingQty = Math.max(0, order.quantity - order.received);
        const refund =
          order.orderedAt >= 0
            ? Math.floor((order.total * remainingQty) / order.quantity)
            : 0;
        snapshot.spent = Math.max(0, snapshot.spent - refund);
        snapshot.pending = snapshot.pending.filter(
          (p) => !(p.type === "receipt" && p.payload.orderId === order.id),
        );
        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "cancelled",
          order.id,
          `Supplier confirmed cancellation of ${order.id}; released ${money(refund)}`,
          { orderId: order.id, refund },
          undefined,
          onEvent,
        );
        const evalRes = evaluateAllDecisions(snapshot, {
          logChanges: true,
          preserveUserStatuses: true,
          onEvent,
        });
        autoSubmitEligibleDecisions(snapshot, onEvent);
        if (
          pauseOnGuidedCheckpoint &&
          snapshot.run.guided &&
          evalRes.newlyTriggeredCheckpoint
        ) {
          snapshot.clock.paused = true;
          pausedForCheckpoint = true;
          break;
        }
      }
    } else if (next.type === "reassess") {
      const decisionId = next.entityId as ManagedMaterial;
      const decision = snapshot.decisions.find((d) => d.id === decisionId);
      if (decision && decision.status === "waiting") {
        decision.status = "review";
      }
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "reassess",
        decisionId,
        `Scheduled reassessment triggered for ${bom[decisionId]?.name ?? decisionId}`,
        { decisionId },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });
      if (pauseOnGuidedCheckpoint && snapshot.run.guided) {
        snapshot.clock.paused = true;
        pausedForCheckpoint = true;
        break;
      }
      autoSubmitEligibleDecisions(snapshot, onEvent);
    } else if (next.type === "receipt") {
      const orderId = String(next.payload.orderId ?? "");
      const order = snapshot.orders.find((o) => o.id === orderId);
      if (
        order &&
        order.status !== "cancelled" &&
        order.status !== "cancelRequested" &&
        order.status !== "received"
      ) {
        receiveOrderQuantity(
          snapshot,
          order,
          order.quantity - order.received,
          snapshot.clock.minute,
          onEvent,
        );
        evaluateAllDecisions(snapshot, {
          logChanges: true,
          preserveUserStatuses: true,
          onEvent,
        });
        autoSubmitEligibleDecisions(snapshot, onEvent);
      }
    } else if (next.type === "slot") {
      const slotIndex = Number(next.payload.slotIndex);
      processSlot(snapshot, slotIndex, snapshot.clock.minute, onEvent);
      const evalRes = evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      if (
        pauseOnGuidedCheckpoint &&
        snapshot.run.guided &&
        evalRes.newlyTriggeredCheckpoint
      ) {
        snapshot.clock.paused = true;
        pausedForCheckpoint = true;
        break;
      }
    } else if (next.type === "shift-end") {
      const day = Number(next.payload.day ?? 1);
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "shift-end",
        `day-${day}`,
        `Day ${day} shift closed (${snapshot.production.shipped}/${snapshot.run.target} shipped)`,
        {
          day,
          shipped: snapshot.production.shipped,
          dailyShipped: snapshot.production.dailyShipped[day - 1],
        },
        undefined,
        onEvent,
      );
    }
  }

  if (!pausedForCheckpoint) {
    const advancedQuietly = targetMinute > snapshot.clock.minute;
    snapshot.clock.minute = targetMinute;
    if (snapshot.clock.minute >= maxMinute) {
      snapshot.clock.paused = true;
    }
    if (advancedQuietly) {
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
    }
  }

  return { pausedForCheckpoint };
}

function applyInjection(
  snapshot: SimulationSnapshot,
  injection: Injection,
  onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void,
): { ok: boolean; message: string } {
  switch (injection.kind) {
    case "demand": {
      snapshot.run.target = injection.target;
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "inject",
        "factory",
        `Demand target updated to ${injection.target} pumps`,
        { kind: "demand", target: injection.target },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return { ok: true, message: `Target updated to ${injection.target}` };
    }
    case "weather": {
      const flexora = snapshot.suppliers.find((s) => s.id === "flexora");
      const route = snapshot.routes.find((r) => r.supplierId === "flexora");
      if (route && flexora) {
        route.blocked = injection.flood;
        route.leadMinutes = injection.flood
          ? seed.floodLeadMinutes
          : flexora.leadMinutes;
        if (injection.flood) {
          if (!route.evidenceIds.includes("flood")) {
            route.evidenceIds.push("flood");
          }
          const expiresAt = snapshot.clock.minute + 1440;
          const existing = snapshot.evidence.find((e) => e.id === "flood");
          if (existing) {
            existing.confirmed = true;
            existing.minute = snapshot.clock.minute;
            existing.expiresAt = expiresAt;
          } else {
            snapshot.evidence.push({
              id: "flood",
              source: "Simulated bulletin",
              summary: "The east crossing is closed to freight.",
              minute: snapshot.clock.minute,
              expiresAt,
              mode: "scripted",
              observedAt: null,
              confirmed: true,
            });
          }
          snapshot.pending = snapshot.pending.filter(
            (p) => !(p.type === "evidence-expire" && p.entityId === "flood"),
          );
          schedulePending(
            snapshot,
            expiresAt,
            "evidence-expire",
            "flood",
            "Route evidence flood expired",
            { evidenceId: "flood" },
          );
        } else {
          route.evidenceIds = route.evidenceIds.filter((id) => id !== "flood");
          snapshot.evidence = snapshot.evidence.filter((e) => e.id !== "flood");
          snapshot.pending = snapshot.pending.filter(
            (p) => !(p.type === "evidence-expire" && p.entityId === "flood"),
          );
        }
      }
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "inject",
        "flexora",
        injection.flood
          ? "Weather update: east crossing flooded"
          : "Weather cleared: east crossing reopened",
        { kind: "weather", flood: injection.flood },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return {
        ok: true,
        message: injection.flood ? "Flood applied" : "Flood cleared",
      };
    }
    case "quote": {
      const supplier = snapshot.suppliers.find(
        (s) => s.id === injection.supplierId,
      );
      if (!supplier) {
        return { ok: false, message: `Unknown supplier: ${injection.supplierId}` };
      }
      supplier.price = injection.price;
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "inject",
        supplier.id,
        `${supplier.name} quote updated to ${money(injection.price)}`,
        { kind: "quote", supplierId: supplier.id, price: injection.price },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return { ok: true, message: `Quote updated for ${supplier.name}` };
    }
    case "supplier": {
      const supplier = snapshot.suppliers.find(
        (s) => s.id === injection.supplierId,
      );
      if (!supplier) {
        return { ok: false, message: `Unknown supplier: ${injection.supplierId}` };
      }
      supplier.capacity = injection.capacity;
      supplier.quality = injection.quality;
      supplier.approved = injection.approved;
      supplier.specValid = injection.specValid;
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "inject",
        supplier.id,
        `${supplier.name} capability updated (cap ${injection.capacity}, qual ${injection.quality}%)`,
        {
          kind: "supplier",
          supplierId: supplier.id,
          capacity: injection.capacity,
          quality: injection.quality,
          approved: injection.approved,
          specValid: injection.specValid,
        },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return { ok: true, message: `Supplier ${supplier.name} updated` };
    }
    case "delay": {
      const order = snapshot.orders.find((o) => o.id === injection.orderId);
      if (!order) {
        return { ok: false, message: `Unknown order: ${injection.orderId}` };
      }
      if (
        order.status === "cancelled" ||
        order.status === "cancelRequested" ||
        order.status === "received"
      ) {
        return {
          ok: false,
          message: `Cannot delay ${order.id} in status ${order.status}`,
        };
      }
      order.eta += injection.minutes;
      for (const shipment of snapshot.shipments) {
        if (shipment.orderId === order.id && shipment.receivedAt === null) {
          shipment.eta = order.eta;
        }
      }
      for (const pending of snapshot.pending) {
        if (pending.type === "receipt" && pending.payload.orderId === order.id) {
          pending.simMinute = order.eta;
        }
      }
      snapshot.pending = sortPendingEvents(snapshot.pending);
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "delay",
        order.id,
        `Order ${order.id} delayed by ${injection.minutes} min (new ETA ${time(order.eta)})`,
        { kind: "delay", orderId: order.id, minutes: injection.minutes, eta: order.eta },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return { ok: true, message: `Order ${order.id} delayed to ${time(order.eta)}` };
    }
    case "receipt": {
      const order = snapshot.orders.find((o) => o.id === injection.orderId);
      if (!order) {
        return { ok: false, message: `Unknown order: ${injection.orderId}` };
      }
      if (
        order.status === "cancelled" ||
        order.status === "cancelRequested" ||
        order.status === "received"
      ) {
        return {
          ok: false,
          message: `Cannot receive ${order.id} in status ${order.status}`,
        };
      }
      const remaining = Math.max(0, order.quantity - order.received);
      if (remaining === 0) {
        return { ok: false, message: `No remaining quantity on ${order.id}` };
      }
      if (injection.quantity > remaining) {
        return {
          ok: false,
          message: `Receipt quantity (${quantity(order.material, injection.quantity)}) exceeds remaining order quantity (${quantity(order.material, remaining)})`,
        };
      }
      const received = receiveOrderQuantity(
        snapshot,
        order,
        injection.quantity,
        snapshot.clock.minute,
        onEvent,
        true,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return {
        ok: true,
        message: `Received ${quantity(order.material, received)} for ${order.id}`,
      };
    }
    case "stock": {
      const lot = snapshot.inventory[injection.material];
      if (lot.onHand === null || lot.unit === null) {
        return {
          ok: false,
          message: `Cannot inject stock for ${bom[injection.material].name} while unit is unverified; resolve unit first`,
        };
      }
      lot.onHand = injection.quantity;
      lot.unit = bom[injection.material].unit;
      lot.rawValue = injection.quantity;
      lot.rawUnit = bom[injection.material].unit;
      const stockDec = snapshot.decisions.find(
        (d) => d.id === injection.material,
      );
      if (
        stockDec &&
        stockDec.status !== "held" &&
        stockDec.status !== "rejected" &&
        stockDec.status !== "waiting"
      ) {
        stockDec.status = "monitor";
      }
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "inject",
        injection.material,
        `Stock count adjusted for ${bom[injection.material].name}: ${quantity(injection.material, injection.quantity)}`,
        {
          kind: "stock",
          material: injection.material,
          quantity: injection.quantity,
        },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return {
        ok: true,
        message: `${bom[injection.material].name} stock set to ${quantity(injection.material, injection.quantity)}`,
      };
    }
    case "evidence": {
      let updated = false;
      for (const ev of snapshot.evidence) {
        if (ev.id === "flood") {
          ev.confirmed = injection.confirmed;
          updated = true;
        }
      }
      if (!updated) {
        const expiresAt = snapshot.clock.minute + 1440;
        snapshot.evidence.push({
          id: "flood",
          source: "Simulated bulletin",
          summary: "The east crossing is closed to freight.",
          minute: snapshot.clock.minute,
          expiresAt,
          mode: "scripted",
          observedAt: null,
          confirmed: injection.confirmed,
        });
        const route = snapshot.routes.find((r) => r.supplierId === "flexora");
        if (route && !route.evidenceIds.includes("flood")) {
          route.evidenceIds.push("flood");
        }
      }
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "inject",
        "flood",
        injection.confirmed
          ? "Route flood evidence confirmed"
          : "Route flood evidence marked unconfirmed (uncertain)",
        { kind: "evidence", confirmed: injection.confirmed },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      return {
        ok: true,
        message: injection.confirmed
          ? "Evidence confirmed"
          : "Evidence marked uncertain",
      };
    }
  }
}

export function applyAction(
  snapshot: SimulationSnapshot,
  action: Action,
  onEvent?: (snap: SimulationSnapshot, event: ScenarioEvent) => void,
): Result {
  switch (action.type) {
    case "play": {
      snapshot.clock.paused = false;
      snapshot.version += 1;
      return { ok: true, version: snapshot.version, message: "Simulation running" };
    }
    case "pause": {
      snapshot.clock.paused = true;
      snapshot.version += 1;
      return { ok: true, version: snapshot.version, message: "Simulation paused" };
    }
    case "speed": {
      snapshot.clock.speed = action.speed;
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Speed set to ${action.speed}×`,
      };
    }
    case "step": {
      advanceClock(snapshot, action.minutes, {
        pauseOnGuidedCheckpoint: false,
        onEvent,
      });
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Advanced to ${time(snapshot.clock.minute)}`,
      };
    }
    case "stop": {
      snapshot.run.stopped = true;
      snapshot.run.stopEpoch += 1;
      markAllOpenApprovalsStale(snapshot);
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "stop",
        "agent",
        `Purchasing agent stopped (epoch ${snapshot.run.stopEpoch}); open approvals disarmed`,
        { stopEpoch: snapshot.run.stopEpoch },
        undefined,
        onEvent,
      );
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Agent stopped at epoch ${snapshot.run.stopEpoch}`,
      };
    }
    case "resume": {
      snapshot.run.stopped = false;
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "resume",
        "agent",
        "Purchasing agent resumed; re-evaluating open decisions",
        { stopEpoch: snapshot.run.stopEpoch },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: "Purchasing agent resumed",
      };
    }
    case "guided": {
      snapshot.run.guided = action.enabled;
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "mode",
        "agent",
        action.enabled
          ? "Switched to guided inspection mode"
          : "Switched to autonomous simulation mode",
        { guided: action.enabled },
        undefined,
        onEvent,
      );
      if (!action.enabled) {
        autoSubmitEligibleDecisions(snapshot, onEvent);
      }
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: action.enabled ? "Guided mode enabled" : "Autonomous mode enabled",
      };
    }
    case "resolve": {
      const lot = snapshot.inventory.paint;
      if (lot.onHand !== null || lot.unit !== null) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Paint unit is already verified; repeat resolution blocked",
        };
      }
      const cleanReason = action.reason.trim();
      if (cleanReason.length === 0) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Verification reason is required",
        };
      }
      const converted =
        action.unit === "L"
          ? lot.rawValue * 1000
          : lot.rawValue * bom.paint.packSize;
      lot.onHand = converted;
      lot.unit = "mL";
      // Preserve original rawUnit ("units") while recording unit resolution evidence.
      snapshot.evidence = snapshot.evidence.filter((e) => e.id !== "paint-resolve");
      snapshot.evidence.push({
        id: "paint-resolve",
        source: "Buyer verification",
        summary: `Resolved ${lot.rawValue} ${lot.rawUnit} as ${action.unit}: ${cleanReason}`,
        minute: snapshot.clock.minute,
        expiresAt: dayEnd(seed.days),
        mode: "scripted",
        observedAt: null,
        confirmed: true,
      });
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "resolve",
        "paint",
        `Paint verified as ${lot.rawValue} ${action.unit} (${quantity("paint", converted)}): ${cleanReason}`,
        {
          unit: action.unit,
          rawUnit: lot.rawUnit,
          onHand: converted,
          reason: cleanReason,
          evidenceId: "paint-resolve",
        },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        forceMaterials: ["paint"],
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Paint resolved to ${quantity("paint", converted)}`,
      };
    }
    case "policy": {
      if (action.budget < snapshot.spent) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Policy budget (${money(action.budget)}) cannot be below already committed spend (${money(snapshot.spent)})`,
        };
      }
      const nextPolicy = {
        ...action.policy,
        version: Math.max(action.policy.version, snapshot.policy.version + 1),
      };
      snapshot.policy = nextPolicy;
      snapshot.run.budget = action.budget;
      markAllOpenApprovalsStale(snapshot);
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "policy",
        "policy",
        `Policy v${nextPolicy.version} updated (auto limit ${money(nextPolicy.autoLimit)}, budget ${money(action.budget)})`,
        { policy: nextPolicy, budget: action.budget },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: true,
        onEvent,
      });
      autoSubmitEligibleDecisions(snapshot, onEvent);
      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: "Policy and budget updated",
      };
    }
    case "inject": {
      const res = applyInjection(snapshot, action.event, onEvent);
      if (!res.ok) {
        return { ok: false, version: snapshot.version, message: res.message };
      }
      snapshot.version += 1;
      return { ok: true, version: snapshot.version, message: res.message };
    }
    case "manual": {
      if (snapshot.run.stopped) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Purchasing agent is stopped; resume before placing orders",
        };
      }
      if (action.reason.trim().length === 0) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Manual order reason is required",
        };
      }

      const supplier = snapshot.suppliers.find(
        (s) => s.id === action.supplierId,
      );
      if (!supplier) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Unknown supplier: ${action.supplierId}`,
        };
      }
      if (!supplier.approved || !supplier.specValid) {
        return {
          ok: false,
          version: snapshot.version,
          message: `${supplier.name} is not eligible for purchase`,
        };
      }
      const lot = snapshot.inventory[supplier.material];
      if (lot.onHand === null || lot.unit === null) {
        return {
          ok: false,
          version: snapshot.version,
          message: `${bom[supplier.material].name} unit is unverified; verify before ordering`,
        };
      }
      if (action.packs < supplier.moq || action.packs > supplier.capacity) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Packs ${action.packs} outside MOQ (${supplier.moq}) / capacity (${supplier.capacity})`,
        };
      }

      const routeState = resolveSupplierRouteState(
        supplier,
        snapshot.routes,
        snapshot.evidence,
        snapshot.clock.minute,
      );
      if (routeState.effectiveRisk === "high") {
        return {
          ok: false,
          version: snapshot.version,
          message: `${supplier.name} has confirmed high-risk route; order blocked`,
        };
      }

      const metrics = stock(snapshot, supplier.material);
      const qtyNeeded = Math.max(metrics.shortage ?? 0, metrics.gap ?? 0);
      if (qtyNeeded === 0) {
        return {
          ok: false,
          version: snapshot.version,
          message: `${bom[supplier.material].name} demand is already covered; duplicate manual order blocked`,
        };
      }

      const neededPacks = Math.max(
        supplier.moq,
        Math.ceil(qtyNeeded / bom[supplier.material].packSize),
      );
      if (action.packs > neededPacks) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Manual order (${action.packs} packs) exceeds remaining net demand (${neededPacks} packs)`,
        };
      }

      const eta = snapshot.clock.minute + routeState.leadMinutes;
      const isLate = metrics.neededBy !== null && eta > metrics.neededBy;
      if (isLate && !snapshot.policy.allowLate) {
        return {
          ok: false,
          version: snapshot.version,
          message: `${supplier.name} arrives after needed time and late exceptions are disabled`,
        };
      }

      const total = action.packs * supplier.price;
      const availableBudget = snapshot.run.budget - snapshot.spent;
      if (total > availableBudget) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Manual order ${money(total)} exceeds available budget ${money(availableBudget)}`,
        };
      }

      const prevDecision = snapshot.decisions.find(
        (d) => d.id === supplier.material,
      );
      const openApproval = snapshot.approvals.find(
        (a) =>
          a.decisionId === supplier.material &&
          (a.status === "pending" || a.status === "approved"),
      );
      const prevRecommendedQuote = prevDecision?.quotes.find(
        (q) => q.supplierId === prevDecision.recommended,
      );

      const { order } = createOrderAndShipment(snapshot, {
        supplierId: supplier.id,
        material: supplier.material,
        packs: action.packs,
        total,
        eta,
        source: "manual",
      });

      if (
        isLate ||
        (prevDecision &&
          prevDecision.recommended &&
          prevDecision.recommended !== supplier.id)
      ) {
        snapshot.overrides += 1;
      }

      snapshot.pending = snapshot.pending.filter(
        (p) => !(p.type === "reassess" && p.entityId === supplier.material),
      );

      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "manual",
        order.id,
        `Manual PO ${order.id} placed with ${supplier.name} for ${quantity(supplier.material, order.quantity)} (${money(total)}): ${action.reason}`,
        {
          orderId: order.id,
          supplierId: supplier.id,
          material: supplier.material,
          packs: order.packs,
          total,
          reason: action.reason,
          lateException: isLate,
        },
        undefined,
        onEvent,
      );

      evaluateAllDecisions(snapshot, {
        logChanges: true,
        preserveUserStatuses: false,
        onEvent,
      });

      const afterDecision = snapshot.decisions.find(
        (d) => d.id === supplier.material,
      );
      if (
        afterDecision &&
        (afterDecision.shortage === 0 || openApproval) &&
        prevRecommendedQuote
      ) {
        markDecisionApprovalsStale(snapshot, supplier.material);
        if (afterDecision.shortage === 0) {
          snapshot.avoided += prevRecommendedQuote.total;
          appendEvent(
            snapshot,
            snapshot.clock.minute,
            "duplicate-suppressed",
            supplier.material,
            `Manual order ${order.id} covered ${bom[supplier.material].name}; suppressed duplicate automated proposal (${money(prevRecommendedQuote.total)})`,
            {
              orderId: order.id,
              avoided: prevRecommendedQuote.total,
            },
            undefined,
            onEvent,
          );
        }
      }

      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Manual order ${order.id} confirmed`,
      };
    }
    case "cancel": {
      const order = snapshot.orders.find((o) => o.id === action.orderId);
      if (!order) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Order ${action.orderId} not found`,
        };
      }
      if (order.status === "cancelled" || order.status === "cancelRequested") {
        return {
          ok: false,
          version: snapshot.version,
          message: `Order ${order.id} already ${order.status}`,
        };
      }
      if (order.status === "received" || order.status === "shipped") {
        return {
          ok: false,
          version: snapshot.version,
          message: `Order ${order.id} is ${order.status} and requires return handling`,
        };
      }

      order.status = "cancelRequested";
      const confirmAt = Math.min(
        snapshot.clock.minute + 15,
        Math.max(snapshot.clock.minute + 1, order.eta - 1),
      );
      schedulePending(
        snapshot,
        confirmAt,
        "cancel-confirm",
        order.id,
        `Supplier cancellation confirmation for ${order.id}`,
        { orderId: order.id },
      );

      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "cancelRequested",
        order.id,
        `Cancellation requested for ${order.id}: ${action.reason}`,
        { orderId: order.id, reason: action.reason, confirmAt },
        undefined,
        onEvent,
      );

      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Cancellation requested for ${order.id}`,
      };
    }
    case "review": {
      const decision = snapshot.decisions.find(
        (d) => d.id === action.decisionId,
      );
      if (!decision) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Decision ${action.decisionId} not found`,
        };
      }
      if (decision.revision !== action.revision) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Stale decision revision ${action.revision} (current ${decision.revision})`,
        };
      }

      if (action.action === "hold") {
        if (decision.status === "ordered") {
          return {
            ok: false,
            version: snapshot.version,
            message: "Cannot hold an already ordered decision",
          };
        }
        markDecisionApprovalsStale(snapshot, decision.id);
        snapshot.pending = snapshot.pending.filter(
          (p) => !(p.type === "reassess" && p.entityId === decision.id),
        );
        decision.status = "held";
        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "hold",
          decision.id,
          `Order held for ${bom[decision.material].name}: ${action.reason || "Buyer hold"}`,
          { decisionId: decision.id, reason: action.reason },
          undefined,
          onEvent,
        );
        snapshot.version += 1;
        return {
          ok: true,
          version: snapshot.version,
          message: `${bom[decision.material].name} held`,
        };
      }

      if (action.action === "clarify") {
        markDecisionApprovalsStale(snapshot, decision.id);
        snapshot.pending = snapshot.pending.filter(
          (p) => !(p.type === "reassess" && p.entityId === decision.id),
        );
        decision.status = "clarify";
        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "clarify",
          decision.id,
          `Clarification requested for ${bom[decision.material].name}: ${action.reason || "Verification requested"}`,
          { decisionId: decision.id, reason: action.reason },
          undefined,
          onEvent,
        );
        snapshot.version += 1;
        return {
          ok: true,
          version: snapshot.version,
          message: `Clarification requested for ${decision.id}`,
        };
      }

      if (action.action === "wait") {
        markDecisionApprovalsStale(snapshot, decision.id);
        decision.status = "waiting";
        const reassessAt = Math.min(
          dayEnd(seed.days),
          snapshot.clock.minute + 1440,
        );
        snapshot.pending = snapshot.pending.filter(
          (p) => !(p.type === "reassess" && p.entityId === decision.id),
        );
        schedulePending(
          snapshot,
          reassessAt,
          "reassess",
          decision.id,
          `Reassess ${bom[decision.material].name} after 24h wait`,
          { decisionId: decision.id },
        );
        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "wait",
          decision.id,
          `Waiting 24h before reordering ${bom[decision.material].name} (reassess ${time(reassessAt)})`,
          { decisionId: decision.id, reassessAt, reason: action.reason },
          undefined,
          onEvent,
        );
        snapshot.version += 1;
        return {
          ok: true,
          version: snapshot.version,
          message: `Scheduled reassessment at ${time(reassessAt)}`,
        };
      }

      if (action.action === "reject") {
        if (action.reason.trim().length === 0) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Rejection reason is required",
          };
        }
        let touched = false;
        for (const apr of snapshot.approvals) {
          if (
            apr.decisionId === decision.id &&
            (apr.status === "pending" || apr.status === "approved")
          ) {
            apr.status = "rejected";
            apr.reason = action.reason;
            touched = true;
          }
        }
        if (!touched) {
          const quote = decision.quotes.find(
            (q) => q.supplierId === action.supplierId,
          );
          if (quote) {
            snapshot.approvals.push({
              id: `apr-${decision.id}-${snapshot.approvals.length + 1}`,
              decisionId: decision.id,
              revision: decision.revision,
              quoteHash: quote.hash,
              supplierId: quote.supplierId,
              total: quote.total,
              packs: Math.max(1, quote.packs),
              unit: bom[decision.material].unit,
              actor: "buyer",
              reason: action.reason,
              expiresAt: snapshot.clock.minute + 30,
              stopEpoch: snapshot.run.stopEpoch,
              status: "rejected",
            });
          }
        }
        markDecisionApprovalsStale(snapshot, decision.id);
        snapshot.pending = snapshot.pending.filter(
          (p) => !(p.type === "reassess" && p.entityId === decision.id),
        );
        decision.status = "rejected";
        if (action.supplierId === decision.recommended) {
          snapshot.overrides += 1;
        }
        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "reject",
          decision.id,
          `Proposal rejected for ${bom[decision.material].name}: ${action.reason}`,
          {
            decisionId: decision.id,
            supplierId: action.supplierId,
            reason: action.reason,
          },
          undefined,
          onEvent,
        );
        snapshot.version += 1;
        return {
          ok: true,
          version: snapshot.version,
          message: `Proposal rejected: ${action.reason}`,
        };
      }

      if (action.action === "approve") {
        if (snapshot.run.stopped) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Purchasing agent is stopped; resume before approving",
          };
        }
        const quote = decision.quotes.find(
          (q) =>
            q.supplierId === action.supplierId && q.hash === action.quoteHash,
        );
        if (!quote) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Quote hash not found or refreshed; reload decision",
          };
        }
        if (quote.expiresAt <= snapshot.clock.minute) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Quote expired; refresh evaluation before approving",
          };
        }
        if (decision.shortage === null || decision.shortage === 0 || quote.packs <= 0) {
          return {
            ok: false,
            version: snapshot.version,
            message: "No active uncovered shortage to approve",
          };
        }

        const supplier = snapshot.suppliers.find(
          (s) => s.id === action.supplierId,
        );
        if (!supplier || !supplier.approved || !supplier.specValid) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Supplier is unapproved or specification invalid",
          };
        }
        if (quote.packs > supplier.capacity) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Order exceeds supplier capacity",
          };
        }
        if (quote.risk === "high") {
          return {
            ok: false,
            version: snapshot.version,
            message: "Confirmed high-risk route cannot be approved",
          };
        }
        const availableBudget = snapshot.run.budget - snapshot.spent;
        if (quote.total > availableBudget) {
          return {
            ok: false,
            version: snapshot.version,
            message: `Quote ${money(quote.total)} exceeds available budget ${money(availableBudget)}`,
          };
        }

        if (!quote.eligible) {
          const isLateOnly =
            decision.neededBy !== null && quote.eta > decision.neededBy;
          if (!isLateOnly || !snapshot.policy.allowLate) {
            return {
              ok: false,
              version: snapshot.version,
              message: `Ineligible offer: ${quote.reasons.join("; ")}`,
            };
          }
          if (action.reason.trim().length === 0) {
            return {
              ok: false,
              version: snapshot.version,
              message: "Late supplier exception requires a documented reason",
            };
          }
        }

        markDecisionApprovalsStale(snapshot, decision.id);
        snapshot.pending = snapshot.pending.filter(
          (p) => !(p.type === "reassess" && p.entityId === decision.id),
        );
        const approval: Approval = {
          id: `apr-${decision.id}-${snapshot.approvals.length + 1}`,
          decisionId: decision.id,
          revision: decision.revision,
          quoteHash: quote.hash,
          supplierId: supplier.id,
          total: quote.total,
          packs: quote.packs,
          unit: bom[decision.material].unit,
          actor: "buyer",
          reason: action.reason.trim() || "Buyer approved",
          expiresAt: snapshot.clock.minute + 30,
          stopEpoch: snapshot.run.stopEpoch,
          status: "approved",
        };
        snapshot.approvals.push(approval);

        if (decision.recommended && supplier.id !== decision.recommended) {
          snapshot.overrides += 1;
        }

        appendEvent(
          snapshot,
          snapshot.clock.minute,
          "approve",
          approval.id,
          `Approved ${supplier.name} for ${bom[decision.material].name} (${money(quote.total)}, expires ${time(approval.expiresAt)})`,
          {
            approvalId: approval.id,
            decisionId: decision.id,
            supplierId: supplier.id,
            quoteHash: quote.hash,
            expiresAt: approval.expiresAt,
          },
          undefined,
          onEvent,
        );
        snapshot.version += 1;
        return {
          ok: true,
          version: snapshot.version,
          message: `Approved ${supplier.name} (valid 30 min)`,
        };
      }

      // action.action === "submit" — reject paths remain strictly side-effect free!
      if (snapshot.run.stopped) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Purchasing agent is stopped; resume and revalidate before submitting",
        };
      }

      const matching = [...snapshot.approvals]
        .reverse()
        .find(
          (a) =>
            a.decisionId === decision.id &&
            a.revision === action.revision &&
            a.supplierId === action.supplierId &&
            a.quoteHash === action.quoteHash,
        );

      if (!matching) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Approval required before submitting order",
        };
      }
      if (matching.status === "used") {
        return {
          ok: false,
          version: snapshot.version,
          message: "Approval already used; duplicate submission blocked",
        };
      }
      if (matching.status === "rejected") {
        return {
          ok: false,
          version: snapshot.version,
          message: "Approval was rejected",
        };
      }
      if (
        matching.status === "stale" ||
        matching.stopEpoch !== snapshot.run.stopEpoch
      ) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Approval is stale (stop or state change); re-approve required",
        };
      }
      if (snapshot.clock.minute >= matching.expiresAt) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Approval expired after 30 simulated minutes",
        };
      }

      if (!validateDecisionIsManaged(decision.material)) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Decision ${decision.id} is not a managed material`,
        };
      }

      // Revalidate live stock, supplier, route, facts, and budget right before creating PO.
      const recheck = evaluateMaterialDecision(
        snapshot,
        decision.material,
        decision,
      );
      if (recheck.decision.shortage === null || recheck.decision.shortage === 0) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Shortage already covered; duplicate PO prevented",
        };
      }

      const quote = recheck.decision.quotes.find(
        (q) =>
          q.supplierId === matching.supplierId && q.hash === matching.quoteHash,
      );
      const supplier = snapshot.suppliers.find(
        (s) => s.id === matching.supplierId,
      );
      if (!quote || !supplier || !supplier.approved || !supplier.specValid) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Quote or supplier changed; re-approval required",
        };
      }
      if (
        matching.packs !== quote.packs ||
        matching.total !== quote.total ||
        matching.unit !== bom[decision.material].unit
      ) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Approval facts do not match live quote; re-approve required",
        };
      }
      if (quote.risk === "high" || quote.packs > supplier.capacity) {
        return {
          ok: false,
          version: snapshot.version,
          message: "Supplier risk or capacity changed; re-approval required",
        };
      }
      if (!quote.eligible) {
        const isLateOnly =
          recheck.decision.neededBy !== null &&
          quote.eta > recheck.decision.neededBy;
        if (
          !isLateOnly ||
          !snapshot.policy.allowLate ||
          matching.reason.trim().length === 0
        ) {
          return {
            ok: false,
            version: snapshot.version,
            message: "Offer no longer meets policy/exception criteria; re-approve required",
          };
        }
      }
      const availableBudget = snapshot.run.budget - snapshot.spent;
      if (matching.total > availableBudget) {
        return {
          ok: false,
          version: snapshot.version,
          message: `Insufficient budget (${money(matching.total)} > ${money(availableBudget)})`,
        };
      }

      const routeState = resolveSupplierRouteState(
        supplier,
        snapshot.routes,
        snapshot.evidence,
        snapshot.clock.minute,
      );
      const eta = snapshot.clock.minute + routeState.leadMinutes;
      const { order } = createOrderAndShipment(snapshot, {
        supplierId: supplier.id,
        material: decision.material,
        packs: matching.packs,
        total: matching.total,
        eta,
        source: "agent",
      });

      matching.status = "used";
      decision.status = "ordered";
      appendEvent(
        snapshot,
        snapshot.clock.minute,
        "order",
        order.id,
        `PO ${order.id} submitted to ${supplier.name} for ${quantity(decision.material, order.quantity)} (${money(order.total)})`,
        {
          orderId: order.id,
          approvalId: matching.id,
          supplierId: supplier.id,
          total: order.total,
        },
        undefined,
        onEvent,
      );
      evaluateAllDecisions(snapshot, {
        logChanges: false,
        preserveUserStatuses: true,
        onEvent,
      });

      snapshot.version += 1;
      return {
        ok: true,
        version: snapshot.version,
        message: `Order ${order.id} submitted to ${supplier.name}`,
      };
    }
    case "branch": {
      return {
        ok: false,
        version: snapshot.version,
        message: "Branch must be invoked through SimulationPort",
      };
    }
  }
}

export function getShiftSummary(snapshot: SimulationSnapshot): ShiftSummary {
  const openOrders = snapshot.orders.filter(
    (o) =>
      o.status !== "cancelled" &&
      o.status !== "received" &&
      o.received < o.quantity,
  ).length;
  const completedOrders = snapshot.orders.filter(
    (o) => o.status === "received",
  ).length;
  const overdueUnits =
    snapshot.clock.minute >= dayEnd(seed.days)
      ? Math.max(0, snapshot.run.target - snapshot.production.shipped)
      : 0;
  const lateUnits = Math.max(
    0,
    snapshot.run.target - snapshot.production.shipped,
  );
  const approvalCount = snapshot.approvals.filter(
    (a) => a.status === "approved" || a.status === "used",
  ).length;

  return {
    runId: snapshot.run.id,
    preset: snapshot.run.preset,
    minute: snapshot.clock.minute,
    target: snapshot.run.target,
    assembled: snapshot.production.assembled,
    shipped: snapshot.production.shipped,
    wip: Math.max(0, snapshot.production.assembled - snapshot.production.shipped),
    overdueUnits,
    lateUnits,
    dailyShipped: [...snapshot.production.dailyShipped],
    spent: snapshot.spent,
    availableBudget: Math.max(0, snapshot.run.budget - snapshot.spent),
    avoided: snapshot.avoided,
    idleSlots: snapshot.production.idleSlots,
    packingMisses: snapshot.production.packingMisses,
    approvalCount,
    overrides: snapshot.overrides,
    openOrders,
    completedOrders,
  };
}

export function validateDecisionIsManaged(
  decisionId: string,
): decisionId is ManagedMaterial {
  return (MANAGED_MATERIALS as readonly string[]).includes(decisionId);
}

export function getCoverageMetrics(
  snapshot: SimulationSnapshot,
  material: Material,
) {
  return stock(snapshot, material);
}
