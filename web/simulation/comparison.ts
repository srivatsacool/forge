import {
  dayEnd,
  Material,
  seed,
  time,
  type Preset,
  type SimulationSnapshot,
} from "../../contracts";
import {
  advanceClock,
  applyAction,
  getShiftSummary,
  initializeRun,
} from "./engine";
import type { ShiftSummary } from "./types";

/**
 * Input recorded in the human run that could not be identically replayed onto
 * the autonomous baseline (or was intentionally excluded as a human-only intervention).
 */
export interface UnmatchedComparisonInput {
  /** Event sequence number from the human run. */
  sequence: number;
  /** Simulation minute when the input occurred. */
  simMinute: number;
  /** Event type (`manual`, `delay`, `receipt`, `policy`, `inject`, `resolve`, etc.). */
  type: string;
  /** Target entity identifier from the event. */
  entityId: string;
  /** Human-readable event description. */
  message: string;
  /** Explicit explanation of why parity was not claimed for this input. */
  reason: string;
}

/**
 * Numeric deltas between the human run and autonomous baseline (`human - autonomous`).
 */
export interface ComparisonDelta {
  /** Difference in shipped pumps (`human.shipped - autonomous.shipped`). */
  shipped: number;
  /** Difference in committed incremental spend in integer paise (`human.spent - autonomous.spent`). */
  spent: number;
  /** Difference in duplicate spend avoided in integer paise (`human.avoided - autonomous.avoided`). */
  avoided: number;
  /** Difference in remaining/late units (`human.lateUnits - autonomous.lateUnits`). */
  lateUnits: number;
  /** Difference in Day 5 overdue units (`human.overdueUnits - autonomous.overdueUnits`). */
  overdueUnits: number;
  /** Difference in lost assembly slots (`human.idleSlots - autonomous.idleSlots`). */
  idleSlots: number;
  /** Difference in lost packing slots (`human.packingMisses - autonomous.packingMisses`). */
  packingMisses: number;
  /** Difference in approval count (`human.approvalCount - autonomous.approvalCount`). */
  approvalCount: number;
  /** Difference in buyer override count (`human.overrides - autonomous.overrides`). */
  overrides: number;
}

/**
 * Pure comparison report contrasting the actual buyer run against a separate
 * autonomous baseline initialized with identical preset, seed, and exogenous inputs.
 */
export interface HumanVsAutonomousComparison {
  /** Scenario preset shared by both runs. */
  preset: Preset;
  /** Seed number shared by both runs. */
  seed: number;
  /** Simulation minute at which both runs are compared. */
  comparedAtMinute: number;
  /** Summary metrics for the actual buyer run at `comparedAtMinute`. */
  human: ShiftSummary;
  /** Summary metrics for the autonomous baseline at `comparedAtMinute`. */
  autonomous: ShiftSummary;
  /** Signed differences (`human - autonomous`). */
  deltas: ComparisonDelta;
  /** Number of recorded exogenous/contextual inputs replayed onto the autonomous baseline. */
  replayedCount: number;
  /** Recorded inputs that could not be matched or were buyer-only interventions. */
  unmatchedInputs: UnmatchedComparisonInput[];
  /** Explicit caveats and methodological notes (never claims false parity). */
  limitations: string[];
}

function resolveBaselineOrderId(
  humanOrderId: string,
  humanSnapshot: SimulationSnapshot,
  baselineSnapshot: SimulationSnapshot,
  orderIdMap: Map<string, string>,
): string | null {
  const direct = orderIdMap.get(humanOrderId);
  if (direct) return direct;

  const humanOrder = humanSnapshot.orders.find((o) => o.id === humanOrderId);
  if (!humanOrder) return null;

  // Match an active autonomous order only when both supplier and material match.
  const match = baselineSnapshot.orders.find(
    (o) =>
      o.supplierId === humanOrder.supplierId &&
      o.material === humanOrder.material &&
      o.status !== "cancelled" &&
      o.status !== "cancelRequested" &&
      o.status !== "received",
  );
  return match?.id ?? null;
}

/**
 * Compares the actual buyer run up to `snapshot.clock.minute` against an isolated
 * autonomous baseline initialized with identical `preset`, `seed`, and exogenous
 * events (`demand`, `weather`, `quote`, `supplier`, `stock`, `evidence`, `resolve`),
 * preserving competing `manual` inbound and `delay`/`receipt` inputs where meaningful
 * without replaying buyer approvals or PO submissions as autonomous decisions.
 *
 * Pure function: never mutates `snapshot` or touches IndexedDB storage.
 */
export function compareHumanVsAutonomous(
  snapshot: SimulationSnapshot,
): HumanVsAutonomousComparison {
  const targetMinute = snapshot.clock.minute;
  const { snapshot: baseline } = initializeRun(
    snapshot.run.preset,
    `${snapshot.run.id}-auto-baseline`,
    snapshot.run.seed,
    false,
  );

  const orderIdMap = new Map<string, string>();
  if (
    snapshot.orders.some((o) => o.id === "po-manual") &&
    baseline.orders.some((o) => o.id === "po-manual")
  ) {
    orderIdMap.set("po-manual", "po-manual");
  }

  const orderedEvents = [...snapshot.events]
    .filter(
      (e) =>
        e.simMinute <= targetMinute && !e.correlationId.endsWith("-opening"),
    )
    .sort((a, b) => a.simMinute - b.simMinute || a.sequence - b.sequence);

  const unmatchedInputs: UnmatchedComparisonInput[] = [];
  let replayedCount = 0;
  let sawBuyerIntervention = false;

  const flagUnmatched = (
    ev: (typeof orderedEvents)[number],
    reason: string,
  ) => {
    unmatchedInputs.push({
      sequence: ev.sequence,
      simMinute: ev.simMinute,
      type: ev.type,
      entityId: ev.entityId,
      message: String(ev.payload.message ?? ev.type),
      reason,
    });
  };

  for (const ev of orderedEvents) {
    const evMinute = Math.max(0, ev.simMinute);
    if (evMinute > baseline.clock.minute) {
      advanceClock(baseline, evMinute - baseline.clock.minute, {
        pauseOnGuidedCheckpoint: false,
      });
    }

    if (ev.type === "inject") {
      const kind = ev.payload.kind;
      if (kind === "demand" && typeof ev.payload.target === "number") {
        const res = applyAction(baseline, {
          type: "inject",
          event: { kind: "demand", target: ev.payload.target },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      } else if (kind === "weather" && typeof ev.payload.flood === "boolean") {
        const res = applyAction(baseline, {
          type: "inject",
          event: { kind: "weather", flood: ev.payload.flood },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      } else if (
        kind === "quote" &&
        typeof ev.payload.supplierId === "string" &&
        typeof ev.payload.price === "number"
      ) {
        const res = applyAction(baseline, {
          type: "inject",
          event: {
            kind: "quote",
            supplierId: ev.payload.supplierId,
            price: ev.payload.price,
          },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      } else if (
        kind === "supplier" &&
        typeof ev.payload.supplierId === "string" &&
        typeof ev.payload.capacity === "number" &&
        typeof ev.payload.quality === "number" &&
        typeof ev.payload.approved === "boolean" &&
        typeof ev.payload.specValid === "boolean"
      ) {
        const res = applyAction(baseline, {
          type: "inject",
          event: {
            kind: "supplier",
            supplierId: ev.payload.supplierId,
            capacity: ev.payload.capacity,
            quality: ev.payload.quality,
            approved: ev.payload.approved,
            specValid: ev.payload.specValid,
          },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      } else if (
        kind === "stock" &&
        typeof ev.payload.quantity === "number" &&
        Material.safeParse(ev.payload.material).success
      ) {
        const mat = Material.parse(ev.payload.material);
        const res = applyAction(baseline, {
          type: "inject",
          event: { kind: "stock", material: mat, quantity: ev.payload.quantity },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      } else if (
        kind === "evidence" &&
        typeof ev.payload.confirmed === "boolean"
      ) {
        const res = applyAction(baseline, {
          type: "inject",
          event: { kind: "evidence", confirmed: ev.payload.confirmed },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      } else {
        flagUnmatched(
          ev,
          "Recorded injection event lacks complete replay parameters",
        );
      }
      continue;
    }

    if (ev.type === "resolve") {
      const unit = ev.payload.unit === "L" ? "L" : ev.payload.unit === "drum" ? "drum" : null;
      const reason =
        typeof ev.payload.reason === "string" && ev.payload.reason.trim().length > 0
          ? ev.payload.reason
          : "Replayed unit verification";
      if (!unit) {
        flagUnmatched(ev, "Resolve event missing verified unit");
      } else {
        const res = applyAction(baseline, {
          type: "resolve",
          unit,
          reason,
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      }
      continue;
    }

    if (ev.type === "manual") {
      if (ev.simMinute < 0) continue; // Opening manual gasket PO already in seed.
      const supplierId =
        typeof ev.payload.supplierId === "string" ? ev.payload.supplierId : null;
      const supplier = supplierId
        ? baseline.suppliers.find((s) => s.id === supplierId)
        : undefined;
      const packs =
        typeof ev.payload.packs === "number"
          ? ev.payload.packs
          : supplier && typeof ev.payload.total === "number"
            ? Math.round(ev.payload.total / supplier.price)
            : null;
      const reason =
        typeof ev.payload.reason === "string" && ev.payload.reason.trim().length > 0
          ? ev.payload.reason
          : "Competing manual order";

      if (!supplierId || !packs || packs <= 0) {
        flagUnmatched(ev, "Manual order event missing supplier or pack count");
        continue;
      }

      const beforeOrderCount = baseline.orders.length;
      const res = applyAction(baseline, {
        type: "manual",
        supplierId,
        packs,
        reason,
      });
      if (res.ok && baseline.orders.length > beforeOrderCount) {
        const created = baseline.orders[baseline.orders.length - 1];
        const humanOrderId = String(ev.payload.orderId ?? ev.entityId);
        orderIdMap.set(humanOrderId, created.id);
        replayedCount += 1;
      } else {
        flagUnmatched(
          ev,
          res.ok
            ? "Manual order did not create a baseline order"
            : res.message,
        );
      }
      continue;
    }

    if (ev.type === "delay") {
      const humanOrderId = String(ev.payload.orderId ?? ev.entityId);
      const minutes =
        typeof ev.payload.minutes === "number" ? ev.payload.minutes : null;
      const mappedOrderId = resolveBaselineOrderId(
        humanOrderId,
        snapshot,
        baseline,
        orderIdMap,
      );
      if (!mappedOrderId || !minutes || minutes <= 0) {
        flagUnmatched(
          ev,
          `No matching active order in autonomous baseline for delayed order ${humanOrderId}`,
        );
      } else {
        const res = applyAction(baseline, {
          type: "inject",
          event: { kind: "delay", orderId: mappedOrderId, minutes },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      }
      continue;
    }

    if (ev.type === "receipt" && ev.payload.injected === true) {
      const humanOrderId = String(ev.payload.orderId ?? ev.entityId);
      const qty =
        typeof ev.payload.quantity === "number" ? ev.payload.quantity : null;
      const mappedOrderId = resolveBaselineOrderId(
        humanOrderId,
        snapshot,
        baseline,
        orderIdMap,
      );
      if (!mappedOrderId || !qty || qty <= 0) {
        flagUnmatched(
          ev,
          `No matching active order in autonomous baseline for injected receipt on ${humanOrderId}`,
        );
      } else {
        const res = applyAction(baseline, {
          type: "inject",
          event: { kind: "receipt", orderId: mappedOrderId, quantity: qty },
        });
        if (res.ok) replayedCount += 1;
        else flagUnmatched(ev, res.message);
      }
      continue;
    }

    if (
      ev.type === "policy" ||
      ev.type === "stop" ||
      ev.type === "resume" ||
      ev.type === "cancelRequested" ||
      ev.type === "branch"
    ) {
      sawBuyerIntervention = true;
      flagUnmatched(
        ev,
        `Buyer control intervention (${ev.type}) excluded from autonomous baseline`,
      );
      continue;
    }

    if (
      ev.type === "approve" ||
      ev.type === "reject" ||
      ev.type === "hold" ||
      ev.type === "wait" ||
      ev.type === "clarify" ||
      ev.type === "mode"
    ) {
      sawBuyerIntervention = true;
    }
  }

  if (targetMinute > baseline.clock.minute) {
    advanceClock(baseline, targetMinute - baseline.clock.minute, {
      pauseOnGuidedCheckpoint: false,
    });
  }

  const human = getShiftSummary(snapshot);
  const autonomous = getShiftSummary(baseline);

  const deltas: ComparisonDelta = {
    shipped: human.shipped - autonomous.shipped,
    spent: human.spent - autonomous.spent,
    avoided: human.avoided - autonomous.avoided,
    lateUnits: human.lateUnits - autonomous.lateUnits,
    overdueUnits: human.overdueUnits - autonomous.overdueUnits,
    idleSlots: human.idleSlots - autonomous.idleSlots,
    packingMisses: human.packingMisses - autonomous.packingMisses,
    approvalCount: human.approvalCount - autonomous.approvalCount,
    overrides: human.overrides - autonomous.overrides,
  };

  const limitations: string[] = [
    "Buyer approvals, rejections, holds, waits, and PO submissions are never replayed as autonomous decisions.",
    "Override rate alone does not measure success without on-time delivery, idle slots, and error checks.",
  ];
  if (targetMinute < dayEnd(seed.days)) {
    limitations.push(
      `Compared mid-run at ${time(targetMinute)} before Day 5 close (${time(dayEnd(seed.days))}).`,
    );
  }
  if (sawBuyerIntervention) {
    limitations.push(
      "Buyer interventions (stop/resume/policy/cancellation/branch/review choices) alter divergence between runs.",
    );
  }
  if (unmatchedInputs.length > 0) {
    limitations.push(
      `${unmatchedInputs.length} recorded input(s) could not be identically matched in the autonomous baseline and are flagged explicitly.`,
    );
  }

  return {
    preset: snapshot.run.preset,
    seed: snapshot.run.seed,
    comparedAtMinute: targetMinute,
    human,
    autonomous,
    deltas,
    replayedCount,
    unmatchedInputs,
    limitations,
  };
}
