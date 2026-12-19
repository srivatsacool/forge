import {
  bom,
  completed,
  dayEnd,
  money,
  quantity,
  seed,
  shipped,
  slots,
  stock,
  time,
  type Material,
  type Preset,
  type PurchaseOrder,
  type SimulationSnapshot,
  type Supplier,
} from "../../contracts";
import { initializeRun } from "./engine";
import { evaluateMaterialDecision, resolveSupplierRouteState } from "./scoring";
import { MANAGED_MATERIALS, type ManagedMaterial } from "./types";

export interface DemandMathBreakdown {
  material: Material;
  materialName: string;
  unit: string;
  packName: string;
  packSize: number;
  perPump: number;
  remainingPumps: number;
  totalRequired: number;
  onHand: number | null;
  inboundQty: number;
  netShortage: number | null;
  timingGap: number | null;
  qtyToCover: number | null;
  moq: number;
  packsNeeded: number;
  orderedQty: number;
  coverageDays: number | null;
  neededByMinute: number | null;
  formulaSteps: string[];
  formulaSummary: string;
}

export interface EligibilityGateResult {
  id: string;
  label: string;
  passed: boolean;
  actual: string;
  threshold: string;
  detail: string;
}

export interface ScoreFactorBreakdown {
  key: "cost" | "delivery" | "reliability" | "risk" | "quality" | "capacity";
  label: string;
  rawScore: number;
  weightPct: number;
  weightedPoints: number;
  formula: string;
}

export interface CandidateExplanation {
  supplierId: string;
  supplierName: string;
  preferred: boolean;
  eligible: boolean;
  recommended: boolean;
  packs: number;
  unitPrice: number;
  total: number;
  leadMinutes: number;
  etaMinute: number;
  risk: "low" | "medium" | "high";
  routeBlocked: boolean;
  score: number;
  gates: EligibilityGateResult[];
  failedGates: EligibilityGateResult[];
  factors: ScoreFactorBreakdown[];
  priceRisePct: number;
  costVsPreferredPaise: number | null;
  costVsCheapestPaise: number;
  estimatedDay5Pumps: number;
  verdictSummary: string;
}

export interface PolicyGateCheck {
  id: string;
  label: string;
  triggered: boolean;
  status: "pass" | "review" | "block" | "saved";
  actual: string;
  threshold: string;
  detail: string;
}

export interface AiValueImpact {
  headline: string;
  superpower: string;
  verdictKind:
    | "reroute"
    | "save_spike"
    | "prevent_duplicate"
    | "block_bad_data"
    | "auto_fast_track"
    | "covered"
    | "monitor";
  naiveBaseline: {
    label: string;
    costPaise: number | null;
    pumpsShipped: number;
    outcome: string;
  };
  aiRecommended: {
    label: string;
    costPaise: number | null;
    pumpsShipped: number;
    outcome: string;
  };
  pumpsSaved: number;
  rupeesSavedPaise: number;
  costDeltaPaise: number;
  mistakesPrevented: string[];
}

export interface DecisionExplanation {
  material: Material;
  materialName: string;
  policyMode: "normal" | "urgent";
  status: string;
  recommendedSupplierId: string | null;
  recommendedSupplierName: string | null;
  recommendationHeadline: string;
  recommendationWhy: string;
  demandMath: DemandMathBreakdown;
  candidates: CandidateExplanation[];
  policyGates: PolicyGateCheck[];
  valueImpact: AiValueImpact;
}

export interface ShiftAiImpactSummary {
  totalPumpsProtected: number;
  totalRupeesSavedPaise: number;
  duplicateSpendPreventedPaise: number;
  spikeSavingsPaise: number;
  badDataBlocksCount: number;
  policyGatesEnforcedCount: number;
  suppliersEvaluatedCount: number;
  noAiBaseline: {
    shipped: number;
    spentPaise: number;
    note: string;
  };
  guidedVsAutonomousNote: string;
  metricDetails: {
    pumpsProtectedDetail: string;
    spendSavedDetail: string;
    guardrailsDetail: string;
  };
  highlights: Array<{
    material: Material;
    badge: string;
    text: string;
    tone: "ok" | "warn" | "info";
  }>;
}

function isManagedMaterial(material: Material): material is ManagedMaterial {
  return (MANAGED_MATERIALS as readonly string[]).includes(material);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function roundScore(value: number): number {
  return Math.max(0, Math.min(100, round2(value)));
}

function formatDuration(minutes: number): string {
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return `${days}d (${minutes}m)`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours}h (${minutes}m)`;
  }
  return `${minutes}m`;
}

function estimateDay5Pumps(
  snapshot: SimulationSnapshot,
  material: Material,
  available: number | null,
  inbound: PurchaseOrder[],
  extraOrder: { eta: number; quantity: number } | null,
): number {
  if (available === null) return 0;

  const line = bom[material];
  const alreadyDone =
    material === "film" ? shipped(snapshot) : completed(snapshot);
  const remainingTarget = Math.max(0, snapshot.run.target - alreadyDone);
  if (remainingTarget === 0) return snapshot.run.target;

  let stockNow = available;
  let inboundIdx = 0;
  let extraReceived = extraOrder === null;
  let produced = 0;

  const futureSlots = slots.filter((t) => t > snapshot.clock.minute);
  for (const slotMinute of futureSlots) {
    if (produced >= remainingTarget) break;

    while (inboundIdx < inbound.length && inbound[inboundIdx].eta <= slotMinute) {
      const po = inbound[inboundIdx++];
      stockNow += po.quantity - po.received;
    }

    if (!extraReceived && extraOrder && extraOrder.eta <= slotMinute) {
      stockNow += extraOrder.quantity;
      extraReceived = true;
    }

    if (stockNow >= line.perPump) {
      stockNow -= line.perPump;
      produced += 1;
    }
  }

  return Math.min(snapshot.run.target, alreadyDone + produced);
}

function buildFactorBreakdown(params: {
  supplier: Supplier;
  leadMinutes: number;
  effectiveRisk: "low" | "medium" | "high";
  packs: number;
  total: number;
  lowestTotal: number;
  fastestLead: number;
  urgent: boolean;
}): { factors: ScoreFactorBreakdown[]; rawTotal: number } {
  const {
    supplier,
    leadMinutes,
    effectiveRisk,
    packs,
    total,
    lowestTotal,
    fastestLead,
    urgent,
  } = params;

  const safeTotal = total > 0 ? total : 1;
  const safeLowest = lowestTotal > 0 ? lowestTotal : safeTotal;
  const safeLead = leadMinutes > 0 ? leadMinutes : 1;
  const safeFastest = fastestLead > 0 ? fastestLead : safeLead;
  const safePacks = packs > 0 ? packs : 1;

  const costRaw = 100 * (safeLowest / safeTotal);
  const deliveryRaw = urgent ? 100 * (safeFastest / safeLead) : 100;
  const reliabilityRaw = supplier.reliability;
  const riskRaw =
    effectiveRisk === "low" ? 100 : effectiveRisk === "medium" ? 50 : 0;
  const qualityRaw = supplier.quality;
  const capacityRaw = 100 * Math.min(1, supplier.capacity / safePacks);

  const weights = urgent
    ? {
        cost: 15,
        delivery: 40,
        reliability: 15,
        risk: 15,
        quality: 10,
        capacity: 5,
      }
    : {
        cost: 30,
        delivery: 25,
        reliability: 15,
        risk: 15,
        quality: 10,
        capacity: 5,
      };

  const factors: ScoreFactorBreakdown[] = [
    {
      key: "cost",
      label: "Cost",
      rawScore: round2(costRaw),
      weightPct: weights.cost,
      weightedPoints: round2(costRaw * (weights.cost / 100)),
      formula: `100 × (${money(safeLowest)} ÷ ${money(safeTotal)}) × ${weights.cost}%`,
    },
    {
      key: "delivery",
      label: "Delivery",
      rawScore: round2(deliveryRaw),
      weightPct: weights.delivery,
      weightedPoints: round2(deliveryRaw * (weights.delivery / 100)),
      formula: urgent
        ? `100 × (${safeFastest}m ÷ ${safeLead}m) × ${weights.delivery}%`
        : `100 (on-time in normal mode) × ${weights.delivery}%`,
    },
    {
      key: "reliability",
      label: "Reliability",
      rawScore: round2(reliabilityRaw),
      weightPct: weights.reliability,
      weightedPoints: round2(reliabilityRaw * (weights.reliability / 100)),
      formula: `${reliabilityRaw} × ${weights.reliability}%`,
    },
    {
      key: "risk",
      label: "Risk",
      rawScore: round2(riskRaw),
      weightPct: weights.risk,
      weightedPoints: round2(riskRaw * (weights.risk / 100)),
      formula: `${effectiveRisk} (${riskRaw}) × ${weights.risk}%`,
    },
    {
      key: "quality",
      label: "Quality",
      rawScore: round2(qualityRaw),
      weightPct: weights.quality,
      weightedPoints: round2(qualityRaw * (weights.quality / 100)),
      formula: `${qualityRaw} × ${weights.quality}%`,
    },
    {
      key: "capacity",
      label: "Capacity",
      rawScore: round2(capacityRaw),
      weightPct: weights.capacity,
      weightedPoints: round2(capacityRaw * (weights.capacity / 100)),
      formula: `100 × min(1, ${supplier.capacity} ÷ ${safePacks}) × ${weights.capacity}%`,
    },
  ];

  const rawTotal = roundScore(
    (weights.cost / 100) * costRaw +
      (weights.delivery / 100) * deliveryRaw +
      (weights.reliability / 100) * reliabilityRaw +
      (weights.risk / 100) * riskRaw +
      (weights.quality / 100) * qualityRaw +
      (weights.capacity / 100) * capacityRaw,
  );

  return { factors, rawTotal };
}

function buildUnmanagedExplanation(
  snapshot: SimulationSnapshot,
  material: Material,
): DecisionExplanation {
  const line = bom[material];
  const metrics = stock(snapshot, material);
  const policyMode: "normal" | "urgent" = snapshot.policy.urgent
    ? "urgent"
    : "normal";
  const alreadyDone =
    material === "film" ? shipped(snapshot) : completed(snapshot);
  const remainingPumps = Math.max(0, snapshot.run.target - alreadyDone);
  const inboundQty = metrics.inbound.reduce(
    (sum, o) => sum + (o.quantity - o.received),
    0,
  );
  const netShortage = metrics.shortage;
  const timingGap = metrics.gap;
  const qtyToCover =
    netShortage === null || timingGap === null
      ? null
      : Math.max(netShortage, timingGap);
  const packsNeeded =
    qtyToCover !== null && qtyToCover > 0
      ? Math.ceil(qtyToCover / line.packSize)
      : 0;
  const orderedQty = packsNeeded * line.packSize;
  const day5Pumps = estimateDay5Pumps(
    snapshot,
    material,
    metrics.available,
    metrics.inbound,
    null,
  );

  const formulaSteps = [
    `Remaining pumps: ${snapshot.run.target} target − ${alreadyDone} built = ${remainingPumps} pumps`,
    `Total required: ${remainingPumps} × ${quantity(material, line.perPump)} = ${quantity(material, metrics.required)}`,
    `Available stock: ${quantity(material, metrics.available)} on hand + ${quantity(material, inboundQty)} inbound`,
    `Uncovered gap: ${quantity(material, qtyToCover)}`,
  ];

  const formulaSummary =
    qtyToCover === 0
      ? `${line.name} is fully covered (${quantity(material, metrics.available)} on hand vs ${quantity(material, metrics.required)} needed)`
      : `${line.name} gap ${quantity(material, qtyToCover)} (${packsNeeded} ${line.packName}${packsNeeded === 1 ? "" : "s"})`;

  const isCovered = qtyToCover === 0;

  return {
    material,
    materialName: line.name,
    policyMode,
    status: "monitor",
    recommendedSupplierId: null,
    recommendedSupplierName: null,
    recommendationHeadline: isCovered
      ? `${line.name} covered — unmanaged BOM kit`
      : `${line.name} tracked as unmanaged BOM kit`,
    recommendationWhy: isCovered
      ? `${quantity(material, metrics.available)} on hand covers all ${remainingPumps} remaining pumps. No supplier sourcing is configured for this kit.`
      : `Tracked for balance checks only. No managed supplier catalog is configured for ${line.name.toLowerCase()}.`,
    demandMath: {
      material,
      materialName: line.name,
      unit: line.unit,
      packName: line.packName,
      packSize: line.packSize,
      perPump: line.perPump,
      remainingPumps,
      totalRequired: metrics.required,
      onHand: metrics.available,
      inboundQty,
      netShortage,
      timingGap,
      qtyToCover,
      moq: 1,
      packsNeeded,
      orderedQty,
      coverageDays:
        metrics.coverage !== null ? round2(metrics.coverage) : null,
      neededByMinute: metrics.neededBy,
      formulaSteps,
      formulaSummary,
    },
    candidates: [],
    policyGates: [
      {
        id: "autoLimit",
        label: "Auto-order limit",
        triggered: false,
        status: "pass",
        actual: "No order",
        threshold: money(snapshot.policy.autoLimit),
        detail: "Unmanaged BOM kit; no purchase order evaluated.",
      },
      {
        id: "priceRise",
        label: "Price rise cap",
        triggered: false,
        status: "pass",
        actual: "N/A",
        threshold: `${snapshot.policy.riseLimitPct}%`,
        detail: "No supplier quotes for unmanaged BOM kit.",
      },
      {
        id: "unitVerification",
        label: "Unit verification",
        triggered: metrics.available === null,
        status: metrics.available === null ? "block" : "pass",
        actual: metrics.available === null ? "Unverified" : `Verified (${line.unit})`,
        threshold: `Canonical unit (${line.unit})`,
        detail:
          metrics.available === null
            ? "Unverified unit requires confirmation."
            : `Stock recorded in canonical unit (${line.unit}).`,
      },
      {
        id: "duplicatePo",
        label: "Duplicate PO guard",
        triggered: false,
        status: "pass",
        actual: `${metrics.inbound.length} open PO${metrics.inbound.length === 1 ? "" : "s"}`,
        threshold: "No duplicate spend",
        detail: "No duplicate purchase order risk on unmanaged kit.",
      },
      {
        id: "routeRisk",
        label: "Route & evidence risk",
        triggered: false,
        status: "pass",
        actual: "N/A",
        threshold: "Risk < high",
        detail: "No external delivery routes attached to this BOM kit.",
      },
      {
        id: "budget",
        label: "Budget remaining",
        triggered: false,
        status: "pass",
        actual: money(Math.max(0, snapshot.run.budget - snapshot.spent)),
        threshold: money(snapshot.run.budget),
        detail: "No spend proposed for unmanaged BOM kit.",
      },
    ],
    valueImpact: {
      headline: isCovered
        ? `${line.name} stock covers remaining build`
        : `${line.name} is monitored outside active supplier sourcing`,
      superpower: "BOM Balance Guard",
      verdictKind: isCovered ? "covered" : "monitor",
      naiveBaseline: {
        label: "Standard kit tracking",
        costPaise: 0,
        pumpsShipped: day5Pumps,
        outcome: isCovered
          ? `Stock covers ${day5Pumps}/${snapshot.run.target} pumps`
          : `Gap of ${quantity(material, qtyToCover)} monitored`,
      },
      aiRecommended: {
        label: "No PO required",
        costPaise: 0,
        pumpsShipped: day5Pumps,
        outcome: isCovered
          ? `Confirmed ${day5Pumps}/${snapshot.run.target} pumps covered`
          : `No automated order triggered for unmanaged kit`,
      },
      pumpsSaved: 0,
      rupeesSavedPaise: 0,
      costDeltaPaise: 0,
      mistakesPrevented: [],
    },
  };
}

export function explainMaterialDecision(
  snapshot: SimulationSnapshot,
  material: Material,
): DecisionExplanation {
  if (!isManagedMaterial(material)) {
    return buildUnmanagedExplanation(snapshot, material);
  }

  const line = bom[material];
  const policy = snapshot.policy;
  const policyMode: "normal" | "urgent" = policy.urgent ? "urgent" : "normal";
  const minute = snapshot.clock.minute;
  const remainingBudget = Math.max(0, snapshot.run.budget - snapshot.spent);
  const metrics = stock(snapshot, material);
  const existingDecision = snapshot.decisions.find((d) => d.id === material);
  const evaluation = evaluateMaterialDecision(
    snapshot,
    material,
    existingDecision,
  );
  const decision = evaluation.decision;

  const alreadyDone =
    material === "film" ? shipped(snapshot) : completed(snapshot);
  const remainingPumps = Math.max(0, snapshot.run.target - alreadyDone);
  const inboundQty = metrics.inbound.reduce(
    (sum, o) => sum + (o.quantity - o.received),
    0,
  );
  const materialSuppliers = snapshot.suppliers.filter(
    (s) => s.material === material,
  );
  const preferredSupplier = materialSuppliers.find((s) => s.preferred);

  // Case 1: Unverified units (e.g. paint "40 units").
  if (metrics.available === null || metrics.shortage === null) {
    const lot = snapshot.inventory[material];
    const blindPacks = Math.ceil(metrics.required / line.packSize);
    const blindCostPaise = blindPacks * line.lastPrice;
    const formulaSteps = [
      `Remaining pumps: ${snapshot.run.target} target − ${alreadyDone} built = ${remainingPumps} pumps`,
      `Total required: ${remainingPumps} × ${quantity(material, line.perPump)} = ${quantity(material, metrics.required)}`,
      `Available stock: BLOCKED — imported as "${lot.rawValue} ${lot.rawUnit}" (previous unit: "${seed.paintImport.previousUnit}")`,
      `Arithmetic halted until unit is confirmed (L vs drums) to prevent a ${money(blindCostPaise)} blind order`,
    ];

    const policyGates: PolicyGateCheck[] = [
      {
        id: "autoLimit",
        label: "Auto-order limit",
        triggered: false,
        status: "pass",
        actual: "Blocked before sizing",
        threshold: money(policy.autoLimit),
        detail: "No purchase order sized while inventory unit is unverified.",
      },
      {
        id: "priceRise",
        label: "Price rise cap",
        triggered: false,
        status: "pass",
        actual: "N/A",
        threshold: `${policy.riseLimitPct}%`,
        detail: "Deferred until stock unit is verified.",
      },
      {
        id: "unitVerification",
        label: "Unit verification",
        triggered: true,
        status: "block",
        actual: `${lot.rawValue} ${lot.rawUnit} (ambiguous)`,
        threshold: `Verified ${line.unit} / ${seed.paintImport.previousUnit}`,
        detail: `Raw import "${lot.rawValue} ${lot.rawUnit}" differs from previous "${seed.paintImport.previousUnit}"; arithmetic is hard-blocked.`,
      },
      {
        id: "duplicatePo",
        label: "Duplicate PO guard",
        triggered: false,
        status: "pass",
        actual: `${metrics.inbound.length} open PO${metrics.inbound.length === 1 ? "" : "s"}`,
        threshold: "No duplicate spend",
        detail: "Checked before ranking; no conflicting open PO found.",
      },
      {
        id: "routeRisk",
        label: "Route & evidence risk",
        triggered: false,
        status: "pass",
        actual: "Deferred",
        threshold: "Risk < high",
        detail: "Route evaluation resumes once stock unit is confirmed.",
      },
      {
        id: "budget",
        label: "Budget remaining",
        triggered: false,
        status: "pass",
        actual: money(remainingBudget),
        threshold: `>= ${money(blindCostPaise)} if full buy`,
        detail: `${money(remainingBudget)} budget available; blind ${money(blindCostPaise)} spend prevented.`,
      },
    ];

    return {
      material,
      materialName: line.name,
      policyMode,
      status: decision.status,
      recommendedSupplierId: null,
      recommendedSupplierName: null,
      recommendationHeadline: `Blocked: verify ${line.name.toLowerCase()} unit before ordering`,
      recommendationWhy: `Inventory shows raw "${lot.rawValue} ${lot.rawUnit}" (previous import used "${seed.paintImport.previousUnit}"). FORGE refuses to mix unverified units into shortage math to prevent a ${money(blindCostPaise)} blind error.`,
      demandMath: {
        material,
        materialName: line.name,
        unit: line.unit,
        packName: line.packName,
        packSize: line.packSize,
        perPump: line.perPump,
        remainingPumps,
        totalRequired: metrics.required,
        onHand: null,
        inboundQty,
        netShortage: null,
        timingGap: null,
        qtyToCover: null,
        moq: preferredSupplier?.moq ?? 1,
        packsNeeded: 0,
        orderedQty: 0,
        coverageDays: null,
        neededByMinute: null,
        formulaSteps,
        formulaSummary: `Halted — verify "${lot.rawValue} ${lot.rawUnit}" (previous ${seed.paintImport.previousUnit}) before computing shortage`,
      },
      candidates: [],
      policyGates,
      valueImpact: {
        headline: `Blocked blind ${money(blindCostPaise)} order on raw "${lot.rawValue} ${lot.rawUnit}"`,
        superpower: "Data-Integrity Firewall",
        verdictKind: "block_bad_data",
        naiveBaseline: {
          label: `Blind reorder on "${lot.rawValue} ${lot.rawUnit}"`,
          costPaise: blindCostPaise,
          pumpsShipped: 0,
          outcome: `Guesses unit and risks ${money(blindCostPaise)} wrong order or stall`,
        },
        aiRecommended: {
          label: "Hard-block until verified",
          costPaise: 0,
          pumpsShipped: snapshot.run.target,
          outcome: `Halts arithmetic and asks operator to confirm L vs ${seed.paintImport.previousUnit}`,
        },
        pumpsSaved: 0,
        rupeesSavedPaise: 0,
        costDeltaPaise: 0,
        mistakesPrevented: [
          `Prevented mixing ambiguous "${lot.rawValue} ${lot.rawUnit}" into BOM arithmetic`,
          `Avoided blind ${blindPacks} ${line.packName}${blindPacks === 1 ? "" : "s"} (${money(blindCostPaise)}) exposure before verification`,
        ],
      },
    };
  }

  const netShortage = metrics.shortage;
  const timingGap = metrics.gap ?? 0;
  const qtyToCover = Math.max(netShortage, timingGap);
  const rawPacks = qtyToCover > 0 ? Math.ceil(qtyToCover / line.packSize) : 0;
  const defaultMoq =
    materialSuppliers.length > 0
      ? Math.min(...materialSuppliers.map((s) => s.moq))
      : 1;
  const uncoveredWithoutInbound = Math.max(
    0,
    metrics.required - metrics.available,
  );
  const hasInboundTimingGap =
    metrics.inbound.length > 0 &&
    (timingGap > netShortage ||
      (metrics.neededBy !== null &&
        metrics.inbound.some((o) => o.eta > metrics.neededBy!)));

  // Case 2: Fully covered (no shortage and no timing gap) — includes gasket duplicate PO protection!
  if (qtyToCover === 0) {
    const isDuplicateSaved =
      uncoveredWithoutInbound > 0 && metrics.inbound.length > 0;
    const avoidedPaise = isDuplicateSaved
      ? evaluation.avoidedOrderValue > 0
        ? evaluation.avoidedOrderValue
        : Math.ceil(uncoveredWithoutInbound / line.packSize) * line.lastPrice
      : 0;
    const day5Pumps = estimateDay5Pumps(
      snapshot,
      material,
      metrics.available,
      metrics.inbound,
      null,
    );
    const firstPo = metrics.inbound[0];

    const formulaSteps = [
      `Remaining pumps: ${snapshot.run.target} target − ${alreadyDone} built = ${remainingPumps} pumps`,
      `Total required: ${remainingPumps} × ${quantity(material, line.perPump)} = ${quantity(material, metrics.required)}`,
      `Available on hand: ${quantity(material, metrics.available)} (${metrics.coverage!.toFixed(1)} shifts coverage)`,
      ...(metrics.inbound.length > 0
        ? [
            `Open inbound PO${metrics.inbound.length === 1 ? "" : "s"}: ${metrics.inbound.map((o) => `${o.id} (+${quantity(material, o.quantity - o.received)}, arrives ${time(o.eta)})`).join("; ")}`,
          ]
        : []),
      isDuplicateSaved
        ? `Net shortage: 0 — ${firstPo.id} covers ${quantity(material, uncoveredWithoutInbound)} gap, saving ${money(avoidedPaise)}`
        : `Net shortage: 0 — on-hand stock covers all remaining demand`,
    ];

    const policyGates: PolicyGateCheck[] = [
      {
        id: "autoLimit",
        label: "Auto-order limit",
        triggered: false,
        status: "pass",
        actual: money(0),
        threshold: money(policy.autoLimit),
        detail: "No new purchase order needed.",
      },
      {
        id: "priceRise",
        label: "Price rise cap",
        triggered: false,
        status: "pass",
        actual: "0%",
        threshold: `${policy.riseLimitPct}%`,
        detail: "No new spend proposed.",
      },
      {
        id: "unitVerification",
        label: "Unit verification",
        triggered: false,
        status: "pass",
        actual: `Verified (${line.unit})`,
        threshold: `Canonical unit (${line.unit})`,
        detail: `Stock tracked in canonical unit (${line.unit}).`,
      },
      {
        id: "duplicatePo",
        label: "Duplicate PO guard",
        triggered: isDuplicateSaved,
        status: isDuplicateSaved ? "saved" : "pass",
        actual: firstPo
          ? `${firstPo.id} covers ${quantity(material, inboundQty)}`
          : "No open PO",
        threshold: "Prevent duplicate buy",
        detail: isDuplicateSaved
          ? `Detected open ${firstPo.source} PO ${firstPo.id} arriving ${time(firstPo.eta)}; avoided ${money(avoidedPaise)} duplicate order.`
          : "No overlapping open purchase order.",
      },
      {
        id: "routeRisk",
        label: "Route & evidence risk",
        triggered: false,
        status: "pass",
        actual: firstPo ? "Inbound on time" : "Not needed",
        threshold: "Arrives before stockout",
        detail: firstPo
          ? `${firstPo.id} arrives ${time(firstPo.eta)} with no timing gap.`
          : "On-hand stock covers the full horizon.",
      },
      {
        id: "budget",
        label: "Budget remaining",
        triggered: false,
        status: "pass",
        actual: money(remainingBudget),
        threshold: money(snapshot.run.budget),
        detail: isDuplicateSaved
          ? `${money(avoidedPaise)} budget preserved by skipping duplicate PO.`
          : `${money(remainingBudget)} remains available.`,
      },
    ];

    return {
      material,
      materialName: line.name,
      policyMode,
      status: decision.status,
      recommendedSupplierId: null,
      recommendedSupplierName: null,
      recommendationHeadline: isDuplicateSaved
        ? `Hold — open PO ${firstPo.id} saves ${money(avoidedPaise)}`
        : `${line.name} covered — no order needed`,
      recommendationWhy: isDuplicateSaved
        ? `Open ${firstPo.source} PO ${firstPo.id} (${quantity(material, firstPo.quantity - firstPo.received)}, arrives ${time(firstPo.eta)}) already covers the ${quantity(material, uncoveredWithoutInbound)} gap. Placing another order would waste ${money(avoidedPaise)}.`
        : `${quantity(material, metrics.available)} on hand covers all ${remainingPumps} remaining pumps (${quantity(material, metrics.required)} required).`,
      demandMath: {
        material,
        materialName: line.name,
        unit: line.unit,
        packName: line.packName,
        packSize: line.packSize,
        perPump: line.perPump,
        remainingPumps,
        totalRequired: metrics.required,
        onHand: metrics.available,
        inboundQty,
        netShortage: 0,
        timingGap: 0,
        qtyToCover: 0,
        moq: defaultMoq,
        packsNeeded: 0,
        orderedQty: 0,
        coverageDays: round2(metrics.coverage!),
        neededByMinute: null,
        formulaSteps,
        formulaSummary: isDuplicateSaved
          ? `${quantity(material, metrics.available)} on hand + ${quantity(material, inboundQty)} inbound (${firstPo.id}) ≥ ${quantity(material, metrics.required)} required → 0 packs (${money(avoidedPaise)} saved)`
          : `${quantity(material, metrics.available)} on hand ≥ ${quantity(material, metrics.required)} required → 0 packs needed`,
      },
      candidates: [],
      policyGates,
      valueImpact: isDuplicateSaved
        ? {
            headline: `Prevented ${money(avoidedPaise)} duplicate PO (${firstPo.id} already inbound)`,
            superpower: "Duplicate-PO Guard",
            verdictKind: "prevent_duplicate",
            naiveBaseline: {
              label: "Naive reorder without PO check",
              costPaise: avoidedPaise,
              pumpsShipped: day5Pumps,
              outcome: `Duplicates ${firstPo.id} and wastes ${money(avoidedPaise)}`,
            },
            aiRecommended: {
              label: `Hold — keep ${firstPo.id}`,
              costPaise: 0,
              pumpsShipped: day5Pumps,
              outcome: `Reconciles open PO arriving ${time(firstPo.eta)}; ₹0 wasted`,
            },
            pumpsSaved: 0,
            rupeesSavedPaise: avoidedPaise,
            costDeltaPaise: -avoidedPaise,
            mistakesPrevented: [
              `Caught open ${firstPo.source} PO ${firstPo.id} (${quantity(material, firstPo.quantity - firstPo.received)}) before duplicate ordering`,
              `Saved ${money(avoidedPaise)} in redundant procurement spend`,
            ],
          }
        : {
            headline: `${line.name} covered (${day5Pumps}/${snapshot.run.target} pumps)`,
            superpower: "Demand Reconciliation",
            verdictKind: "covered",
            naiveBaseline: {
              label: "No order needed",
              costPaise: 0,
              pumpsShipped: day5Pumps,
              outcome: `Stock covers ${day5Pumps}/${snapshot.run.target} pumps`,
            },
            aiRecommended: {
              label: "No order needed",
              costPaise: 0,
              pumpsShipped: day5Pumps,
              outcome: `Zero unnecessary spend; ${day5Pumps}/${snapshot.run.target} pumps covered`,
            },
            pumpsSaved: 0,
            rupeesSavedPaise: 0,
            costDeltaPaise: 0,
            mistakesPrevented: [],
          },
    };
  }

  // Case 3: Shortage or timing gap exists — evaluate every supplier with exact scoring.ts math.
  const quoteBySupplier = new Map(decision.quotes.map((q) => [q.supplierId, q]));
  let anyUncertainEvidence = false;

  const rawMeta = materialSuppliers.map((supplier) => {
    const routeState = resolveSupplierRouteState(
      supplier,
      snapshot.routes,
      snapshot.evidence,
      minute,
    );
    if (routeState.uncertainEvidence) {
      anyUncertainEvidence = true;
    }

    const packs = Math.max(supplier.moq, rawPacks);
    const total = packs * supplier.price;
    const eta = minute + routeState.leadMinutes;
    const isLate = metrics.neededBy !== null && eta > metrics.neededBy;
    const overCapacity = packs > supplier.capacity;
    const overBudget = total > remainingBudget;
    const highRisk = routeState.effectiveRisk === "high";
    const priceRisePct = round2(
      ((supplier.price - line.lastPrice) * 100) / line.lastPrice,
    );

    const gates: EligibilityGateResult[] = [
      {
        id: "specValid",
        label: "Specification valid",
        passed: supplier.specValid,
        actual: supplier.specValid ? "Valid spec" : "Invalid spec",
        threshold: "Valid BOM spec",
        detail: supplier.specValid
          ? `${supplier.name} matches ${line.name} spec.`
          : `${supplier.name} failed specification validation.`,
      },
      {
        id: "approved",
        label: "Approved supplier",
        passed: supplier.approved,
        actual: supplier.approved ? "Approved" : "Not approved",
        threshold: "Approved vendor list",
        detail: supplier.approved
          ? `${supplier.name} is on the approved vendor list.`
          : `${supplier.name} is not approved for procurement.`,
      },
      {
        id: "capacity",
        label: "Capacity check",
        passed: !overCapacity,
        actual: `${supplier.capacity} ${line.packName}${supplier.capacity === 1 ? "" : "s"}`,
        threshold: `>= ${packs} ${line.packName}${packs === 1 ? "" : "s"}`,
        detail: overCapacity
          ? `Insufficient capacity (${supplier.capacity} < ${packs} required).`
          : `Capacity covers order (${supplier.capacity} >= ${packs}).`,
      },
      {
        id: "risk",
        label: "Route & risk check",
        passed: !highRisk,
        actual: routeState.blocked
          ? `high (route blocked)`
          : routeState.effectiveRisk,
        threshold: "low or medium",
        detail: highRisk
          ? routeState.blocked
            ? `Route blocked by confirmed active risk evidence (${routeState.activeEvidence.map((e) => e.id).join(", ")}).`
            : `Effective supplier risk is high.`
          : routeState.uncertainEvidence
            ? `Unconfirmed evidence active; risk rated ${routeState.effectiveRisk}.`
            : `Effective risk is ${routeState.effectiveRisk}; route open.`,
      },
      {
        id: "onTime",
        label: "On-time delivery",
        passed: !isLate,
        actual: `${time(eta)} (${formatDuration(routeState.leadMinutes)})`,
        threshold:
          metrics.neededBy !== null
            ? `<= ${time(metrics.neededBy)}`
            : "No deadline",
        detail: isLate
          ? `Arrives ${time(eta)}, ${eta - metrics.neededBy!} min late (after needed ${time(metrics.neededBy!)}).`
          : metrics.neededBy !== null
            ? `Arrives ${time(eta)} with ${metrics.neededBy - eta} min buffer before stockout.`
            : `Arrives ${time(eta)}.`,
      },
      {
        id: "budget",
        label: "Budget check",
        passed: !overBudget,
        actual: money(total),
        threshold: `<= ${money(remainingBudget)}`,
        detail: overBudget
          ? `Total ${money(total)} exceeds remaining budget ${money(remainingBudget)}.`
          : `Total ${money(total)} fits within remaining budget ${money(remainingBudget)}.`,
      },
    ];

    const failedGates = gates.filter((g) => !g.passed);
    const eligible = failedGates.length === 0;
    const estimatedDay5Pumps = estimateDay5Pumps(
      snapshot,
      material,
      metrics.available,
      metrics.inbound,
      { eta, quantity: packs * line.packSize },
    );

    return {
      supplier,
      routeState,
      packs,
      total,
      eta,
      priceRisePct,
      gates,
      failedGates,
      eligible,
      estimatedDay5Pumps,
    };
  });

  const feasibleMeta = rawMeta.filter((c) => c.eligible);
  const lowestEligibleTotal =
    feasibleMeta.length > 0
      ? Math.min(...feasibleMeta.map((c) => c.total))
      : Math.min(...rawMeta.map((c) => c.total));
  const fastestEligibleLead =
    feasibleMeta.length > 0
      ? Math.min(...feasibleMeta.map((c) => c.routeState.leadMinutes))
      : Math.min(...rawMeta.map((c) => c.routeState.leadMinutes));
  const cheapestOverallTotal =
    rawMeta.length > 0 ? Math.min(...rawMeta.map((c) => c.total)) : 0;
  const preferredMeta = rawMeta.find((c) => c.supplier.preferred) ?? null;

  const candidatesWithScores: CandidateExplanation[] = rawMeta.map((m) => {
    const { factors, rawTotal } = buildFactorBreakdown({
      supplier: m.supplier,
      leadMinutes: m.routeState.leadMinutes,
      effectiveRisk: m.routeState.effectiveRisk,
      packs: m.packs,
      total: m.total,
      lowestTotal: lowestEligibleTotal,
      fastestLead: fastestEligibleLead,
      urgent: policy.urgent,
    });
    const quote = quoteBySupplier.get(m.supplier.id);
    const score = quote
      ? quote.score
      : m.eligible
        ? rawTotal
        : 0;
    const recommended = decision.recommended === m.supplier.id;
    const costVsPreferredPaise = preferredMeta
      ? m.total - preferredMeta.total
      : null;
    const costVsCheapestPaise = m.total - cheapestOverallTotal;

    let verdictSummary: string;
    if (!m.eligible) {
      const failLabels = m.failedGates.map((g) => g.label.toLowerCase()).join(", ");
      verdictSummary = `Excluded — failed ${failLabels} (${m.estimatedDay5Pumps}/${snapshot.run.target} pumps)`;
    } else if (recommended) {
      verdictSummary = `Recommended (${score.toFixed(1)}/100) — ${m.estimatedDay5Pumps}/${snapshot.run.target} pumps, ${money(m.total)}`;
    } else {
      verdictSummary = `Eligible runner-up (${score.toFixed(1)}/100) — ${money(m.total)}`;
    }

    return {
      supplierId: m.supplier.id,
      supplierName: m.supplier.name,
      preferred: m.supplier.preferred,
      eligible: m.eligible,
      recommended,
      packs: m.packs,
      unitPrice: m.supplier.price,
      total: m.total,
      leadMinutes: m.routeState.leadMinutes,
      etaMinute: m.eta,
      risk: m.routeState.effectiveRisk,
      routeBlocked: m.routeState.blocked,
      score,
      gates: m.gates,
      failedGates: m.failedGates,
      factors,
      priceRisePct: m.priceRisePct,
      costVsPreferredPaise,
      costVsCheapestPaise,
      estimatedDay5Pumps: m.estimatedDay5Pumps,
      verdictSummary,
    };
  });

  // Sort candidates to match scoring.ts ordering (eligible first, score desc, eta asc, id asc).
  const candidates = [...candidatesWithScores].sort((a, b) => {
    if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    if (a.etaMinute !== b.etaMinute) return a.etaMinute - b.etaMinute;
    return a.supplierId < b.supplierId
      ? -1
      : a.supplierId > b.supplierId
        ? 1
        : 0;
  });

  const winner = candidates.find((c) => c.recommended) ?? null;
  const preferredCand = candidates.find((c) => c.preferred) ?? null;
  const demandMoq = winner
    ? rawMeta.find((m) => m.supplier.id === winner.supplierId)!.supplier.moq
    : defaultMoq;
  const packsNeeded = winner ? winner.packs : Math.max(demandMoq, rawPacks);
  const orderedQty = packsNeeded * line.packSize;

  const formulaSteps = [
    `Remaining pumps: ${snapshot.run.target} target − ${alreadyDone} built = ${remainingPumps} pumps`,
    `Total required: ${remainingPumps} × ${quantity(material, line.perPump)} = ${quantity(material, metrics.required)}`,
    `On hand available: ${quantity(material, metrics.available)} (${metrics.coverage!.toFixed(1)} shifts coverage)`,
    `Inbound open: ${quantity(material, inboundQty)} (${metrics.inbound.length} PO${metrics.inbound.length === 1 ? "" : "s"})`,
    `Net shortage: ${quantity(material, netShortage)}${timingGap > netShortage ? ` · Timing gap: ${quantity(material, timingGap)}` : ""}`,
    `Packs to buy: ceil(${quantity(material, qtyToCover)} ÷ ${quantity(material, line.packSize)}) = ${rawPacks} (MOQ ${demandMoq} → ${packsNeeded} ${line.packName}${packsNeeded === 1 ? "" : "s"} = ${quantity(material, orderedQty)})`,
  ];

  const formulaSummary = `${quantity(material, metrics.required)} needed − ${quantity(material, metrics.available)} on hand${inboundQty > 0 ? ` − ${quantity(material, inboundQty)} inbound` : ""} = ${quantity(material, qtyToCover)} → ${packsNeeded} ${line.packName}${packsNeeded === 1 ? "" : "s"}`;

  // All 6 policy checks.
  const preferredSpike = preferredCand
    ? (preferredCand.unitPrice - line.lastPrice) * 100 >
      policy.riseLimitPct * line.lastPrice
    : false;
  const winnerSpike = winner
    ? (winner.unitPrice - line.lastPrice) * 100 >
      policy.riseLimitPct * line.lastPrice
    : false;
  const priceRiseTriggered = preferredSpike || winnerSpike;
  const riseDisplayPct = preferredSpike
    ? preferredCand!.priceRisePct
    : winner?.priceRisePct ?? preferredCand?.priceRisePct ?? 0;

  const autoLimitTriggered = winner !== null && winner.total > policy.autoLimit;
  const budgetExceeded =
    winner === null &&
    candidates.length > 0 &&
    candidates.every((c) => c.failedGates.some((g) => g.id === "budget"));
  const preferredRouteBlocked = preferredCand?.routeBlocked ?? false;
  const preferredHighRisk = preferredCand?.risk === "high";
  const winnerMediumRisk = winner?.risk === "medium";
  const routeRiskStatus: PolicyGateCheck["status"] =
    winner === null
      ? "block"
      : preferredRouteBlocked ||
          preferredHighRisk ||
          winnerMediumRisk ||
          anyUncertainEvidence
        ? "review"
        : "pass";

  const policyGates: PolicyGateCheck[] = [
    {
      id: "autoLimit",
      label: "Auto-order limit",
      triggered: autoLimitTriggered,
      status: autoLimitTriggered ? "review" : "pass",
      actual: winner ? money(winner.total) : "No eligible quote",
      threshold: `<= ${money(policy.autoLimit)}`,
      detail: autoLimitTriggered
        ? `Order value ${money(winner!.total)} exceeds auto-approval cap ${money(policy.autoLimit)}.`
        : winner
          ? `Order value ${money(winner.total)} fits within ${money(policy.autoLimit)} auto-approval limit.`
          : "No eligible order exceeds auto-approval limit.",
    },
    {
      id: "priceRise",
      label: "Price rise cap",
      triggered: priceRiseTriggered,
      status: priceRiseTriggered ? "review" : "pass",
      actual: `${riseDisplayPct >= 0 ? "+" : ""}${Math.round(riseDisplayPct)}%`,
      threshold: `<= ${policy.riseLimitPct}%`,
      detail: preferredSpike
        ? `${preferredCand!.supplierName} rose +${Math.round(preferredCand!.priceRisePct)}% vs last price (${money(line.lastPrice)}), exceeding ${policy.riseLimitPct}% cap.`
        : winnerSpike
          ? `${winner!.supplierName} rose +${Math.round(winner!.priceRisePct)}%, exceeding ${policy.riseLimitPct}% cap.`
          : `Price movement (${Math.round(riseDisplayPct)}%) stays within ${policy.riseLimitPct}% policy cap.`,
    },
    {
      id: "unitVerification",
      label: "Unit verification",
      triggered: false,
      status: "pass",
      actual: `Verified (${line.unit})`,
      threshold: `Canonical unit (${line.unit})`,
      detail: `Inventory recorded cleanly in ${line.unit}.`,
    },
    {
      id: "duplicatePo",
      label: "Duplicate PO guard",
      triggered: hasInboundTimingGap,
      status: hasInboundTimingGap ? "review" : "pass",
      actual: hasInboundTimingGap
        ? `${metrics.inbound[0]?.id ?? "inbound PO"} delayed`
        : `${metrics.inbound.length} open PO${metrics.inbound.length === 1 ? "" : "s"}`,
      threshold: "No duplicate buy",
      detail: hasInboundTimingGap
        ? `Inbound order ${metrics.inbound[0]?.id ?? ""} arrives late, creating a ${quantity(material, timingGap)} timing gap — reconcile before buying.`
        : "No overlapping open PO covers this shortage.",
    },
    {
      id: "routeRisk",
      label: "Route & evidence risk",
      triggered: routeRiskStatus !== "pass",
      status: routeRiskStatus,
      actual:
        winner === null
          ? "No feasible route"
          : preferredRouteBlocked
            ? `${preferredCand!.supplierName} blocked`
            : anyUncertainEvidence
              ? "Unconfirmed evidence"
              : winnerMediumRisk
                ? `${winner.supplierName} (medium)`
                : "Low risk · open",
      threshold: "Low risk · verified route",
      detail:
        winner === null
          ? "No supplier passes all risk, route, and on-time constraints."
          : preferredRouteBlocked
            ? `${preferredCand!.supplierName} route is blocked; bypassing via ${winner.supplierName}.`
            : anyUncertainEvidence
              ? "Active route evidence is unconfirmed; human review required."
              : winnerMediumRisk
                ? `Winner ${winner.supplierName} carries medium risk; human review required.`
                : "All active routes for the recommended supplier are open and low risk.",
    },
    {
      id: "budget",
      label: "Budget remaining",
      triggered: budgetExceeded,
      status: budgetExceeded ? "block" : "pass",
      actual: winner
        ? `${money(winner.total)} of ${money(remainingBudget)}`
        : money(remainingBudget),
      threshold: `<= ${money(remainingBudget)}`,
      detail: budgetExceeded
        ? `Every supplier exceeds remaining budget (${money(remainingBudget)}).`
        : winner
          ? `${money(remainingBudget - winner.total)} budget remains after this order.`
          : `${money(remainingBudget)} budget remaining.`,
    },
  ];

  // Build Value Impact comparison against the naive preferred-vendor baseline.
  const noOrderPumps = estimateDay5Pumps(
    snapshot,
    material,
    metrics.available,
    metrics.inbound,
    null,
  );
  const cheaperIneligible = candidates.filter(
    (c) =>
      !c.eligible &&
      winner !== null &&
      c.total < winner.total &&
      c.supplierId !== preferredCand?.supplierId,
  );

  let valueImpact: AiValueImpact;
  let recommendationHeadline: string;
  let recommendationWhy: string;

  if (winner === null) {
    recommendationHeadline = `No eligible supplier for ${line.name.toLowerCase()}`;
    recommendationWhy = decision.reason;
    valueImpact = {
      headline: `Blocked — no supplier satisfies all 6 hard gates`,
      superpower: "Constraint Enforcer",
      verdictKind: "monitor",
      naiveBaseline: {
        label: preferredCand
          ? `Naive preferred (${preferredCand.supplierName})`
          : "No order",
        costPaise: preferredCand?.total ?? 0,
        pumpsShipped: preferredCand?.estimatedDay5Pumps ?? noOrderPumps,
        outcome: preferredCand
          ? `Fails ${preferredCand.failedGates.map((g) => g.label.toLowerCase()).join(", ")}`
          : `Only ${noOrderPumps}/${snapshot.run.target} pumps shipped`,
      },
      aiRecommended: {
        label: "Escalate for exception review",
        costPaise: null,
        pumpsShipped: noOrderPumps,
        outcome: "Refuses to silently place an invalid or late order",
      },
      pumpsSaved: 0,
      rupeesSavedPaise: 0,
      costDeltaPaise: 0,
      mistakesPrevented: candidates
        .filter((c) => !c.eligible)
        .map(
          (c) =>
            `Blocked ${c.supplierName}: ${c.failedGates.map((g) => g.label.toLowerCase()).join(", ")}`,
        ),
    };
  } else if (
    preferredCand &&
    preferredCand.supplierId !== winner.supplierId &&
    !preferredCand.eligible
  ) {
    // Reroute scenario (e.g. film: Flexora flood-blocked, PolyTrail 2d late, WrapNest ships 100/100!)
    const pumpsSaved = Math.max(
      0,
      winner.estimatedDay5Pumps - preferredCand.estimatedDay5Pumps,
    );
    const costDeltaPaise = winner.total - preferredCand.total;
    const mistakes: string[] = [
      `Bypassed ${preferredCand.supplierName} (${preferredCand.failedGates.map((g) => g.label.toLowerCase()).join(", ")} — ${preferredCand.estimatedDay5Pumps}/${snapshot.run.target} pumps)`,
    ];
    for (const alt of cheaperIneligible) {
      mistakes.push(
        `Rejected cheaper ${alt.supplierName} (${money(alt.total)}, ${alt.failedGates.map((g) => g.label.toLowerCase()).join(", ")} — ${alt.estimatedDay5Pumps}/${snapshot.run.target} pumps)`,
      );
    }
    const premiumLabel =
      costDeltaPaise > 0
        ? `+${money(costDeltaPaise)} vs ${preferredCand.supplierName}`
        : `${money(Math.abs(costDeltaPaise))} less than ${preferredCand.supplierName}`;

    recommendationHeadline = `Reroute to ${winner.supplierName} (${winner.estimatedDay5Pumps}/${snapshot.run.target} pumps)`;
    recommendationWhy = `${preferredCand.supplierName} failed ${preferredCand.failedGates.map((g) => g.label.toLowerCase()).join(", ")}. ${winner.supplierName} (${premiumLabel}) keeps production running at ${winner.estimatedDay5Pumps}/${snapshot.run.target} pumps.`;

    valueImpact = {
      headline: `Saved +${pumpsSaved} pumps by rerouting from ${preferredCand.supplierName} to ${winner.supplierName}`,
      superpower: "Disruption Rerouter",
      verdictKind: "reroute",
      naiveBaseline: {
        label: `Naive preferred (${preferredCand.supplierName})`,
        costPaise: preferredCand.total,
        pumpsShipped: preferredCand.estimatedDay5Pumps,
        outcome: `${preferredCand.failedGates.map((g) => g.label).join(" + ")} → ${preferredCand.estimatedDay5Pumps}/${snapshot.run.target} pumps`,
      },
      aiRecommended: {
        label: `${winner.supplierName} (bypass)`,
        costPaise: winner.total,
        pumpsShipped: winner.estimatedDay5Pumps,
        outcome: `${winner.estimatedDay5Pumps}/${snapshot.run.target} pumps (${premiumLabel})`,
      },
      pumpsSaved,
      rupeesSavedPaise: Math.max(0, preferredCand.total - winner.total),
      costDeltaPaise,
      mistakesPrevented: mistakes,
    };
  } else if (
    preferredCand &&
    preferredCand.supplierId !== winner.supplierId &&
    preferredSpike &&
    winner.total < preferredCand.total
  ) {
    // Price-spike scenario (e.g. steel: FerroPeak +22% = ₹36,600 vs AlloyBridge ₹32,400 -> ₹4,200 saved!)
    const savingsPaise = preferredCand.total - winner.total;
    const pumpsSaved = Math.max(
      0,
      winner.estimatedDay5Pumps - preferredCand.estimatedDay5Pumps,
    );
    const mistakes: string[] = [
      `Flagged ${preferredCand.supplierName} +${Math.round(preferredCand.priceRisePct)}% shock (> ${policy.riseLimitPct}% cap) — saved ${money(savingsPaise)}`,
    ];
    for (const alt of cheaperIneligible) {
      mistakes.push(
        `Rejected cheaper ${alt.supplierName} (${money(alt.total)}, ${alt.failedGates.map((g) => g.label.toLowerCase()).join(", ")})`,
      );
    }

    recommendationHeadline = `Switch to ${winner.supplierName} — save ${money(savingsPaise)}`;
    recommendationWhy = `${preferredCand.supplierName} jumped +${Math.round(preferredCand.priceRisePct)}% (${money(preferredCand.total)}), breaching the ${policy.riseLimitPct}% cap. ${winner.supplierName} (${money(winner.total)}) saves ${money(savingsPaise)} and ships ${winner.estimatedDay5Pumps}/${snapshot.run.target} pumps.`;

    valueImpact = {
      headline: `Saved ${money(savingsPaise)} vs shocked ${preferredCand.supplierName} (+${Math.round(preferredCand.priceRisePct)}%)`,
      superpower: "Price-Spike Shield",
      verdictKind: "save_spike",
      naiveBaseline: {
        label: `Naive preferred (${preferredCand.supplierName})`,
        costPaise: preferredCand.total,
        pumpsShipped: preferredCand.estimatedDay5Pumps,
        outcome: `+${Math.round(preferredCand.priceRisePct)}% shock breaches ${policy.riseLimitPct}% cap (${money(preferredCand.total)})`,
      },
      aiRecommended: {
        label: `${winner.supplierName} (review)`,
        costPaise: winner.total,
        pumpsShipped: winner.estimatedDay5Pumps,
        outcome: `Saves ${money(savingsPaise)}; ${winner.estimatedDay5Pumps}/${snapshot.run.target} pumps`,
      },
      pumpsSaved,
      rupeesSavedPaise: savingsPaise,
      costDeltaPaise: -savingsPaise,
      mistakesPrevented: mistakes,
    };
  } else if (decision.status === "ready") {
    // Auto-eligible fast-track scenario (e.g. bearing: AxisMotion ₹28,800 <= ₹50,000, 0% rise, low risk).
    recommendationHeadline = `Auto-eligible: ${winner.supplierName} (${money(winner.total)})`;
    recommendationWhy = `All 6 hard gates and policy checks passed (${money(winner.total)} ≤ ${money(policy.autoLimit)}, ${Math.round(winner.priceRisePct)}% rise, ${winner.risk} risk).`;

    valueImpact = {
      headline: `All 6 gates passed — ${winner.supplierName} auto-eligible (${money(winner.total)})`,
      superpower: "Policy Fast-Track",
      verdictKind: "auto_fast_track",
      naiveBaseline: {
        label: `Manual review (${winner.supplierName})`,
        costPaise: winner.total,
        pumpsShipped: winner.estimatedDay5Pumps,
        outcome: `Slower manual queue for routine low-risk order`,
      },
      aiRecommended: {
        label: `${winner.supplierName} (auto-eligible)`,
        costPaise: winner.total,
        pumpsShipped: winner.estimatedDay5Pumps,
        outcome: `${winner.estimatedDay5Pumps}/${snapshot.run.target} pumps · zero policy breaches`,
      },
      pumpsSaved: 0,
      rupeesSavedPaise: 0,
      costDeltaPaise: 0,
      mistakesPrevented: cheaperIneligible.map(
        (alt) =>
          `Excluded cheaper ${alt.supplierName} (${money(alt.total)}, ${alt.failedGates.map((g) => g.label.toLowerCase()).join(", ")})`,
      ),
    };
  } else {
    recommendationHeadline = `Review ${winner.supplierName} (${money(winner.total)})`;
    recommendationWhy = decision.reason;
    const baseline = preferredCand ?? winner;
    const pumpsSaved = Math.max(
      0,
      winner.estimatedDay5Pumps - baseline.estimatedDay5Pumps,
    );
    const rupeesSavedPaise = Math.max(0, baseline.total - winner.total);

    valueImpact = {
      headline: `${winner.supplierName} recommended for review (${money(winner.total)})`,
      superpower: "Policy Guardrail",
      verdictKind: "monitor",
      naiveBaseline: {
        label: `Naive preferred (${baseline.supplierName})`,
        costPaise: baseline.total,
        pumpsShipped: baseline.estimatedDay5Pumps,
        outcome: `${baseline.estimatedDay5Pumps}/${snapshot.run.target} pumps (${money(baseline.total)})`,
      },
      aiRecommended: {
        label: `${winner.supplierName} (review)`,
        costPaise: winner.total,
        pumpsShipped: winner.estimatedDay5Pumps,
        outcome: decision.reason,
      },
      pumpsSaved,
      rupeesSavedPaise,
      costDeltaPaise: winner.total - baseline.total,
      mistakesPrevented: cheaperIneligible.map(
        (alt) =>
          `Excluded cheaper ${alt.supplierName} (${money(alt.total)}, ${alt.failedGates.map((g) => g.label.toLowerCase()).join(", ")})`,
      ),
    };
  }

  return {
    material,
    materialName: line.name,
    policyMode,
    status: decision.status,
    recommendedSupplierId: winner?.supplierId ?? null,
    recommendedSupplierName: winner?.supplierName ?? null,
    recommendationHeadline,
    recommendationWhy,
    demandMath: {
      material,
      materialName: line.name,
      unit: line.unit,
      packName: line.packName,
      packSize: line.packSize,
      perPump: line.perPump,
      remainingPumps,
      totalRequired: metrics.required,
      onHand: metrics.available,
      inboundQty,
      netShortage,
      timingGap,
      qtyToCover,
      moq: demandMoq,
      packsNeeded,
      orderedQty,
      coverageDays: round2(metrics.coverage!),
      neededByMinute: metrics.neededBy,
      formulaSteps,
      formulaSummary,
    },
    candidates,
    policyGates,
    valueImpact,
  };
}

const NO_AI_BASELINES: Record<
  Preset,
  { shipped: number; spentPaise: number; note: string }
> = {
  film: {
    shipped: 60,
    spentPaise: 360000,
    note: "Flexora flooded — 40 pumps lost",
  },
  bearing: {
    shipped: 40,
    spentPaise: 0,
    note: "Opening 80 bearings run dry after 40 pumps",
  },
  steel: {
    shipped: 100,
    spentPaise: 3660000,
    note: "Naive preferred FerroPeak overpays ₹4,200 (+22% shock)",
  },
  gasket: {
    shipped: 100,
    spentPaise: 480000,
    note: "Naive reorder wastes ₹4,800 duplicating po-manual",
  },
  paint: {
    shipped: 0,
    spentPaise: 1800000,
    note: "Guessing ambiguous '40 units' risks ₹18,000 wrong order or stall",
  },
  monsoon: {
    shipped: 0,
    spentPaise: 4500000,
    note: "Compound bottlenecks halt factory without AI triage",
  },
};

function buildGuidedVsAutonomousNote(
  snapshot: SimulationSnapshot,
  openingOrderIds: Set<string>,
): string {
  const preset = snapshot.run.preset;
  const target = snapshot.run.target;
  const currentShipped = shipped(snapshot);
  const findPlaced = (material: Material) =>
    snapshot.orders.find(
      (o) =>
        o.material === material &&
        o.status !== "cancelled" &&
        !openingOrderIds.has(o.id),
    ) ?? null;
  const supplierNameOf = (id: string) =>
    snapshot.suppliers.find((s) => s.id === id)?.name ?? id;

  switch (preset) {
    case "bearing": {
      const order = findPlaced("bearing");
      if (order && order.supplierId !== "axismotion") {
        return `Guided ordered ${supplierNameOf(order.supplierId)} (${money(order.total)}), while Autonomous auto-ordered AxisMotion at Day 1 · 08:05 (${money(2880000)}) with 0 clicks because it passed all 6 low-risk gates.`;
      }
      return "Both reach 100/100 at ₹28,800 — Guided paused for your 2-step approval, while Autonomous auto-ordered AxisMotion at Day 1 · 08:05 with 0 clicks because it passed all 6 low-risk gates.";
    }
    case "steel": {
      const order = findPlaced("steel");
      if (order && order.supplierId === "ferropeak") {
        return `Autonomous holds for review because FerroPeak's +22% spike breaches the 10% cap — your Guided override accepted FerroPeak (${money(order.total)}) instead of AlloyBridge (₹32,400).`;
      }
      if (order) {
        return "Autonomous holds for review because FerroPeak's +22% spike breaches the 10% cap — your human approval unlocked AlloyBridge and saved ₹4,200.";
      }
      return "Autonomous holds for review because FerroPeak's +22% spike breaches the 10% cap — your human approval unlocks AlloyBridge and saves ₹4,200.";
    }
    case "paint":
      return "Autonomous is hard-blocked on raw '40 units' — human unit clarification is required before any PO can be issued.";
    case "film": {
      const order = findPlaced("film");
      if (order && order.supplierId !== "wrapnest") {
        return `Guided let you override to ${supplierNameOf(order.supplierId)} (${currentShipped}/${target} shipped), whereas Autonomous also flags flooded Flexora and recommends WrapNest (+₹150) for 100/100.`;
      }
      return "Guided let you compare flooded Flexora vs WrapNest (+₹150) and verify 100/100 before dispatching.";
    }
    case "gasket":
      return "Both suppressed duplicate ordering after matching po-manual, saving ₹4,800 with 0 extra spend.";
    case "monsoon":
      return "Autonomous can only handle routine low-risk items; your Guided decisions cleared the compound blockers.";
  }
}

export function summarizeShiftAiImpact(
  snapshot: SimulationSnapshot,
): ShiftAiImpactSummary {
  const preset = snapshot.run.preset;
  const target = snapshot.run.target;
  const currentShipped = shipped(snapshot);
  const shiftEnded = snapshot.clock.minute >= dayEnd(5);
  const noAiBaseline = { ...NO_AI_BASELINES[preset] };

  const openingSnap = initializeRun(
    preset,
    "explain-opening",
    snapshot.run.seed,
    true,
  ).snapshot;
  const openingOrderIds = new Set(openingSnap.orders.map((o) => o.id));

  const anyOrderPlaced = snapshot.orders.some(
    (o) => o.status !== "cancelled" && !openingOrderIds.has(o.id),
  );
  let totalPumpsProtected = 0;
  let totalRupeesSavedPaise = 0;
  let duplicateSpendPreventedPaise = 0;
  let spikeSavingsPaise = 0;
  let badDataBlocksCount = 0;
  let policyGatesEnforcedCount = 0;
  let suppliersEvaluatedCount = 0;

  const spendBreakdownParts: string[] = [];
  const highlights: ShiftAiImpactSummary["highlights"] = [];

  for (const material of MANAGED_MATERIALS) {
    const liveExp = explainMaterialDecision(snapshot, material);
    const openExp = explainMaterialDecision(openingSnap, material);
    const liveImpact = liveExp.valueImpact;
    const openImpact = openExp.valueImpact;

    const placedOrders = snapshot.orders.filter(
      (o) =>
        o.material === material &&
        o.status !== "cancelled" &&
        !openingOrderIds.has(o.id),
    );
    const primaryOrder = placedOrders[0] ?? null;
    const hasPlacedOrder = primaryOrder !== null;

    const primarySupplierName = primaryOrder
      ? (snapshot.suppliers.find((s) => s.id === primaryOrder.supplierId)
          ?.name ?? primaryOrder.supplierId)
      : null;
    const hasApprovedDecision = snapshot.approvals.some(
      (a) =>
        a.decisionId === material &&
        (a.status === "approved" || a.status === "used"),
    );

    const openTriggered = openExp.policyGates.filter((g) => g.triggered).length;
    const liveTriggered = liveExp.policyGates.filter((g) => g.triggered).length;
    const verifiedGates =
      hasPlacedOrder || hasApprovedDecision
        ? Math.max(openExp.policyGates.length, liveExp.policyGates.length)
        : 0;

    suppliersEvaluatedCount += Math.max(
      liveExp.candidates.length,
      openExp.candidates.length,
    );
    policyGatesEnforcedCount += Math.max(
      openTriggered,
      liveTriggered,
      verifiedGates,
    );

    const openingOnHand = openingSnap.inventory[material].onHand;
    const openingPumpsCovered =
      openingOnHand !== null
        ? Math.floor(openingOnHand / bom[material].perPump)
        : 0;
    const openingInbound = stock(openingSnap, material).inbound;

    const projectedOrActualShipped =
      primaryOrder !== null
        ? shiftEnded
          ? currentShipped
          : estimateDay5Pumps(
              openingSnap,
              material,
              openingOnHand,
              openingInbound,
              { eta: primaryOrder.eta, quantity: primaryOrder.quantity },
            )
        : 0;

    let materialPumpsProtected = Math.max(
      liveImpact.pumpsSaved,
      openImpact.pumpsSaved,
    );
    if (openImpact.verdictKind === "reroute" && primaryOrder !== null) {
      // Reroute baseline is the flooded preferred supplier (e.g. 60/100 for film).
      const preferredOpen = openExp.candidates.find((c) => c.preferred);
      const rerouteBase = preferredOpen?.estimatedDay5Pumps ?? 60;
      materialPumpsProtected = Math.max(
        0,
        projectedOrActualShipped - rerouteBase,
      );
    } else if (
      primaryOrder !== null &&
      openingOnHand !== null &&
      openExp.candidates.length > 0
    ) {
      materialPumpsProtected = Math.max(
        materialPumpsProtected,
        Math.max(0, projectedOrActualShipped - openingPumpsCovered),
      );
    }

    // Preserve monsoon's opening baseline (+40 pumps from film reroute) until solved.
    if (preset === "monsoon" && !anyOrderPlaced && !shiftEnded) {
      totalPumpsProtected += liveImpact.pumpsSaved;
    } else {
      totalPumpsProtected += materialPumpsProtected;
    }

    // Duplicate-PO savings (opening explanation or live explanation).
    let materialDupSaved = 0;
    if (liveImpact.verdictKind === "prevent_duplicate") {
      materialDupSaved = liveImpact.rupeesSavedPaise;
    } else if (openImpact.verdictKind === "prevent_duplicate") {
      materialDupSaved = openImpact.rupeesSavedPaise;
    }
    duplicateSpendPreventedPaise += materialDupSaved;

    // Price-spike savings (actual vs preferred opening quote if ordered).
    let materialSpikeSaved = 0;
    if (openImpact.verdictKind === "save_spike") {
      const preferredOpen = openExp.candidates.find((c) => c.preferred);
      if (primaryOrder && preferredOpen) {
        materialSpikeSaved = Math.max(
          0,
          preferredOpen.total - primaryOrder.total,
        );
      } else {
        materialSpikeSaved = Math.max(
          liveImpact.rupeesSavedPaise,
          openImpact.rupeesSavedPaise,
        );
      }
    } else if (liveImpact.verdictKind === "save_spike") {
      materialSpikeSaved = liveImpact.rupeesSavedPaise;
    }
    spikeSavingsPaise += materialSpikeSaved;

    // Rush-order savings when an on-time cheaper vendor was ordered (e.g. AxisMotion vs PrimeSpindle).
    let materialRushSaved = 0;
    let rushVendorName: string | null = null;
    let rushVendorTotal = 0;
    if (primaryOrder && openImpact.verdictKind === "auto_fast_track") {
      const primaryOpen = openExp.candidates.find(
        (c) => c.supplierId === primaryOrder.supplierId,
      );
      const fasterOptions = openExp.candidates
        .filter(
          (c) =>
            c.eligible &&
            c.supplierId !== primaryOrder.supplierId &&
            c.leadMinutes < (primaryOpen?.leadMinutes ?? Infinity) &&
            c.total > primaryOrder.total,
        )
        .sort((a, b) => a.leadMinutes - b.leadMinutes);
      if (fasterOptions.length > 0) {
        const rush = fasterOptions[0];
        materialRushSaved = rush.total - primaryOrder.total;
        rushVendorName = rush.supplierName;
        rushVendorTotal = rush.total;
      }
    }

    totalRupeesSavedPaise +=
      materialDupSaved + materialSpikeSaved + materialRushSaved;

    if (materialSpikeSaved > 0) {
      spendBreakdownParts.push(
        `${money(materialSpikeSaved)} spike avoided on ${bom[material].name.toLowerCase()}`,
      );
    }
    if (materialDupSaved > 0) {
      spendBreakdownParts.push(
        `${money(materialDupSaved)} duplicate PO skipped on ${bom[material].name.toLowerCase()}`,
      );
    }
    if (materialRushSaved > 0 && rushVendorName) {
      spendBreakdownParts.push(
        `${money(materialRushSaved)} vs rush ${rushVendorName} (${money(rushVendorTotal)})`,
      );
    }

    const isBadDataBlock =
      liveImpact.verdictKind === "block_bad_data" ||
      openImpact.verdictKind === "block_bad_data";
    if (isBadDataBlock) {
      badDataBlocksCount += 1;
    }

    // Build highlights using live verdict first, then opening baseline + placed order history.
    if (liveImpact.verdictKind === "prevent_duplicate") {
      highlights.push({
        material,
        badge: `Saved ${money(liveImpact.rupeesSavedPaise)}`,
        text: liveImpact.headline,
        tone: "ok",
      });
    } else if (liveImpact.verdictKind === "save_spike") {
      highlights.push({
        material,
        badge: `Saved ${money(liveImpact.rupeesSavedPaise)}`,
        text: liveImpact.headline,
        tone: "ok",
      });
    } else if (liveImpact.verdictKind === "reroute") {
      highlights.push({
        material,
        badge: `+${liveImpact.pumpsSaved} pumps`,
        text: liveImpact.headline,
        tone: "warn",
      });
    } else if (liveImpact.verdictKind === "block_bad_data") {
      highlights.push({
        material,
        badge: "Blocked",
        text: liveImpact.headline,
        tone: "warn",
      });
    } else if (liveImpact.verdictKind === "auto_fast_track") {
      highlights.push({
        material,
        badge: "Auto-eligible",
        text: liveImpact.headline,
        tone: "info",
      });
    } else if (primaryOrder && primarySupplierName) {
      if (openImpact.verdictKind === "reroute") {
        highlights.push({
          material,
          badge:
            materialPumpsProtected > 0
              ? `+${materialPumpsProtected} pumps`
              : "Rerouted",
          text: `Ordered ${primarySupplierName} (${money(primaryOrder.total)}) after bypassing flooded preferred supplier — ${projectedOrActualShipped}/${target} pumps`,
          tone: materialPumpsProtected > 0 ? "ok" : "warn",
        });
      } else if (openImpact.verdictKind === "save_spike") {
        highlights.push({
          material,
          badge:
            materialSpikeSaved > 0
              ? `Saved ${money(materialSpikeSaved)}`
              : "Override",
          text: `Ordered ${primarySupplierName} (${money(primaryOrder.total)}) vs shocked preferred — ${materialSpikeSaved > 0 ? `saved ${money(materialSpikeSaved)}` : "paid spike premium"}`,
          tone: materialSpikeSaved > 0 ? "ok" : "warn",
        });
      } else if (openImpact.verdictKind === "auto_fast_track") {
        highlights.push({
          material,
          badge:
            materialRushSaved > 0
              ? `Saved ${money(materialRushSaved)}`
              : "Auto-eligible",
          text: `Ordered ${primarySupplierName} (${money(primaryOrder.total)}, 6/6 gates passed)${materialRushSaved > 0 && rushVendorName ? ` — saved ${money(materialRushSaved)} vs rush ${rushVendorName}` : ""}`,
          tone: "ok",
        });
      } else if (openImpact.verdictKind === "block_bad_data") {
        highlights.push({
          material,
          badge: "Unit verified",
          text: `Blocked ambiguous '40 units' until clarified, then ordered ${primarySupplierName} (${money(primaryOrder.total)})`,
          tone: "ok",
        });
      } else {
        highlights.push({
          material,
          badge: "Ordered",
          text: `Ordered ${primarySupplierName} (${money(primaryOrder.total)}) after policy gate verification`,
          tone: "info",
        });
      }
    } else if (openImpact.verdictKind === "prevent_duplicate") {
      highlights.push({
        material,
        badge: `Saved ${money(materialDupSaved)}`,
        text: `Prevented ${money(materialDupSaved)} duplicate PO (po-manual covered demand)`,
        tone: "ok",
      });
    } else if (openImpact.verdictKind === "save_spike") {
      highlights.push({
        material,
        badge: `Saved ${money(materialSpikeSaved)}`,
        text: openImpact.headline,
        tone: "ok",
      });
    } else if (openImpact.verdictKind === "reroute") {
      highlights.push({
        material,
        badge: `+${openImpact.pumpsSaved} pumps`,
        text: openImpact.headline,
        tone: "warn",
      });
    } else if (openImpact.verdictKind === "block_bad_data") {
      highlights.push({
        material,
        badge: "Blocked",
        text: "Blocked ambiguous '40 units' import until human unit clarification",
        tone: "warn",
      });
    } else if (openImpact.verdictKind === "auto_fast_track") {
      highlights.push({
        material,
        badge: "Auto-eligible",
        text: openImpact.headline,
        tone: "info",
      });
    }
  }

  // Ensure any extra avoided spend recorded on the snapshot is reflected accurately.
  if (snapshot.avoided > duplicateSpendPreventedPaise) {
    const extraAvoided = snapshot.avoided - duplicateSpendPreventedPaise;
    duplicateSpendPreventedPaise = snapshot.avoided;
    totalRupeesSavedPaise += extraAvoided;
    spendBreakdownParts.push(`${money(extraAvoided)} avoided PO spend`);
  }

  // For monsoon: show +40 at opening, +100 when solved (all compound blockers cleared or shipped 100/100).
  if (preset === "monsoon") {
    const monsoonShortageMaterials: ManagedMaterial[] = [
      "bearing",
      "steel",
      "film",
    ];
    const allShortagesOrdered = monsoonShortageMaterials.every((m) =>
      snapshot.orders.some(
        (o) =>
          o.material === m &&
          o.status !== "cancelled" &&
          !openingOrderIds.has(o.id),
      ),
    );
    const paintClarified = snapshot.inventory.paint.onHand !== null;
    const isMonsoonSolved =
      (allShortagesOrdered && paintClarified) ||
      (shiftEnded && currentShipped > noAiBaseline.shipped);
    if (isMonsoonSolved) {
      totalPumpsProtected =
        shiftEnded && currentShipped > 0
          ? Math.max(0, currentShipped - noAiBaseline.shipped)
          : target - noAiBaseline.shipped;
    } else if (!anyOrderPlaced && !shiftEnded) {
      totalPumpsProtected = 40;
    }
  }

  // For paint after unit verification + Day 5 completion, reflect pumps shipped vs stalled 0/100 baseline.
  if (
    preset === "paint" &&
    snapshot.inventory.paint.onHand !== null &&
    (shiftEnded || anyOrderPlaced)
  ) {
    totalPumpsProtected = Math.max(
      totalPumpsProtected,
      shiftEnded
        ? Math.max(0, currentShipped - noAiBaseline.shipped)
        : target - noAiBaseline.shipped,
    );
  }

  if (highlights.length === 0) {
    highlights.push({
      material: preset === "monsoon" ? "film" : preset,
      badge: `${currentShipped}/${target} pumps`,
      text: `${policyGatesEnforcedCount} policy gates checked across ${suppliersEvaluatedCount} supplier quotes during the shift`,
      tone: "info",
    });
  }

  const pumpsProtectedDetail =
    preset === "bearing"
      ? `Opening 80 pc covers 40 pumps; securing 120 pc protects +${totalPumpsProtected} pumps vs 40/${target} dry-out.`
      : preset === "film"
        ? `Flooded Flexora loses 40 pumps (${noAiBaseline.shipped}/${target}); rerouting to WrapNest protects +${totalPumpsProtected} pumps.`
        : preset === "steel"
          ? `Opening 40 pc covers 40 pumps; ordering 60 blanks from AlloyBridge protects +${totalPumpsProtected} pumps to reach ${target}/${target}.`
          : preset === "gasket"
            ? `Opening 40 pc + po-manual (60 pc) covers all ${target}/${target} pumps with zero extra orders needed.`
            : preset === "paint"
              ? snapshot.inventory.paint.onHand === null
                ? `Ambiguous '40 units' blocks stock math until clarified; blind ordering risks 0/${target} stall or ₹18,000 waste.`
                : `Clarified stock unit unlocked accurate sizing for ${currentShipped}/${target} pumps vs 0/${target} stalled baseline.`
              : `No-AI baseline halts at ${noAiBaseline.shipped}/${target} pumps; ${totalPumpsProtected === target ? `clearing compound blockers protected +${totalPumpsProtected} pumps.` : `film reroute protects +${totalPumpsProtected} pumps at opening before resolving remaining blockers.`}`;

  const spendSavedDetail =
    spendBreakdownParts.length > 0
      ? `Includes ${spendBreakdownParts.join(" + ")} (${money(totalRupeesSavedPaise)} total).`
      : preset === "film"
        ? `WrapNest adds +₹150 vs flooded Flexora (₹3,750 vs ₹3,600) to avoid losing 40 pumps.`
        : `No extra spend avoided yet; ${money(snapshot.spent)} committed against ${money(snapshot.run.budget)} budget.`;

  const guardrailsDetail = `${policyGatesEnforcedCount} policy & eligibility gate evaluations across ${suppliersEvaluatedCount} supplier quotes (auto-limit, price-rise cap, unit check, duplicate PO, route risk, budget)${badDataBlocksCount > 0 ? `, including ${badDataBlocksCount} hard bad-data block.` : "."}`;

  return {
    totalPumpsProtected,
    totalRupeesSavedPaise,
    duplicateSpendPreventedPaise,
    spikeSavingsPaise,
    badDataBlocksCount,
    policyGatesEnforcedCount,
    suppliersEvaluatedCount,
    noAiBaseline,
    guidedVsAutonomousNote: buildGuidedVsAutonomousNote(
      snapshot,
      openingOrderIds,
    ),
    metricDetails: {
      pumpsProtectedDetail,
      spendSavedDetail,
      guardrailsDetail,
    },
    highlights,
  };
}
