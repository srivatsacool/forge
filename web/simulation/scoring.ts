import {
  bom,
  seed,
  stock,
  money,
  quantity,
  time,
  type Decision,
  type Material,
  type Policy,
  type Quote,
  type RiskEvidence,
  type Route,
  type SimulationSnapshot,
  type Supplier,
} from "../../contracts";
import type { DecisionEvaluation, ManagedMaterial } from "./types";

function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function activeEvidenceForRoute(
  route: Route | undefined,
  evidence: RiskEvidence[],
  minute: number,
): RiskEvidence[] {
  if (!route || route.evidenceIds.length === 0) return [];
  const ids = new Set(route.evidenceIds);
  return evidence.filter((e) => ids.has(e.id) && e.expiresAt > minute);
}

export function resolveSupplierRouteState(
  supplier: Supplier,
  routes: Route[],
  evidence: RiskEvidence[],
  minute: number,
): {
  leadMinutes: number;
  blocked: boolean;
  effectiveRisk: "low" | "medium" | "high";
  uncertainEvidence: boolean;
  activeEvidence: RiskEvidence[];
} {
  const route = routes.find((r) => r.supplierId === supplier.id);
  const activeEvidence = activeEvidenceForRoute(route, evidence, minute);
  const closureEvidence = activeEvidence.filter((e) => e.id !== "history");
  const historyEvidence = activeEvidence.filter((e) => e.id === "history");
  const rawBlocked = route?.blocked ?? false;

  const hasConfirmedClosure = closureEvidence.some((e) => e.confirmed);
  const hasUncertainEvidence = activeEvidence.some((e) => !e.confirmed);

  let effectiveBlocked = false;
  let leadMinutes = supplier.leadMinutes;
  let effectiveRisk = supplier.risk;

  if (rawBlocked && hasConfirmedClosure) {
    effectiveBlocked = true;
    leadMinutes = route ? route.leadMinutes : supplier.leadMinutes;
    effectiveRisk = "high";
  } else if (rawBlocked && closureEvidence.some((e) => !e.confirmed)) {
    // Unconfirmed closure bulletin keeps route open to review without confirmed high risk.
    effectiveBlocked = false;
    leadMinutes = route ? route.leadMinutes : supplier.leadMinutes;
    if (effectiveRisk === "low") {
      effectiveRisk = "medium";
    }
  } else {
    // Expired closure must not stay blocked/confirmed high risk due to delivery history alone.
    effectiveBlocked = false;
    leadMinutes = supplier.leadMinutes;
    if (historyEvidence.some((e) => e.confirmed) && effectiveRisk === "low") {
      effectiveRisk = "medium";
    }
  }

  return {
    leadMinutes,
    blocked: effectiveBlocked,
    effectiveRisk,
    uncertainEvidence: hasUncertainEvidence,
    activeEvidence,
  };
}

function roundScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value * 100) / 100));
}

export function buildQuoteHash(params: {
  material: Material;
  supplierId: string;
  packs: number;
  price: number;
  total: number;
  leadMinutes: number;
  risk: string;
  eligible: boolean;
  quality: number;
  reliability: number;
  capacity: number;
  moq: number;
  approved: boolean;
  specValid: boolean;
  preferred: boolean;
  routeBlocked: boolean;
  uncertainEvidence: boolean;
  evidenceSignature: string;
  policyVersion: number;
  autoLimit: number;
  riseLimitPct: number;
  urgent: boolean;
  allowLate: boolean;
  neededBy: number | null;
}): string {
  return (
    "q-" +
    fnv1a(
      [
        params.material,
        params.supplierId,
        params.packs,
        params.price,
        params.total,
        params.leadMinutes,
        params.risk,
        params.eligible ? 1 : 0,
        params.quality,
        params.reliability,
        params.capacity,
        params.moq,
        params.approved ? 1 : 0,
        params.specValid ? 1 : 0,
        params.preferred ? 1 : 0,
        params.routeBlocked ? 1 : 0,
        params.uncertainEvidence ? 1 : 0,
        params.evidenceSignature,
        params.policyVersion,
        params.autoLimit,
        params.riseLimitPct,
        params.urgent ? 1 : 0,
        params.allowLate ? 1 : 0,
        params.neededBy ?? "none",
      ].join("|"),
    )
  );
}

export function evaluateMaterialDecision(
  snapshot: SimulationSnapshot,
  material: ManagedMaterial,
  previous?: Decision,
  options: { forceTrigger?: boolean } = {},
): DecisionEvaluation {
  const line = bom[material];
  const policy: Policy = snapshot.policy;
  const minute = snapshot.clock.minute;
  const remainingBudget = Math.max(0, snapshot.run.budget - snapshot.spent);
  const metrics = stock(snapshot, material);
  const materialSuppliers = snapshot.suppliers.filter(
    (s) => s.material === material,
  );
  const preferredSupplier = materialSuppliers.find((s) => s.preferred);
  const preferredRisePct = preferredSupplier
    ? ((preferredSupplier.price - line.lastPrice) * 100) / line.lastPrice
    : 0;
  const preferredSpike = preferredSupplier
    ? (preferredSupplier.price - line.lastPrice) * 100 >
      policy.riseLimitPct * line.lastPrice
    : false;

  // Unverified quantity must never enter arithmetic.
  if (metrics.available === null || metrics.shortage === null) {
    const signature = `clarify|${snapshot.inventory[material].rawValue}|${snapshot.inventory[material].rawUnit}`;
    const revision =
      previous && previous.status === "clarify" && previous.reason.includes("Verify")
        ? previous.revision
        : (previous?.revision ?? 0) + 1;
    return {
      decision: {
        id: material,
        material,
        shortage: null,
        neededBy: null,
        quotes: [],
        recommended: null,
        status: "clarify",
        reason: `Verify ${line.name.toLowerCase()} unit (${snapshot.inventory[material].rawValue} ${snapshot.inventory[material].rawUnit}; previous ${seed.paintImport.previousUnit})`,
        revision,
      },
      signature,
      uncertainEvidence: false,
      preferredRisePct,
      winnerReview: true,
      avoidedOrderValue: 0,
    };
  }

  const netShortage = metrics.shortage;
  const timingGap = metrics.gap ?? 0;
  const qtyToCover = Math.max(netShortage, timingGap);
  const hasInRunAgentOrder = snapshot.orders.some(
    (o) =>
      o.material === material &&
      o.source === "agent" &&
      o.orderedAt >= 0 &&
      o.status !== "cancelled" &&
      o.status !== "cancelRequested",
  );

  // Fully covered: no shortage and no timing gap.
  if (qtyToCover === 0) {
    const uncoveredWithoutInbound = Math.max(
      0,
      metrics.required - metrics.available,
    );
    const avoidedOrderValue =
      uncoveredWithoutInbound > 0 &&
      metrics.coverage !== null &&
      metrics.coverage < 3 &&
      metrics.inbound.length > 0
        ? Math.ceil(uncoveredWithoutInbound / line.packSize) * line.lastPrice
        : 0;

    const status: Decision["status"] =
      hasInRunAgentOrder && metrics.inbound.length > 0 ? "ordered" : "monitor";
    const reason =
      uncoveredWithoutInbound === 0
        ? "Stock covers remaining demand"
        : metrics.inbound.length > 0
          ? `Covered by inbound order ${metrics.inbound[0].id} (arrives ${time(metrics.inbound[0].eta)})`
          : "Stock covers ≥ 3 shifts";
    const signature = `covered|${status}|${metrics.inbound.map((o) => `${o.id}:${o.eta}:${o.quantity - o.received}`).join(",")}|${metrics.required}|${uncoveredWithoutInbound === 0 ? 1 : 0}`;
    const unchanged =
      previous &&
      (previous.status === "monitor" || previous.status === "ordered") &&
      previous.shortage === 0 &&
      previous.quotes.length === 0 &&
      previous.reason === reason;

    return {
      decision: {
        id: material,
        material,
        shortage: 0,
        neededBy: null,
        quotes: [],
        recommended: null,
        status,
        reason,
        revision: unchanged ? previous.revision : (previous?.revision ?? 0) + 1,
      },
      signature,
      uncertainEvidence: false,
      preferredRisePct,
      winnerReview: false,
      avoidedOrderValue,
    };
  }

  // Trigger evaluation when coverage < 3 shifts, inbound/evidence changed, previously triggered, or forced.
  const hasActiveEvidence = materialSuppliers.some((s) => {
    const st = resolveSupplierRouteState(
      s,
      snapshot.routes,
      snapshot.evidence,
      minute,
    );
    return st.blocked || st.uncertainEvidence || st.activeEvidence.length > 0;
  });
  const alreadyTriggered =
    previous !== undefined && previous.status !== "monitor";
  const underThreeShifts =
    metrics.coverage !== null && metrics.coverage < 3;
  const hasInboundTimingGap =
    metrics.inbound.length > 0 &&
    (timingGap > netShortage ||
      (metrics.neededBy !== null &&
        metrics.inbound.some((o) => o.eta > metrics.neededBy!)));

  if (
    !options.forceTrigger &&
    !underThreeShifts &&
    !alreadyTriggered &&
    metrics.inbound.length === 0 &&
    !hasActiveEvidence &&
    !hasInboundTimingGap
  ) {
    const reason = `Stock covers ${metrics.coverage!.toFixed(1)} shifts (≥ 3 shifts)`;
    const unchanged =
      previous &&
      previous.status === "monitor" &&
      previous.shortage === qtyToCover &&
      previous.quotes.length === 0 &&
      previous.reason === reason;
    return {
      decision: {
        id: material,
        material,
        shortage: qtyToCover,
        neededBy: metrics.neededBy,
        quotes: [],
        recommended: null,
        status: "monitor",
        reason,
        revision: unchanged ? previous.revision : (previous?.revision ?? 0) + 1,
      },
      signature: `monitor-above-3|${qtyToCover}|${metrics.neededBy ?? "none"}`,
      uncertainEvidence: false,
      preferredRisePct,
      winnerReview: false,
      avoidedOrderValue: 0,
    };
  }

  // Evaluate all suppliers for this material.
  let anyUncertainEvidence = false;
  const candidateMeta = materialSuppliers.map((supplier) => {
    const routeState = resolveSupplierRouteState(
      supplier,
      snapshot.routes,
      snapshot.evidence,
      minute,
    );
    if (routeState.uncertainEvidence) {
      anyUncertainEvidence = true;
    }

    const rawPacks = Math.ceil(qtyToCover / line.packSize);
    const packs = Math.max(supplier.moq, rawPacks);
    const total = packs * supplier.price;
    const eta = minute + routeState.leadMinutes;
    const isLate = metrics.neededBy !== null && eta > metrics.neededBy;
    const overCapacity = packs > supplier.capacity;
    const overBudget = total > remainingBudget;
    const highRisk = routeState.effectiveRisk === "high";

    const exclusions: string[] = [];
    if (!supplier.specValid) exclusions.push("Invalid specification");
    if (!supplier.approved) exclusions.push("Supplier not approved");
    if (overCapacity)
      exclusions.push(
        `Insufficient capacity (${supplier.capacity} < ${packs})`,
      );
    if (highRisk) exclusions.push("High risk: route blocked or elevated");
    if (isLate)
      exclusions.push(
        `Too late: arrives ${time(eta)} after needed ${time(metrics.neededBy!)}`,
      );
    if (overBudget)
      exclusions.push(
        `Exceeds remaining budget (${money(total)} > ${money(remainingBudget)})`,
      );

    const eligible = exclusions.length === 0;
    const evidenceSignature = routeState.activeEvidence
      .map((e) => `${e.id}:${e.confirmed ? 1 : 0}:${e.expiresAt}`)
      .sort()
      .join(",");

    const hash = buildQuoteHash({
      material,
      supplierId: supplier.id,
      packs,
      price: supplier.price,
      total,
      leadMinutes: routeState.leadMinutes,
      risk: routeState.effectiveRisk,
      eligible,
      quality: supplier.quality,
      reliability: supplier.reliability,
      capacity: supplier.capacity,
      moq: supplier.moq,
      approved: supplier.approved,
      specValid: supplier.specValid,
      preferred: supplier.preferred,
      routeBlocked: routeState.blocked,
      uncertainEvidence: routeState.uncertainEvidence,
      evidenceSignature,
      policyVersion: policy.version,
      autoLimit: policy.autoLimit,
      riseLimitPct: policy.riseLimitPct,
      urgent: policy.urgent,
      allowLate: policy.allowLate,
      neededBy: metrics.neededBy,
    });

    return {
      supplier,
      routeState,
      packs,
      total,
      eta,
      isLate,
      exclusions,
      eligible,
      hash,
    };
  });

  const feasible = candidateMeta.filter((c) => c.eligible);
  const lowestTotal =
    feasible.length > 0 ? Math.min(...feasible.map((c) => c.total)) : 1;
  const fastestLead =
    feasible.length > 0
      ? Math.min(...feasible.map((c) => c.routeState.leadMinutes))
      : 1;

  const prelimScores = new Map<string, number>();
  for (const c of feasible) {
    const costScore = 100 * (lowestTotal / c.total);
    const deliveryScore = policy.urgent
      ? 100 * (fastestLead / c.routeState.leadMinutes)
      : 100;
    const reliabilityScore = c.supplier.reliability;
    const riskScore =
      c.routeState.effectiveRisk === "low"
        ? 100
        : c.routeState.effectiveRisk === "medium"
          ? 50
          : 0;
    const qualityScore = c.supplier.quality;
    const capacityScore = 100 * Math.min(1, c.supplier.capacity / c.packs);

    const raw = policy.urgent
      ? 0.15 * costScore +
        0.4 * deliveryScore +
        0.15 * reliabilityScore +
        0.15 * riskScore +
        0.1 * qualityScore +
        0.05 * capacityScore
      : 0.3 * costScore +
        0.25 * deliveryScore +
        0.15 * reliabilityScore +
        0.15 * riskScore +
        0.1 * qualityScore +
        0.05 * capacityScore;

    prelimScores.set(c.supplier.id, roundScore(raw));
  }

  const sortedMeta = [...candidateMeta].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    const scoreA = prelimScores.get(a.supplier.id) ?? 0;
    const scoreB = prelimScores.get(b.supplier.id) ?? 0;
    if (scoreB !== scoreA) return scoreB - scoreA;
    if (a.eta !== b.eta) return a.eta - b.eta;
    return a.supplier.id < b.supplier.id
      ? -1
      : a.supplier.id > b.supplier.id
        ? 1
        : 0;
  });

  const winnerMeta = feasible.length > 0 ? sortedMeta[0] : null;
  const winnerScore = winnerMeta
    ? (prelimScores.get(winnerMeta.supplier.id) ?? 0)
    : 0;

  const committedInbound = metrics.inbound.reduce(
    (sum, o) => sum + (o.quantity - o.received),
    0,
  );
  const timingGapReview = hasInboundTimingGap;
  const winnerSpike = winnerMeta
    ? (winnerMeta.supplier.price - line.lastPrice) * 100 >
      policy.riseLimitPct * line.lastPrice
    : false;
  const winnerNeedsReview =
    winnerMeta === null ||
    preferredSpike ||
    winnerSpike ||
    winnerMeta.routeState.effectiveRisk === "medium" ||
    winnerMeta.total > policy.autoLimit ||
    anyUncertainEvidence ||
    timingGapReview;

  const prevBySupplier = new Map(
    (previous?.quotes ?? []).map((q) => [q.supplierId, q]),
  );

  // Check if core parameters are unchanged and previous quotes have not expired.
  const canPreserveRevision =
    previous !== undefined &&
    previous.status !== "monitor" &&
    previous.status !== "clarify" &&
    previous.shortage === qtyToCover &&
    previous.neededBy === metrics.neededBy &&
    previous.quotes.length === candidateMeta.length &&
    candidateMeta.every((c) => {
      const pq = prevBySupplier.get(c.supplier.id);
      return (
        pq !== undefined &&
        pq.hash === c.hash &&
        pq.expiresAt > minute &&
        pq.eligible === c.eligible
      );
    });

  const quotes: Quote[] = sortedMeta.map((c) => {
    const score = prelimScores.get(c.supplier.id) ?? 0;
    const reasons: string[] = [];
    if (!c.eligible) {
      reasons.push(...c.exclusions);
    } else if (winnerMeta && c.supplier.id === winnerMeta.supplier.id) {
      const buffer =
        metrics.neededBy !== null ? metrics.neededBy - c.eta : null;
      reasons.push(
        `Recommended (${score.toFixed(1)}/100)${buffer !== null ? `, ${buffer} min buffer` : ""}`,
      );
      if (preferredSpike && !c.supplier.preferred && preferredSupplier) {
        const prefTotal = c.packs * preferredSupplier.price;
        if (prefTotal > c.total) {
          reasons.push(
            `Saves ${money(prefTotal - c.total)} vs ${preferredSupplier.name}`,
          );
        }
      }
    } else if (winnerMeta) {
      if (c.total > winnerMeta.total) {
        reasons.push(
          `Lost: ${money(c.total - winnerMeta.total)} higher landed cost (score ${score.toFixed(1)} vs ${winnerScore.toFixed(1)})`,
        );
      } else if (
        policy.urgent &&
        c.routeState.leadMinutes > winnerMeta.routeState.leadMinutes
      ) {
        reasons.push(
          `Lost: slower delivery in urgent mode (score ${score.toFixed(1)} vs ${winnerScore.toFixed(1)})`,
        );
      } else {
        reasons.push(
          `Lost: lower weighted score (${score.toFixed(1)} vs ${winnerScore.toFixed(1)})`,
        );
      }
    }

    if (preferredSpike && c.supplier.preferred) {
      reasons.push(
        `Preferred price +${Math.round(preferredRisePct)}% exceeds ${policy.riseLimitPct}% policy limit`,
      );
    }

    const quotePriceSpike =
      (c.supplier.price - line.lastPrice) * 100 >
      policy.riseLimitPct * line.lastPrice;
    const quoteReview = c.eligible
      ? winnerNeedsReview ||
        c.total > policy.autoLimit ||
        c.routeState.effectiveRisk === "medium" ||
        quotePriceSpike
      : true;

    const prevQuote = canPreserveRevision
      ? prevBySupplier.get(c.supplier.id)
      : undefined;

    return {
      supplierId: c.supplier.id,
      price: c.supplier.price,
      packs: c.packs,
      total: c.total,
      eta: c.eta,
      risk: c.routeState.effectiveRisk,
      expiresAt: prevQuote ? prevQuote.expiresAt : minute + 1440,
      score,
      reasons,
      eligible: c.eligible,
      review: quoteReview,
      hash: c.hash,
    };
  });

  // Determine decision status & reason.
  let status: Decision["status"];
  let reason: string;

  if (winnerMeta === null) {
    const hasLateAlternative =
      policy.allowLate &&
      candidateMeta.some(
        (c) =>
          c.supplier.approved &&
          c.supplier.specValid &&
          c.packs <= c.supplier.capacity &&
          c.routeState.effectiveRisk !== "high" &&
          c.total <= remainingBudget,
      );
    status = hasLateAlternative ? "review" : "blocked";
    reason = hasLateAlternative
      ? "No on-time feasible supplier; late exception review required"
      : "No feasible supplier within budget, capacity, and risk policy";
  } else if (winnerNeedsReview) {
    status = "review";
    if (preferredSpike && preferredSupplier) {
      reason = `${preferredSupplier.name} price +${Math.round(preferredRisePct)}% exceeds ${policy.riseLimitPct}% limit; review ${winnerMeta.supplier.name}`;
    } else if (timingGapReview) {
      const inboundId = metrics.inbound[0]?.id ?? "inbound PO";
      reason =
        committedInbound > 0
          ? `Delayed ${inboundId} commits ${quantity(material, committedInbound)}; reconcile before buying ${quantity(material, qtyToCover)} replacement`
          : `Inbound delay creates ${quantity(material, timingGap)} timing gap; review reconciliation`;
    } else if (anyUncertainEvidence) {
      reason = `Unconfirmed route evidence affects ${line.name.toLowerCase()} eligibility`;
    } else if (winnerMeta.total > policy.autoLimit) {
      reason = `${money(winnerMeta.total)} exceeds ${money(policy.autoLimit)} auto-approval limit`;
    } else {
      reason = `Medium-risk supplier ${winnerMeta.supplier.name} requires review`;
    }
  } else {
    status = "ready";
    reason = `${winnerMeta.supplier.name} eligible for ${winnerMeta.packs} ${line.packName}${winnerMeta.packs > 1 ? "s" : ""} (${money(winnerMeta.total)})`;
  }

  const signature = [
    qtyToCover,
    metrics.neededBy ?? "none",
    status,
    winnerMeta?.supplier.id ?? "none",
    quotes.map((q) => q.hash).join(","),
  ].join("|");

  const revision = canPreserveRevision
    ? previous.revision
    : (previous?.revision ?? 0) + 1;

  return {
    decision: {
      id: material,
      material,
      shortage: qtyToCover,
      neededBy: metrics.neededBy,
      quotes,
      recommended: winnerMeta?.supplier.id ?? null,
      status,
      reason,
      revision,
    },
    signature,
    uncertainEvidence: anyUncertainEvidence,
    preferredRisePct,
    winnerReview: winnerNeedsReview,
    avoidedOrderValue: 0,
  };
}
