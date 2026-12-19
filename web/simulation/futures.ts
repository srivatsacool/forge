import {
  bom,
  dayEnd,
  ForecastBranch as ForecastBranchSchema,
  seed,
  slots,
  type ForecastBranch,
  type ForecastFrame,
  type PurchaseOrder,
  type SimulationSnapshot,
} from "../../contracts";
import {
  advanceClock,
  cloneSnapshot,
  evaluateAllDecisions,
  sortPendingEvents,
  validateDecisionIsManaged,
} from "./engine";
import { evaluateMaterialDecision, resolveSupplierRouteState } from "./scoring";
import type { ManagedMaterial } from "./types";

interface BranchChoice {
  id: "A" | "B" | "C";
  supplierId: string;
  delayMinutes: number;
  packs: number;
  cost: number;
  leadMinutes: number;
  coincidesWith: "A" | "B" | "C" | null;
}

function addBranchOrder(
  snap: SimulationSnapshot,
  material: ManagedMaterial,
  supplierId: string,
  packs: number,
  cost: number,
  leadMinutes: number,
): PurchaseOrder {
  const orderId = `forecast-${material}-${supplierId}`;
  const qty = packs * bom[material].packSize;
  const eta = snap.clock.minute + leadMinutes;
  const order: PurchaseOrder = {
    id: orderId,
    supplierId,
    material,
    packs,
    quantity: qty,
    received: 0,
    total: cost,
    orderedAt: snap.clock.minute,
    eta,
    source: "agent",
    status: "confirmed",
  };
  snap.orders.push(order);
  const shipmentId = `shipment-${orderId}`;
  snap.shipments.push({
    id: shipmentId,
    orderId,
    eta,
    quantity: qty,
    receivedAt: null,
  });
  snap.spent += cost;
  snap.pending.push({
    runId: snap.run.id,
    sequence: snap.pending.length + snap.events.length + 1,
    simMinute: eta,
    type: "receipt",
    entityId: shipmentId,
    correlationId: "forecast",
    payload: {
      message: "Forecast receipt",
      orderId,
      shipmentId,
    },
  });
  snap.pending = sortPendingEvents(snap.pending);
  return order;
}

function simulateBranch(
  baseSnapshot: SimulationSnapshot,
  material: ManagedMaterial,
  choice: BranchChoice,
): ForecastBranch {
  const snap = cloneSnapshot(baseSnapshot);
  // Keep exogenous events identical without auto-issuing extra orders in the copy.
  snap.run.guided = true;

  const startMinute = snap.clock.minute;
  const orderMinute = startMinute + choice.delayMinutes;
  let branchOrder: PurchaseOrder | null = null;

  if (choice.delayMinutes === 0) {
    branchOrder = addBranchOrder(
      snap,
      material,
      choice.supplierId,
      choice.packs,
      choice.cost,
      choice.leadMinutes,
    );
  }

  const frames: ForecastFrame[] = [
    {
      minute: startMinute,
      assembled: snap.production.assembled,
      shipped: snap.production.shipped,
      dailyShipped: [...snap.production.dailyShipped],
      idleSlots: snap.production.idleSlots,
      packingMisses: snap.production.packingMisses,
      stock: snap.inventory[material].onHand,
      arrived: false,
      spent: snap.spent,
    },
  ];

  const remainingSlots = slots.filter((t) => t > startMinute);
  for (const slotMinute of remainingSlots) {
    if (branchOrder === null && orderMinute <= slotMinute) {
      const toOrder = orderMinute - snap.clock.minute;
      if (toOrder > 0) {
        advanceClock(snap, toOrder, { pauseOnGuidedCheckpoint: false });
      }
      branchOrder = addBranchOrder(
        snap,
        material,
        choice.supplierId,
        choice.packs,
        choice.cost,
        choice.leadMinutes,
      );
    }

    const delta = slotMinute - snap.clock.minute;
    if (delta > 0) {
      advanceClock(snap, delta, { pauseOnGuidedCheckpoint: false });
    }

    frames.push({
      minute: slotMinute,
      assembled: snap.production.assembled,
      shipped: snap.production.shipped,
      dailyShipped: [...snap.production.dailyShipped],
      idleSlots: snap.production.idleSlots,
      packingMisses: snap.production.packingMisses,
      stock: snap.inventory[material].onHand,
      arrived:
        branchOrder !== null &&
        (branchOrder.status === "received" ||
          branchOrder.received >= branchOrder.quantity),
      spent: snap.spent,
    });
  }

  if (branchOrder === null) {
    const toEnd = dayEnd(seed.days) - snap.clock.minute;
    if (toEnd > 0) {
      advanceClock(snap, toEnd, { pauseOnGuidedCheckpoint: false });
    }
    branchOrder = addBranchOrder(
      snap,
      material,
      choice.supplierId,
      choice.packs,
      choice.cost,
      choice.leadMinutes,
    );
  }

  return ForecastBranchSchema.parse({
    id: choice.id,
    supplierId: choice.supplierId,
    delayMinutes: choice.delayMinutes,
    cost: choice.cost,
    eta: branchOrder.eta,
    frames,
    coincidesWith: choice.coincidesWith,
  });
}

export function computeFutures(
  liveSnapshot: SimulationSnapshot,
  decisionId: string,
  targetOverride?: number,
): ForecastBranch[] {
  if (!validateDecisionIsManaged(decisionId)) {
    throw new Error(`Unknown decision: ${decisionId}`);
  }

  const baseSnap = cloneSnapshot(liveSnapshot);
  baseSnap.run.guided = true;

  if (targetOverride !== undefined) {
    if (!Number.isInteger(targetOverride) || targetOverride <= 0) {
      throw new Error(`Invalid targetOverride: ${targetOverride}`);
    }
    baseSnap.run.target = targetOverride;
    evaluateAllDecisions(baseSnap, {
      logChanges: false,
      preserveUserStatuses: false,
    });
  } else {
    evaluateAllDecisions(baseSnap, {
      logChanges: false,
      preserveUserStatuses: true,
    });
  }

  const material: ManagedMaterial = decisionId;
  const lot = baseSnap.inventory[material];
  if (lot.onHand === null) {
    throw new Error(
      `Cannot compare futures for ${material} while units are unverified`,
    );
  }

  let decision = baseSnap.decisions.find((d) => d.id === material);
  if (decision && decision.quotes.length === 0 && (decision.shortage ?? 0) > 0) {
    decision = evaluateMaterialDecision(baseSnap, material, decision, {
      forceTrigger: true,
    }).decision;
  }
  if (!decision || decision.shortage === null || decision.shortage === 0) {
    throw new Error(
      `Cannot compare futures for ${material} when demand is already covered`,
    );
  }

  const remainingBudget = Math.max(0, baseSnap.run.budget - baseSnap.spent);
  const compatible = decision.quotes
    .map((quote) => {
      const supplier = baseSnap.suppliers.find(
        (s) => s.id === quote.supplierId,
      );
      if (!supplier) return null;
      const routeState = resolveSupplierRouteState(
        supplier,
        baseSnap.routes,
        baseSnap.evidence,
        baseSnap.clock.minute,
      );
      if (
        !supplier.approved ||
        !supplier.specValid ||
        routeState.effectiveRisk === "high" ||
        quote.packs > supplier.capacity ||
        quote.total > remainingBudget
      ) {
        return null;
      }
      return { quote, supplier, leadMinutes: routeState.leadMinutes };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (compatible.length === 0) {
    throw new Error(
      `No compatible supplier offers available for ${material} within budget and capacity`,
    );
  }

  // A: Cheapest compatible offer even if late.
  const cheapest = [...compatible].sort((a, b) => {
    if (a.quote.total !== b.quote.total) return a.quote.total - b.quote.total;
    if (a.quote.eta !== b.quote.eta) return a.quote.eta - b.quote.eta;
    return a.supplier.id.localeCompare(b.supplier.id);
  })[0];

  // B: Recommended eligible offer, or fastest compatible fallback if all are late.
  const recommendedItem =
    (decision.recommended
      ? compatible.find((c) => c.supplier.id === decision.recommended)
      : undefined) ??
    [...compatible].sort((a, b) => {
      if (a.leadMinutes !== b.leadMinutes) return a.leadMinutes - b.leadMinutes;
      return a.quote.total - b.quote.total;
    })[0];

  const bCoincidesWithA = cheapest.supplier.id === recommendedItem.supplier.id;

  const choices: BranchChoice[] = [
    {
      id: "A",
      supplierId: cheapest.supplier.id,
      delayMinutes: 0,
      packs: cheapest.quote.packs,
      cost: cheapest.quote.total,
      leadMinutes: cheapest.leadMinutes,
      coincidesWith: null,
    },
    {
      id: "B",
      supplierId: recommendedItem.supplier.id,
      delayMinutes: 0,
      packs: recommendedItem.quote.packs,
      cost: recommendedItem.quote.total,
      leadMinutes: recommendedItem.leadMinutes,
      coincidesWith: bCoincidesWithA ? "A" : null,
    },
    {
      id: "C",
      supplierId: recommendedItem.supplier.id,
      delayMinutes: 1440,
      packs: recommendedItem.quote.packs,
      cost: recommendedItem.quote.total,
      leadMinutes: recommendedItem.leadMinutes,
      coincidesWith: null,
    },
  ];

  return choices.map((choice) => simulateBranch(baseSnap, material, choice));
}
