import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  FastForward,
  MapPin,
  Pause,
  Play,
  ShieldAlert,
  Truck,
  XCircle,
} from "lucide-react";
import {
  bom,
  money,
  quantity,
  seed,
  stock,
  time,
  type Action,
  type Approval,
  type Decision,
  type Material,
  type PurchaseOrder,
  type Quote,
  type Result,
  type SimulationSnapshot,
  type Supplier,
} from "../../../contracts";
import { resolveSupplierRouteState } from "../../simulation";
import {
  analyzeRemoteDecision,
  type RemoteDecisionAnalysis,
} from "../../simulation/remote";
import { analyzeWithGeminiDecision } from "../../simulation/geminiBrowser";
import { useInteractionStore, useModelRouting } from "../../interaction";
import { useVisualStore } from "../store";
import { DecisionAiPanel } from "./DecisionAiPanel";
import type { MapAnchorPoint } from "../scene/SupplyMapScene";

interface DecisionsHudProps {
  material: Material;
  snapshot: SimulationSnapshot;
  selectedSupplierId: string | null;
  portConnected: boolean;
  isRemote?: boolean;
  mapAnchorsRef?: React.MutableRefObject<MapAnchorPoint[]>;
  registerMapAnchors?: (fn: () => void) => () => void;
  onSelectSupplier: (supplierId: string) => void;
  onSend: (action: Action) => Promise<Result>;
  onExploreFutures: () => void;
  onOpenSupplyMap: () => void;
  onOpenApprovals: () => void;
  onWatchDelivery?: () => void;
  onSkipToDay5?: () => void;
  nonWebgl?: boolean;
}

function formatDaysLabel(minutes: number): string {
  if (minutes < 1440) {
    const h = Math.max(1, Math.round(minutes / 60));
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  const d = Math.round((minutes / 1440) * 10) / 10;
  return `${d} day${d === 1 ? "" : "s"}`;
}

function formatPackSubtitle(material: Material, packs: number): string {
  const line = bom[material];
  const plural = packs === 1 ? line.packName : `${line.packName}s`;
  // If packName already specifies size (e.g. "100 m roll", "20 L drum"), don't duplicate the unit!
  if (/\d/.test(line.packName)) {
    return `${line.name}  /  ${packs} × ${plural}`;
  }
  const packQty =
    line.unit === "mm"
      ? `${line.packSize / 1000} m`
      : line.unit === "mL"
        ? `${line.packSize / 1000} L`
        : line.packSize > 1
          ? `${line.packSize} pc`
          : "";
  return packQty
    ? `${line.name}  /  ${packs} × ${packQty} ${plural}`
    : `${line.name}  /  ${packs} × ${plural}`;
}

function getDecisionStatusMeta(
  decision: Decision | undefined,
  activeApproval: Approval | null,
  hasSuppliers: boolean,
  guided: boolean,
): { label: string; tone: "warn" | "ok" | "danger"; showPauseIcon?: boolean } {
  if (!hasSuppliers) return { label: "Covered kit", tone: "ok" };
  if (!decision) return { label: "Monitored", tone: "ok" };
  if (activeApproval && decision.status !== "ordered") {
    return { label: "Approved", tone: "ok" };
  }
  switch (decision.status) {
    case "review":
      return { label: "Awaiting review", tone: "warn", showPauseIcon: true };
    case "ready":
      return guided
        ? { label: "Awaiting review", tone: "warn", showPauseIcon: true }
        : { label: "Ready", tone: "ok" };
    case "monitor":
      return { label: "Monitored", tone: "ok" };
    case "clarify":
      return { label: "Clarification required", tone: "warn", showPauseIcon: true };
    case "held":
      return { label: "Held", tone: "warn", showPauseIcon: true };
    case "blocked":
      return { label: "Blocked", tone: "danger" };
    case "rejected":
      return { label: "Rejected", tone: "danger" };
    case "ordered":
      return { label: "Submitted", tone: "ok" };
    case "waiting":
      return { label: "Waiting", tone: "warn", showPauseIcon: true };
    default:
      return { label: decision.status, tone: "warn" };
  }
}

function getQuoteStatusBadge(
  quote: Quote,
  decision: Decision,
  supplier: Supplier | undefined,
): { label: string; tone: "danger" | "ok" | "warn" } {
  if (quote.risk === "high") return { label: "High risk", tone: "danger" };
  if (quote.supplierId === decision.recommended && quote.eligible) {
    return { label: "Recommended", tone: "ok" };
  }
  if (!quote.eligible) {
    if (decision.neededBy !== null && quote.eta > decision.neededBy) {
      return { label: "Too late", tone: "warn" };
    }
    if (supplier && (!supplier.approved || !supplier.specValid)) {
      return { label: "Unapproved", tone: "danger" };
    }
    return { label: "Ineligible", tone: "danger" };
  }
  if (quote.review) return { label: "Needs review", tone: "warn" };
  return { label: "Eligible", tone: "ok" };
}

function findMatchingApproval(
  snapshot: SimulationSnapshot,
  decision: Decision | undefined,
  quote: Quote | undefined,
): { active: Approval | null; staleReason: string | null } {
  if (!decision || !quote) return { active: null, staleReason: null };
  const matches = [...snapshot.approvals]
    .reverse()
    .filter((a) => a.decisionId === decision.id && a.supplierId === quote.supplierId);

  const exact = matches.find(
    (a) =>
      a.status === "approved" &&
      a.revision === decision.revision &&
      a.quoteHash === quote.hash,
  );
  if (exact) {
    if (exact.stopEpoch !== snapshot.run.stopEpoch) {
      return { active: null, staleReason: "Disarmed by agent stop — re-approve required" };
    }
    if (exact.expiresAt <= snapshot.clock.minute) {
      return { active: null, staleReason: "Approval expired (>30 sim min) — re-approve required" };
    }
    return { active: exact, staleReason: null };
  }

  const priorStale = matches.find((a) => a.status === "stale" || a.status === "approved");
  if (priorStale) {
    if (priorStale.quoteHash !== quote.hash || priorStale.revision !== decision.revision) {
      return { active: null, staleReason: "Quote refreshed — re-approve required" };
    }
    return { active: null, staleReason: "Prior approval stale — re-approve required" };
  }
  return { active: null, staleReason: null };
}

export function resolveActiveDecisionSupplier(
  snapshot: SimulationSnapshot,
  material: Material,
  selectedSupplierId: string | null,
): string | null {
  const decision = snapshot.decisions.find((d) => d.material === material);
  const matSuppliers = snapshot.suppliers.filter((s) => s.material === material);
  if (matSuppliers.length === 0) return null;
  if (selectedSupplierId && matSuppliers.some((s) => s.id === selectedSupplierId)) {
    return selectedSupplierId;
  }
  if (decision?.recommended && matSuppliers.some((s) => s.id === decision.recommended)) {
    return decision.recommended;
  }
  return matSuppliers.find((s) => s.preferred)?.id ?? matSuppliers[0].id;
}

export function DecisionsHud({
  material,
  snapshot,
  selectedSupplierId,
  portConnected,
  isRemote = false,
  mapAnchorsRef,
  registerMapAnchors,
  onSelectSupplier,
  onSend,
  onExploreFutures,
  onOpenSupplyMap,
  onOpenApprovals,
  onWatchDelivery,
  onSkipToDay5,
  nonWebgl = false,
}: DecisionsHudProps) {
  const [anchors, setAnchors] = useState<MapAnchorPoint[]>(
    () => mapAnchorsRef?.current ?? [],
  );
  const [showEvidence, setShowEvidence] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [remoteAnalysis, setRemoteAnalysis] = useState<RemoteDecisionAnalysis | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [cancelOrderId, setCancelOrderId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [paintUnit, setPaintUnit] = useState<"L" | "drum">("L");
  const [paintReason, setPaintReason] = useState("");
  const inFlightRef = useRef(false);

  const modelRouting = useModelRouting();
  const isRestrictedFault =
    modelRouting.simulateReconnectFailure ||
    modelRouting.simulateImportError ||
    modelRouting.simulateOfflineFeeds;

  useEffect(() => {
    if (!mapAnchorsRef || !registerMapAnchors) return;
    setAnchors(mapAnchorsRef.current);
    return registerMapAnchors(() => {
      setAnchors([...mapAnchorsRef.current]);
    });
  }, [mapAnchorsRef, registerMapAnchors]);

  // Reset form state when switching material, or honor pending confirmation handoff from Futures
  useEffect(() => {
    setFeedback(null);
    setRejectMode(false);
    setRejectReason("");
    setOverrideReason("");
    setCancelOrderId(null);
    setCancelReason("");
    const pending = useVisualStore.getState().pendingConfirmMaterial;
    if (pending === material) {
      setConfirmOpen(true);
      useVisualStore.getState().setPendingConfirmMaterial(null);
    } else {
      setConfirmOpen(false);
    }
  }, [material]);

  const bomLine = bom[material];
  const st = stock(snapshot, material);
  const lot = snapshot.inventory[material];
  const decision = snapshot.decisions.find((d) => d.material === material);
  const decisionId = decision?.id ?? null;
  const decisionRevision = decision?.revision ?? 0;

  const aiEngineMode = useInteractionStore((s) => s.aiEngineMode);
  const geminiApiKey = useInteractionStore((s) => s.geminiApiKey);

  useEffect(() => {
    if (!decisionId) {
      setRemoteAnalysis(null);
      return;
    }
    let cancelled = false;

    if (isRemote) {
      void analyzeRemoteDecision(snapshot.run.id, decisionId)
        .then((res) => {
          if (cancelled) return;
          setRemoteAnalysis(res);
          if (
            res.advisory.mode === "gemini" &&
            res.recommendedSupplierId &&
            !selectedSupplierId
          ) {
            onSelectSupplier(res.recommendedSupplierId);
          }
        })
        .catch(() => {
          if (!cancelled) setRemoteAnalysis(null);
        });
      return () => {
        cancelled = true;
      };
    }

    if (aiEngineMode === "gemini") {
      void analyzeWithGeminiDecision(snapshot, material, geminiApiKey)
        .then((res) => {
          if (cancelled) return;
          setRemoteAnalysis(res);
          if (
            res.advisory.mode === "gemini" &&
            res.recommendedSupplierId &&
            !selectedSupplierId
          ) {
            onSelectSupplier(res.recommendedSupplierId);
          }
        })
        .catch(() => {
          if (!cancelled) setRemoteAnalysis(null);
        });
      return () => {
        cancelled = true;
      };
    }

    setRemoteAnalysis(null);
    return undefined;
  }, [
    isRemote,
    aiEngineMode,
    geminiApiKey,
    snapshot.run.id,
    decisionId,
    decisionRevision,
    snapshot.run.stopEpoch,
    material,
  ]);
  const matSuppliers = useMemo(
    () => snapshot.suppliers.filter((s) => s.material === material),
    [snapshot.suppliers, material],
  );
  const hasSuppliers = matSuppliers.length > 0;

  const activeSupplierId = resolveActiveDecisionSupplier(
    snapshot,
    material,
    selectedSupplierId,
  );

  // Order quotes in canonical supplier order (Flexora -> WrapNest -> PolyTrail for film)
  const orderedRows = useMemo(() => {
    if (!decision) return [];
    const quoteMap = new Map(decision.quotes.map((q) => [q.supplierId, q]));
    return matSuppliers
      .map((supplier) => {
        const quote = quoteMap.get(supplier.id);
        const routeState = resolveSupplierRouteState(
          supplier,
          snapshot.routes,
          snapshot.evidence,
          snapshot.clock.minute,
        );
        return quote ? { supplier, quote, routeState } : null;
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [decision, matSuppliers, snapshot.routes, snapshot.evidence, snapshot.clock.minute]);

  const selectedRow =
    orderedRows.find((r) => r.supplier.id === activeSupplierId) ?? orderedRows[0] ?? null;
  const preferredRow = orderedRows.find((r) => r.supplier.preferred) ?? null;
  const recommendedRow =
    orderedRows.find((r) => r.supplier.id === decision?.recommended) ?? null;
  const cheapestRow = useMemo(() => {
    if (orderedRows.length === 0) return null;
    return orderedRows.reduce((best, cur) =>
      cur.quote.total < best.quote.total ? cur : best,
    );
  }, [orderedRows]);

  const { active: activeApproval, staleReason } = findMatchingApproval(
    snapshot,
    decision,
    selectedRow?.quote,
  );

  // Clear stale positive/negative feedback whenever stop state, stopEpoch, approval staleness, or selected quote changes
  useEffect(() => {
    setFeedback(null);
  }, [snapshot.run.stopped, snapshot.run.stopEpoch, staleReason, selectedRow?.quote.hash]);

  const openOrdersForMaterial: PurchaseOrder[] = useMemo(
    () =>
      snapshot.orders.filter(
        (o) =>
          o.material === material &&
          (o.status === "confirmed" || o.status === "partial" || o.status === "shipped"),
      ),
    [snapshot.orders, material],
  );

  const statusMeta = getDecisionStatusMeta(
    decision,
    activeApproval,
    hasSuppliers,
    snapshot.run.guided,
  );
  const availableBudget = Math.max(0, snapshot.run.budget - snapshot.spent);

  const isClarify = Boolean(
    hasSuppliers && (decision?.status === "clarify" || lot.onHand === null),
  );
  const isMonitorCovered = Boolean(
    hasSuppliers &&
      !isClarify &&
      decision?.status === "monitor" &&
      (decision.shortage === 0 || openOrdersForMaterial.length > 0),
  );

  const packsToOrder =
    selectedRow?.quote.packs ??
    recommendedRow?.quote.packs ??
    (decision?.shortage && decision.shortage > 0
      ? Math.ceil(decision.shortage / bomLine.packSize)
      : 0);

  // Coverage vs Arrival timeline math
  const coverDaysRaw = st.coverage ?? 0;
  const coverDays = Math.round(coverDaysRaw * 10) / 10;
  const selectedLeadMinutes = selectedRow
    ? Math.max(0, selectedRow.quote.eta - snapshot.clock.minute)
    : 0;
  const selectedLeadDays = Math.round((selectedLeadMinutes / 1440) * 10) / 10;
  const maxTrackDays = Math.max(4, Math.ceil(Math.max(coverDays, selectedLeadDays, 4)));
  const coverPct = Math.min(100, Math.max(6, (coverDays / maxTrackDays) * 100));
  const arrivalPct = Math.min(98, Math.max(4, (selectedLeadDays / maxTrackDays) * 100));
  const isLateArrival = selectedLeadDays > coverDays + 0.05;
  const bufferDays = Math.round((coverDays - selectedLeadDays) * 10) / 10;

  // Dynamic exact-denominator Agent Analysis headline & secondary comparison
  const analysisSummary = useMemo(() => {
    if (!hasSuppliers) {
      return `${bomLine.name} is stocked as a 100-unit internal kit; no external vendor sourcing is required.`;
    }
    if (isClarify) {
      return `Raw inventory import shows ${lot.rawValue} ${lot.rawUnit} (previous unit: ${seed.paintImport.previousUnit}). Verify unit before calculating supplier quotes.`;
    }
    if (isMonitorCovered) {
      const existing = openOrdersForMaterial[0];
      if (existing) {
        const supName =
          snapshot.suppliers.find((s) => s.id === existing.supplierId)?.name ??
          existing.supplierId;
        return `Confirmed ${existing.source} order ${existing.id} with ${supName} covers demand (ETA ${time(existing.eta)}). ${snapshot.avoided > 0 ? `${money(snapshot.avoided)} duplicate spend avoided.` : ""}`;
      }
      return `Current stock covers the remaining shift demand for ${bomLine.name}.`;
    }
    if (!selectedRow) return decision?.reason ?? "No active supplier quotes available.";

    const { supplier, quote, routeState } = selectedRow;
    const pref = preferredRow;
    const cheap = cheapestRow;

    // Exact cost comparison against preferred vendor (or recommended if preferred is selected)
    let costPhrase = `${supplier.name} totals ${money(quote.total)}`;
    if (pref && pref.supplier.id !== supplier.id) {
      const diff = quote.total - pref.quote.total;
      if (diff > 0) {
        costPhrase = `${supplier.name} costs ${money(diff)} more than ${pref.supplier.name}`;
      } else if (diff < 0) {
        costPhrase = `${supplier.name} saves ${money(Math.abs(diff))} vs ${pref.supplier.name}`;
      } else {
        costPhrase = `${supplier.name} matches ${pref.supplier.name} at ${money(quote.total)}`;
      }
    } else if (recommendedRow && recommendedRow.supplier.id !== supplier.id) {
      const diff = recommendedRow.quote.total - quote.total;
      if (diff > 0) {
        costPhrase = `${supplier.name} is ${money(diff)} less than ${recommendedRow.supplier.name}`;
      }
    }

    // Timing / risk outcome phrase
    if (routeState.blocked || quote.risk === "high") {
      const evDetail = routeState.activeEvidence[0]?.summary
        .replace(/\.+$/, "")
        .toLowerCase();
      return `${costPhrase}, but ${evDetail ?? "high route risk"}; blocks auto-ordering (${formatDaysLabel(selectedLeadMinutes)} ETA).`;
    }
    if (isLateArrival) {
      const gapD = Math.round((selectedLeadDays - coverDays) * 10) / 10;
      const cheapNote =
        cheap && recommendedRow && supplier.id === cheap.supplier.id && supplier.id !== recommendedRow.supplier.id
          ? ` (saves ${money(recommendedRow.quote.total - quote.total)} vs ${recommendedRow.supplier.name})`
          : "";
      return `${costPhrase}${cheapNote}, but arrives ${gapD} day${gapD === 1 ? "" : "s"} after stock runs out.`;
    }
    if (
      material === "steel" &&
      pref &&
      pref.quote.total > bomLine.lastPrice * pref.quote.packs * 1.1
    ) {
      return `${costPhrase} (+22% price spike on ${pref.supplier.name} triggered review hold).`;
    }
    if (Math.abs(bufferDays) < 0.15) {
      return `${costPhrase} and arrives as stock runs out.`;
    }
    return `${costPhrase} and arrives with ${bufferDays} day${bufferDays === 1 ? "" : "s"} of buffer.`;
  }, [
    hasSuppliers,
    bomLine.name,
    bomLine.lastPrice,
    isClarify,
    lot.rawValue,
    lot.rawUnit,
    isMonitorCovered,
    openOrdersForMaterial,
    snapshot.suppliers,
    snapshot.avoided,
    selectedRow,
    preferredRow,
    cheapestRow,
    recommendedRow,
    decision?.reason,
    selectedLeadMinutes,
    isLateArrival,
    selectedLeadDays,
    coverDays,
    material,
    bufferDays,
  ]);

  // Policy checks & alerts
  const vendorApproved = Boolean(
    selectedRow?.supplier.approved && selectedRow?.supplier.specValid,
  );
  const withinBudget = selectedRow
    ? selectedRow.quote.total <= availableBudget
    : true;
  const exceedsAutoLimit = selectedRow
    ? selectedRow.quote.total > snapshot.policy.autoLimit
    : false;
  const preferredSpikePct =
    preferredRow && preferredRow.quote.packs > 0
      ? Math.round(
          ((preferredRow.quote.price - bomLine.lastPrice) / bomLine.lastPrice) * 100,
        )
      : 0;
  const priceSpikeTriggered = preferredSpikePct > snapshot.policy.riseLimitPct;

  const policyAlerts: string[] = [];
  if (snapshot.run.stopped) policyAlerts.push("Agent stopped");
  if (isRestrictedFault) policyAlerts.push("Restricted (simulated fault)");
  if (exceedsAutoLimit) {
    policyAlerts.push(`Exceeds ${money(snapshot.policy.autoLimit)} auto limit`);
  }
  if (priceSpikeTriggered) {
    policyAlerts.push(`+${preferredSpikePct}% preferred price spike`);
  }
  if (selectedRow?.quote.risk === "medium") policyAlerts.push("Medium route risk");
  if (staleReason) policyAlerts.push(staleReason);
  if (remoteAnalysis?.advisory.mode === "gemini" && remoteAnalysis.advisory.flagReview) {
    const confPct =
      remoteAnalysis.advisory.confidence != null
        ? `${Math.round(remoteAnalysis.advisory.confidence * 100)}% conf`
        : "review";
    const sevStr =
      remoteAnalysis.advisory.severityScore != null
        ? ` · severity ${remoteAnalysis.advisory.severityScore.toFixed(1)}/3`
        : "";
    policyAlerts.push(`Gemini Decisions (${confPct}${sevStr})`);
  }

  const modelProvenanceText = remoteAnalysis
    ? remoteAnalysis.advisory.mode === "gemini"
      ? `Gemini Decisions (${remoteAnalysis.advisory.modelId} · ${Math.round((remoteAnalysis.advisory.confidence ?? 0) * 100)}% conf · 0 out tokens)`
      : `Deterministic engine${remoteAnalysis.advisory.fallbackReason && remoteAnalysis.advisory.fallbackReason !== "ai_disabled_scripted_mode" ? ` (${remoteAnalysis.advisory.fallbackReason})` : " • Scripted"}`
    : modelRouting.simulateLlmLoss
      ? "Fallback active (LLM unavailable)"
      : modelRouting.mode === "mock"
        ? "Deterministic fallback • Complete"
        : modelRouting.mode === "scripted"
          ? "Reasoning model • Complete"
          : `${modelRouting.selectedModel} • Complete`;

  // Guarded command execution
  async function runGuarded(action: Action): Promise<Result | null> {
    if (!portConnected) {
      setFeedback({
        ok: false,
        text: "Read-only preview — connect simulation engine to execute review commands.",
      });
      return null;
    }
    if (inFlightRef.current) return null;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const res = await onSend(action);
      setFeedback({ ok: res.ok, text: res.message });
      return res;
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  const canApproveSelected = Boolean(
    portConnected &&
      decision &&
      selectedRow &&
      !isClarify &&
      !isMonitorCovered &&
      decision.status !== "ordered" &&
      !snapshot.run.stopped &&
      !isRestrictedFault &&
      vendorApproved &&
      withinBudget &&
      selectedRow.quote.risk !== "high" &&
      selectedRow.quote.packs <= selectedRow.supplier.capacity &&
      (selectedRow.quote.eligible ||
        (isLateArrival && snapshot.policy.allowLate)),
  );

  const needsLateExceptionReason = Boolean(
    selectedRow && !selectedRow.quote.eligible && isLateArrival && snapshot.policy.allowLate,
  );

  const canSubmitSelected = Boolean(
    portConnected &&
      decision &&
      selectedRow &&
      activeApproval &&
      !snapshot.run.stopped &&
      !isRestrictedFault &&
      decision.status !== "ordered" &&
      !submitting,
  );

  const handleHoldOrder = async () => {
    if (!decision || !selectedRow) return;
    await runGuarded({
      type: "review",
      decisionId: decision.id,
      revision: decision.revision,
      supplierId: selectedRow.supplier.id,
      quoteHash: selectedRow.quote.hash,
      action: "hold",
      reason: "Buyer placed order on hold during decision review",
    });
  };

  const handleApprove = async () => {
    if (!decision || !selectedRow) return;
    const reasonText =
      overrideReason.trim() ||
      (needsLateExceptionReason ? "" : "Buyer approved supplier proposal");
    if (needsLateExceptionReason && reasonText.length === 0) {
      setFeedback({
        ok: false,
        text: "Enter a documented reason to approve a late supplier exception.",
      });
      return;
    }
    await runGuarded({
      type: "review",
      decisionId: decision.id,
      revision: decision.revision,
      supplierId: selectedRow.supplier.id,
      quoteHash: selectedRow.quote.hash,
      action: "approve",
      reason: reasonText,
    });
  };

  const handleSubmitOrder = async () => {
    if (!decision || !selectedRow || !activeApproval) return;
    await runGuarded({
      type: "review",
      decisionId: decision.id,
      revision: decision.revision,
      supplierId: selectedRow.supplier.id,
      quoteHash: selectedRow.quote.hash,
      action: "submit",
      reason: activeApproval.reason,
    });
  };

  const handleReject = async () => {
    if (!decision || !selectedRow) return;
    if (!rejectReason.trim()) {
      setFeedback({ ok: false, text: "A rejection reason is required." });
      return;
    }
    const res = await runGuarded({
      type: "review",
      decisionId: decision.id,
      revision: decision.revision,
      supplierId: selectedRow.supplier.id,
      quoteHash: selectedRow.quote.hash,
      action: "reject",
      reason: rejectReason.trim(),
    });
    if (res?.ok) {
      setRejectMode(false);
      setRejectReason("");
    }
  };

  const handleResolvePaint = async () => {
    if (!paintReason.trim()) {
      setFeedback({ ok: false, text: "Enter a verification reason before resolving unit." });
      return;
    }
    const res = await runGuarded({
      type: "resolve",
      unit: paintUnit,
      reason: paintReason.trim(),
    });
    if (res?.ok) {
      setPaintReason("");
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelOrderId) return;
    if (!cancelReason.trim()) {
      setFeedback({ ok: false, text: "Enter a cancellation reason." });
      return;
    }
    const res = await runGuarded({
      type: "cancel",
      orderId: cancelOrderId,
      reason: cancelReason.trim(),
    });
    if (res?.ok) {
      setCancelOrderId(null);
      setCancelReason("");
    }
  };

  const handleToggleUrgent = (nextUrgent: boolean) => {
    void runGuarded({
      type: "policy",
      policy: { ...snapshot.policy, urgent: nextUrgent },
      budget: snapshot.run.budget,
    });
  };

  const handleRadioKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (orderedRows.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      const next = orderedRows[(idx + 1) % orderedRows.length];
      onSelectSupplier(next.supplier.id);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      const prev = orderedRows[(idx - 1 + orderedRows.length) % orderedRows.length];
      onSelectSupplier(prev.supplier.id);
    }
  };

  const latestOpenOrder = openOrdersForMaterial[openOrdersForMaterial.length - 1] ?? null;
  const confirmOrderSupName = latestOpenOrder
    ? snapshot.suppliers.find((s) => s.id === latestOpenOrder.supplierId)?.name ??
      latestOpenOrder.supplierId
    : null;

  const reviewSheet = (
    <aside
      className={`forge-decisions-sheet${nonWebgl ? " is-nonwebgl" : ""}${
        confirmOpen ? " is-confirm-open" : ""
      }`}
      aria-label="Supplier decision review sheet"
      data-testid="decisions-review-sheet"
    >
      {/* Top Header */}
      <header className="forge-dec-header">
        <div>
          <h1 className="forge-dec-title">
            {confirmOpen ? "Review & confirm order" : "Choose a supplier"}
          </h1>
          <div className="forge-dec-subtitle" data-testid="decisions-subtitle">
            {!hasSuppliers
              ? `${bomLine.name}  /  100-unit internal kit stocked`
              : isClarify
                ? `${bomLine.name}  /  Verify unit (${lot.rawValue} ${lot.rawUnit})`
                : isMonitorCovered
                  ? `${bomLine.name}  /  Covered by existing order`
                  : formatPackSubtitle(
                      material,
                      Math.max(
                        1,
                        packsToOrder > 0
                          ? packsToOrder
                          : (latestOpenOrder?.packs ?? 1),
                      ),
                    )}
          </div>
        </div>
        <div
          className={`forge-dec-status is-${statusMeta.tone}`}
          data-testid="decisions-status-pill"
        >
          {statusMeta.showPauseIcon && (
            <Pause size={15} strokeWidth={2.6} aria-hidden="true" />
          )}
          <span>{statusMeta.label}</span>
        </div>
      </header>

      {feedback && (
        <div
          className={`forge-dec-feedback ${feedback.ok ? "is-ok" : "is-error"}`}
          role="status"
          data-testid="decisions-feedback"
        >
          {feedback.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          <span>{feedback.text}</span>
        </div>
      )}

      {decision?.status === "waiting" &&
        (() => {
          const reassessEv = snapshot.pending.find(
            (p) => p.type === "reassess" && p.entityId === decision.id,
          );
          if (!reassessEv) return null;
          return (
            <div
              className="forge-dec-feedback is-ok"
              role="status"
              data-testid="decisions-reassess-banner"
              style={{
                background: "rgba(255, 182, 41, 0.14)",
                borderColor: "rgba(255, 182, 41, 0.45)",
                color: "#ffd982",
              }}
            >
              <Pause size={15} strokeWidth={2.4} aria-hidden="true" />
              <span>
                Reassessment scheduled for {time(reassessEv.simMinute)} — no
                funds committed yet.
              </span>
            </div>
          );
        })()}

      {/* Unmanaged BOM Kit */}
      {!hasSuppliers ? (
        <>
          <DecisionAiPanel
            snapshot={snapshot}
            material={material}
            selectedSupplierId={activeSupplierId}
            remoteAnalysis={remoteAnalysis}
            canChangePolicy={portConnected && !snapshot.run.stopped}
            onToggleUrgent={handleToggleUrgent}
          />
          <div className="forge-dec-special-box" data-testid="decisions-unmanaged-box">
            <div className="forge-dec-special-head">
              <CheckCircle2 size={20} color="#52e7cb" />
              <strong>100-unit internal kit covered</strong>
            </div>
            <p className="forge-dec-analysis-text">
              {bomLine.name} ({quantity(material, st.available)} on hand for{" "}
              {quantity(material, st.required)} total needed) is stocked internally for the run.
              No external vendor quotes are invented for unmanaged BOM kits.
            </p>
            <div className="forge-dec-actions">
              <button
                type="button"
                className="forge-dec-btn-outline"
                onClick={onOpenSupplyMap}
              >
                Back to supply map
              </button>
              <button
                type="button"
                className="forge-dec-btn-primary"
                data-testid="explore-futures-btn"
                onClick={onExploreFutures}
              >
                <span>Explore futures</span>
                <ArrowRight size={19} strokeWidth={2.4} aria-hidden="true" />
              </button>
            </div>
          </div>
        </>
      ) : isClarify ? (
        /* Paint Unit Clarification Inline Block */
        <>
          <DecisionAiPanel
            snapshot={snapshot}
            material={material}
            selectedSupplierId={activeSupplierId}
            remoteAnalysis={remoteAnalysis}
            canChangePolicy={portConnected && !snapshot.run.stopped}
            onToggleUrgent={handleToggleUrgent}
          />
          <div className="forge-dec-special-box" data-testid="paint-clarify-box">
          <div className="forge-dec-special-head">
            <AlertTriangle size={20} color="#ffb629" />
            <strong>Unit verification required before quoting</strong>
          </div>
          <p className="forge-dec-analysis-text">
            Raw inventory import reads{" "}
            <strong>
              {lot.rawValue} {lot.rawUnit}
            </strong>{" "}
            (previous unit: {seed.paintImport.previousUnit}). Confirm the physical container unit
            to unlock verified supplier quotes — unverified quantities never enter arithmetic.
          </p>
          <div className="forge-clarify-options" role="radiogroup" aria-label="Container unit">
            <label className={`forge-clarify-opt${paintUnit === "L" ? " is-active" : ""}`}>
              <input
                type="radio"
                name="paint-unit"
                value="L"
                checked={paintUnit === "L"}
                onChange={() => setPaintUnit("L")}
              />
              <span>
                <strong>40 L (litres)</strong> — short 10 L (1 × 20 L drum needed)
              </span>
            </label>
            <label className={`forge-clarify-opt${paintUnit === "drum" ? " is-active" : ""}`}>
              <input
                type="radio"
                name="paint-unit"
                value="drum"
                checked={paintUnit === "drum"}
                onChange={() => setPaintUnit("drum")}
              />
              <span>
                <strong>40 drums (800 L)</strong> — fully stocked, 0 orders needed
              </span>
            </label>
          </div>
          <label className="forge-dec-field">
            <span>Verification note (required)</span>
            <input
              type="text"
              value={paintReason}
              data-testid="paint-verify-reason"
              placeholder="e.g. Checked receiving slip — 40 × 1 L cans on shelf"
              onChange={(e) => setPaintReason(e.target.value)}
            />
          </label>
          <div className="forge-dec-actions">
            <button
              type="button"
              className="forge-dec-btn-outline"
              onClick={onOpenApprovals}
            >
              Open approvals
            </button>
            <button
              type="button"
              className="forge-dec-btn-primary"
              data-testid="paint-resolve-btn"
              disabled={submitting || !portConnected}
              onClick={() => void handleResolvePaint()}
            >
              <span>Resolve unit &amp; re-evaluate</span>
              <ArrowRight size={18} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </div>
        </>
      ) : confirmOpen && decision && (selectedRow || latestOpenOrder) ? (
        /* Inline Order Confirmation Sheet (persists after submit so operator sees PO confirmation & disabled Submit) */
        <div className="forge-confirm-sheet" data-testid="confirmation-sheet">
          <button
            type="button"
            className="forge-dec-back-link"
            onClick={() => setConfirmOpen(false)}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            <span>Back to supplier comparison</span>
          </button>

          <dl className="forge-confirm-grid">
            <div>
              <dt>Selected supplier</dt>
              <dd>{selectedRow?.supplier.name ?? confirmOrderSupName ?? "—"}</dd>
            </div>
            <div>
              <dt>Quantity &amp; unit</dt>
              <dd>
                {selectedRow ? (
                  <>
                    {selectedRow.quote.packs} × {bomLine.packName}
                    {selectedRow.quote.packs === 1 ? "" : "s"} (
                    {quantity(material, selectedRow.quote.packs * bomLine.packSize)})
                  </>
                ) : latestOpenOrder ? (
                  <>
                    {latestOpenOrder.packs} × {bomLine.packName}
                    {latestOpenOrder.packs === 1 ? "" : "s"} (
                    {quantity(material, latestOpenOrder.quantity)})
                  </>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt>Total spend</dt>
              <dd className="is-num">
                {selectedRow
                  ? money(selectedRow.quote.total)
                  : latestOpenOrder
                    ? money(latestOpenOrder.total)
                    : "—"}
              </dd>
            </div>
            <div>
              <dt>Revised ETA</dt>
              <dd>
                {selectedRow
                  ? `${time(selectedRow.quote.eta)} (${formatDaysLabel(selectedLeadMinutes)})`
                  : latestOpenOrder
                    ? time(latestOpenOrder.eta)
                    : "—"}
              </dd>
            </div>
            <div>
              <dt>Stock buffer</dt>
              <dd className={isLateArrival ? "is-danger-text" : "is-ok-text"}>
                {!selectedRow && latestOpenOrder
                  ? `Inbound PO ${latestOpenOrder.id} confirmed`
                  : isLateArrival
                    ? `${Math.abs(bufferDays)}d shortage gap`
                    : bufferDays <= 0.1
                      ? "0d buffer (arrives at runout)"
                      : `+${bufferDays}d buffer`}
              </dd>
            </div>
            <div>
              <dt>Approval state</dt>
              <dd data-testid="confirm-approval-status">
                {decision.status === "ordered" || (!selectedRow && latestOpenOrder)
                  ? `Order submitted${latestOpenOrder ? ` (${latestOpenOrder.id})` : ""}`
                  : activeApproval
                    ? `Approved · valid until ${time(activeApproval.expiresAt)}`
                    : staleReason ?? "Awaiting buyer approval (30-min validity)"}
              </dd>
            </div>
          </dl>

          {policyAlerts.length > 0 && selectedRow && (
            <div className="forge-dec-alert-strip">
              {policyAlerts.map((msg) => (
                <span key={msg} className="forge-dec-alert-chip">
                  <ShieldAlert size={13} aria-hidden="true" />
                  {msg}
                </span>
              ))}
            </div>
          )}

          {needsLateExceptionReason && (
            <label className="forge-dec-field">
              <span>Late supplier exception reason (required by policy)</span>
              <input
                type="text"
                value={overrideReason}
                placeholder="Document business rationale for accepting late ETA"
                onChange={(e) => setOverrideReason(e.target.value)}
              />
            </label>
          )}

          {/* Clear 2-step Safety Interlock Explainer */}
          {!(decision.status === "ordered" || (!selectedRow && latestOpenOrder)) && (
            <div className="forge-safety-stepper" aria-label="Two-step procurement safety">
              <div className={`forge-safety-step${activeApproval ? " is-done" : " is-active"}`}>
                <strong>1. Authorize (30m lock)</strong>
                <span>Locks quote &amp; hash; Emergency Stop disarms it</span>
              </div>
              <div className={`forge-safety-step${activeApproval ? " is-active" : ""}`}>
                <strong>2. Dispatch PO</strong>
                <span>Commits budget &amp; schedules truck delivery</span>
              </div>
            </div>
          )}

          {/* Post-Order Payoff Strip */}
          {(decision.status === "ordered" || (!selectedRow && latestOpenOrder)) &&
            onWatchDelivery && (
              <div className="forge-payoff-bar" data-testid="post-order-payoff">
                <div className="forge-payoff-copy">
                  <CheckCircle2 size={18} color="#52e7cb" aria-hidden="true" />
                  <div>
                    <strong>
                      PO issued{latestOpenOrder ? ` (${latestOpenOrder.id})` : ""} — ready to watch delivery!
                    </strong>
                    <span>
                      Run the factory clock to see trucks arrive and pumps hit 100 / {snapshot.run.target}.
                    </span>
                  </div>
                </div>
                <div className="forge-payoff-actions">
                  <button
                    type="button"
                    className="forge-primary-cta is-watch"
                    data-testid="confirm-watch-delivery-btn"
                    onClick={onWatchDelivery}
                  >
                    <Play size={15} fill="currentColor" aria-hidden="true" />
                    <span>Watch Delivery (20×)</span>
                  </button>
                  {onSkipToDay5 && (
                    <button
                      type="button"
                      className="forge-outline-btn"
                      data-testid="confirm-skip-day5-btn"
                      onClick={onSkipToDay5}
                    >
                      <FastForward size={14} aria-hidden="true" />
                      <span>Day 5 Report</span>
                    </button>
                  )}
                </div>
              </div>
            )}

          <div className="forge-confirm-btn-row">
            <button
              type="button"
              className="forge-dec-btn-outline is-mint"
              data-testid="confirm-approve-btn"
              disabled={!canApproveSelected || submitting || Boolean(activeApproval)}
              title="Step 1: Lock quote price & hash for 30 simulated minutes without spending yet"
              onClick={() => void handleApprove()}
            >
              <ClipboardCheck size={17} aria-hidden="true" />
              <span>
                {decision.status === "ordered" || (!selectedRow && latestOpenOrder)
                  ? "Used"
                  : activeApproval
                    ? "1. Authorized ✓"
                    : "1. Authorize (30m)"}
              </span>
            </button>
            <button
              type="button"
              className="forge-dec-btn-primary"
              data-testid="confirm-submit-btn"
              disabled={!canSubmitSelected}
              title="Step 2: Commit authorized PO from budget and schedule delivery"
              onClick={() => void handleSubmitOrder()}
            >
              <span>
                {decision.status === "ordered" || (!selectedRow && latestOpenOrder)
                  ? "Order dispatched"
                  : submitting
                    ? "Dispatching…"
                    : "2. Dispatch PO"}
              </span>
              <ArrowRight size={18} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>

          <div className="forge-confirm-secondary">
            <button
              type="button"
              className="forge-text-btn is-danger"
              data-testid="toggle-reject-btn"
              disabled={decision.status === "ordered" || !selectedRow}
              onClick={() => setRejectMode((v) => !v)}
            >
              <XCircle size={14} aria-hidden="true" />
              <span>Reject with reason</span>
            </button>
            <button
              type="button"
              className="forge-text-btn"
              title="Record a competing manual purchase order to test duplicate-PO detection"
              onClick={() => useInteractionStore.getState().openInjectWithKind("manual")}
            >
              <Truck size={14} aria-hidden="true" />
              <span>Manual PO</span>
            </button>
            {openOrdersForMaterial.length > 0 && (
              <button
                type="button"
                className="forge-text-btn is-warn"
                data-testid="toggle-cancel-po-btn"
                onClick={() =>
                  setCancelOrderId((cur) =>
                    cur ? null : openOrdersForMaterial[0].id,
                  )
                }
              >
                <span>Request cancellation ({openOrdersForMaterial[0].id})</span>
              </button>
            )}
          </div>

          {rejectMode && (
            <div className="forge-inline-form" data-testid="reject-form">
              <input
                type="text"
                value={rejectReason}
                data-testid="reject-reason-input"
                placeholder="Required reason for rejecting this proposal"
                onChange={(e) => setRejectReason(e.target.value)}
              />
              <button
                type="button"
                className="forge-dec-btn-danger"
                data-testid="confirm-reject-btn"
                disabled={submitting || !portConnected}
                onClick={() => void handleReject()}
              >
                Reject proposal
              </button>
            </div>
          )}

          {cancelOrderId && (
            <div className="forge-inline-form" data-testid="cancel-po-form">
              <input
                type="text"
                value={cancelReason}
                placeholder={`Reason to request cancellation of ${cancelOrderId}`}
                onChange={(e) => setCancelReason(e.target.value)}
              />
              <button
                type="button"
                className="forge-dec-btn-danger"
                disabled={submitting || !portConnected}
                onClick={() => void handleCancelOrder()}
              >
                Request cancel
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Canonical 04-decisions.png Comparison Sheet */
        <>
          {isMonitorCovered && openOrdersForMaterial.length > 0 && (
            <div className="forge-monitor-banner" data-testid="gasket-monitor-banner">
              <CheckCircle2 size={18} color="#52e7cb" aria-hidden="true" />
              <div>
                <strong>
                  Existing PO {openOrdersForMaterial[0].id} covers demand
                  {snapshot.avoided > 0 ? ` · ${money(snapshot.avoided)} avoided` : ""}
                </strong>
                <div className="forge-monitor-sub">
                  {quantity(
                    material,
                    openOrdersForMaterial[0].quantity - openOrdersForMaterial[0].received,
                  )}{" "}
                  inbound · ETA {time(openOrdersForMaterial[0].eta)} · No duplicate order needed.
                </div>
              </div>
              <button
                type="button"
                className="forge-text-btn is-warn"
                onClick={() => setConfirmOpen(true)}
              >
                Cancel PO
              </button>
            </div>
          )}

          {/* Supplier Comparison Table */}
          <div className="forge-dec-table-wrap">
            <div className="forge-dec-table-head" aria-hidden="true">
              <span />
              <span>Supplier</span>
              <span>Total</span>
              <span>ETA</span>
              <span>Status</span>
            </div>

            <div
              className="forge-dec-rows"
              role="radiogroup"
              aria-label={`Suppliers for ${bomLine.name}`}
            >
              {orderedRows.map(({ supplier, quote }, idx) => {
                const isSelected = selectedRow?.supplier.id === supplier.id;
                const badge = getQuoteStatusBadge(quote, decision!, supplier);
                const leadMinutes = Math.max(0, quote.eta - snapshot.clock.minute);
                const rowTone =
                  isSelected
                    ? badge.tone === "ok"
                      ? "is-selected-mint"
                      : badge.tone === "danger"
                        ? "is-selected-danger"
                        : "is-selected-warn"
                    : "";

                return (
                  <button
                    key={supplier.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    data-testid={`decision-row-${supplier.id}`}
                    className={`forge-dec-row ${rowTone}`}
                    onClick={() => onSelectSupplier(supplier.id)}
                    onKeyDown={(e) => handleRadioKeyDown(e, idx)}
                  >
                    <span
                      className={`forge-dec-radio${isSelected ? ` is-checked is-${badge.tone}` : ""}`}
                      aria-hidden="true"
                    />
                    <span className="forge-dec-supplier-cell">
                      <span
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        <strong>{supplier.name}</strong>
                        <span
                          className={`forge-dec-score-pill ${
                            !quote.eligible
                              ? "is-danger"
                              : quote.supplierId === decision?.recommended
                                ? "is-ok"
                                : "is-warn"
                          }`}
                        >
                          {quote.eligible
                            ? `${quote.score.toFixed(1)}/100`
                            : "Disqualified"}
                        </span>
                      </span>
                      <small className="forge-dec-row-impact">
                        {quote.risk === "high"
                          ? "Blocked · ~60/100 pumps"
                          : leadMinutes / 1440 <= coverDays + 0.1
                            ? `On time · ${snapshot.run.target}/${snapshot.run.target} pumps`
                            : `Late · ~${Math.max(
                                20,
                                snapshot.run.target -
                                  Math.ceil(Math.max(0, leadMinutes / 1440 - coverDays)) *
                                    seed.slotsPerShift,
                              )}/${snapshot.run.target} pumps`}
                      </small>
                    </span>
                    <span className="forge-dec-num">{money(quote.total)}</span>
                    <span className="forge-dec-eta">{formatDaysLabel(leadMinutes)}</span>
                    <span className={`forge-dec-row-status is-${badge.tone}`}>
                      {badge.label}
                      {remoteAnalysis?.advisory.mode === "gemini" &&
                      typeof remoteAnalysis.advisory.candidateProbabilities[supplier.id] ===
                        "number"
                        ? ` · ${Math.round(remoteAnalysis.advisory.candidateProbabilities[supplier.id] * 100)}%`
                        : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <DecisionAiPanel
            snapshot={snapshot}
            material={material}
            selectedSupplierId={activeSupplierId}
            remoteAnalysis={remoteAnalysis}
            canChangePolicy={portConnected && !snapshot.run.stopped}
            onToggleUrgent={handleToggleUrgent}
          />

          {/* Agent Analysis & Coverage vs Arrival Timeline */}
          <section className="forge-dec-analysis" aria-label="Agent analysis">
            <div className="forge-dec-analysis-head">
              <Activity size={20} color="#52e7cb" aria-hidden="true" />
              <h2>Agent analysis</h2>
            </div>

            <p className="forge-dec-analysis-text" data-testid="decisions-analysis-text">
              {analysisSummary}
              {remoteAnalysis?.advisory.mode === "gemini"
                ? ` ${remoteAnalysis.advisory.buyerSummary}`
                : ""}
            </p>

            {/* Coverage vs Arrival Timeline Bar (matches 04-decisions.png) */}
            <div className="forge-timeline-wrap" data-testid="coverage-timeline">
              <div
                className={`forge-arrival-pill${isLateArrival ? " is-late" : ""}`}
                style={{ "--arrival-position": `${arrivalPct}%` } as CSSProperties}
              >
                {isLateArrival ? "Late arrival" : "Arrival"}
              </div>
              <div className="forge-timeline-track">
                <div
                  className="forge-timeline-cover"
                  style={{ width: `${coverPct}%` }}
                />
                {isLateArrival && (
                  <div
                    className="forge-timeline-gap"
                    style={{
                      left: `${coverPct}%`,
                      width: `${Math.max(4, arrivalPct - coverPct)}%`,
                    }}
                  />
                )}
                <div
                  className={`forge-timeline-dot${isLateArrival ? " is-late" : ""}`}
                  style={{ left: `${arrivalPct}%` }}
                />
              </div>
              <div className="forge-timeline-ticks">
                <div
                  className="forge-tick-span"
                  style={{ width: `${coverPct}%` }}
                  title={`Current stock covers ${coverDays} day${coverDays === 1 ? "" : "s"}`}
                >
                  <span className="forge-tick-line" />
                  <span className="forge-tick-val">
                    Cover {coverDays}d
                  </span>
                  <span className="forge-tick-line" />
                </div>
                <div
                  className="forge-tick-span"
                  style={{ width: `${Math.max(12, 100 - coverPct)}%` }}
                  title={
                    isLateArrival
                      ? `Selected supplier arrives in ${selectedLeadDays}d (${Math.abs(bufferDays)}d late vs cover)`
                      : `Selected supplier arrives in ${selectedLeadDays}d (${bufferDays}d buffer before runout)`
                  }
                >
                  <span className="forge-tick-line" />
                  <span className="forge-tick-val">
                    {isLateArrival
                      ? `ETA ${selectedLeadDays}d (+${Math.abs(bufferDays)}d gap)`
                      : `ETA ${selectedLeadDays}d`}
                  </span>
                  <span className="forge-tick-line" />
                </div>
              </div>
            </div>
          </section>

          {/* Policy & Provenance Strip */}
          <div className="forge-dec-policy-bar">
            <div className="forge-dec-checks">
              <span className={`forge-check-item ${vendorApproved ? "is-ok" : "is-bad"}`}>
                {vendorApproved ? (
                  <CheckCircle2 size={17} color="#52e7cb" aria-hidden="true" />
                ) : (
                  <XCircle size={17} color="#ef5252" aria-hidden="true" />
                )}
                <span>Approved vendor</span>
              </span>
              <span className="forge-policy-sep" aria-hidden="true" />
              <span className={`forge-check-item ${withinBudget ? "is-ok" : "is-bad"}`}>
                {withinBudget ? (
                  <CheckCircle2 size={17} color="#52e7cb" aria-hidden="true" />
                ) : (
                  <XCircle size={17} color="#ef5252" aria-hidden="true" />
                )}
                <span>Within budget</span>
              </span>
            </div>
            <span className="forge-model-status" data-testid="decisions-model-status">
              {modelProvenanceText}
            </span>
          </div>

          {policyAlerts.length > 0 && (
            <div className="forge-dec-alert-strip">
              {policyAlerts.map((msg) => (
                <span key={msg} className="forge-dec-alert-chip">
                  <ShieldAlert size={13} aria-hidden="true" />
                  {msg}
                </span>
              ))}
            </div>
          )}

          {/* Compact Utility Strip: Evidence & Scoring + Hold Order */}
          <div className="forge-dec-util-row">
            <button
              type="button"
              className="forge-text-btn"
              data-testid="toggle-evidence-btn"
              aria-expanded={showEvidence}
              onClick={() => setShowEvidence((v) => !v)}
            >
              <span>Evidence &amp; scoring</span>
              {showEvidence ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            <button
              type="button"
              className="forge-text-btn"
              data-testid="hold-order-btn"
              disabled={
                submitting ||
                !portConnected ||
                !selectedRow ||
                isMonitorCovered ||
                decision?.status === "ordered"
              }
              title="Pause ordering for this decision without rejecting or spending"
              onClick={() => void handleHoldOrder()}
            >
              <Pause size={13} aria-hidden="true" />
              <span>{decision?.status === "held" ? "Order held" : "Hold order"}</span>
            </button>
          </div>

          {showEvidence && selectedRow && (
            <div className="forge-evidence-drawer" data-testid="decisions-evidence-detail">
              <div className="forge-ev-row">
                <span>Deterministic score</span>
                <strong>{Math.round(selectedRow.quote.score)} / 100</strong>
              </div>
              {selectedRow.routeState.activeEvidence[0] && (
                <div className="forge-ev-row">
                  <span>Active evidence</span>
                  <span>
                    {selectedRow.routeState.activeEvidence[0].source} · valid until{" "}
                    {time(selectedRow.routeState.activeEvidence[0].expiresAt)} (
                    {selectedRow.routeState.activeEvidence[0].mode})
                  </span>
                </div>
              )}
              {cheapestRow && selectedRow.supplier.id !== cheapestRow.supplier.id && (
                <div className="forge-ev-row">
                  <span>Delta vs cheapest ({cheapestRow.supplier.name})</span>
                  <strong>
                    +{money(selectedRow.quote.total - cheapestRow.quote.total)}
                  </strong>
                </div>
              )}
              {selectedRow.quote.reasons.length > 0 && (
                <div className="forge-ev-reasons">
                  {selectedRow.quote.reasons.map((r, i) => (
                    <span key={i} className="forge-ev-tag">
                      {r}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Primary Action Footer: Order Now vs Preview 3D Futures (or Watch Delivery once covered/ordered) */}
          <div className="forge-dec-actions">
            {isMonitorCovered || decision?.status === "ordered" ? (
              <>
                {onSkipToDay5 && (
                  <button
                    type="button"
                    className="forge-dec-btn-outline"
                    data-testid="decisions-skip-scorecard-btn"
                    onClick={onSkipToDay5}
                  >
                    <FastForward size={16} aria-hidden="true" />
                    <span>Day 5 Report</span>
                  </button>
                )}
                {onWatchDelivery ? (
                  <button
                    type="button"
                    className="forge-dec-btn-primary is-watch"
                    data-testid="decisions-watch-delivery-btn"
                    onClick={onWatchDelivery}
                  >
                    <Play size={16} fill="currentColor" aria-hidden="true" />
                    <span>Watch Delivery (20×)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="forge-dec-btn-primary"
                    data-testid="explore-futures-btn"
                    onClick={onExploreFutures}
                  >
                    <span>Preview 3D futures</span>
                    <ArrowRight size={20} strokeWidth={2.5} aria-hidden="true" />
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="forge-dec-btn-outline"
                  data-testid="explore-futures-btn"
                  title="Preview Day 1 → Day 5 outcomes side by side in 3D before ordering"
                  onClick={onExploreFutures}
                >
                  <span>Preview 3D futures</span>
                </button>
                <button
                  type="button"
                  className="forge-dec-btn-primary"
                  data-testid="open-confirm-sheet-btn"
                  disabled={!selectedRow}
                  title="Open 2-step safety confirmation (Authorize → Dispatch PO)"
                  onClick={() => setConfirmOpen(true)}
                >
                  <span>
                    {activeApproval
                      ? `Dispatch ${selectedRow?.supplier.name ?? "order"}`
                      : `Review & order ${selectedRow?.supplier.name ?? ""}`}
                  </span>
                  <ArrowRight size={20} strokeWidth={2.5} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        </>
      )}
    </aside>
  );

  if (nonWebgl) {
    return (
      <main className="forge-nonwebgl-decisions" aria-label="Supplier decisions view">
        <section className="forge-nonwebgl-routes-col">
          <h2>Regional supply corridors · {bomLine.name}</h2>
          <p className="forge-nonwebgl-sub">
            WebGL unavailable — interactive route summary synced with review sheet.
          </p>
          <div className="forge-nonwebgl-pin-list">
            {orderedRows.map(({ supplier, quote, routeState }) => {
              const tone =
                routeState.blocked || quote.risk === "high"
                  ? "danger"
                  : supplier.id === decision?.recommended
                    ? "ok"
                    : "warn";
              return (
                <button
                  key={supplier.id}
                  type="button"
                  className={`forge-nonwebgl-corridor is-${tone}${
                    supplier.id === activeSupplierId ? " is-selected" : ""
                  }`}
                  onClick={() => onSelectSupplier(supplier.id)}
                >
                  <MapPin size={16} aria-hidden="true" />
                  <strong>{supplier.name}</strong>
                  <span>{formatDaysLabel(routeState.leadMinutes)}</span>
                  <span>{money(quote.total)}</span>
                </button>
              );
            })}
          </div>
        </section>
        {reviewSheet}
      </main>
    );
  }

  return (
    <>
      {/* Compact colored map pins over the unobstructed left 45% map pane (matches 04-decisions.png) */}
      <div className="forge-map-labels-layer" role="group" aria-label="Supplier map pins">
        {anchors.map((a) => {
          if (a.kind !== "supplier") return null;
          if (a.x < 1 || a.x > 99 || a.y < 3 || a.y > 92) return null;
          const pinTone =
            a.status === "blocked" || a.risk === "high"
              ? "danger"
              : a.status === "detour" || a.risk === "medium"
                ? "warn"
                : "ok";
          return (
            <button
              key={a.id}
              type="button"
              className={`forge-dec-map-pin is-${pinTone}${a.selected ? " is-selected" : ""}`}
              data-covered-on-desktop={a.x > 46.5 ? "true" : undefined}
              data-testid={`decision-map-pin-${a.id}`}
              aria-pressed={a.selected}
              style={{ left: `${a.x}%`, top: `${a.y}%` }}
              onClick={() => onSelectSupplier(a.id)}
            >
              <span className={`forge-pin-drop is-${pinTone}`} aria-hidden="true">
                <MapPin size={14} strokeWidth={2.5} />
              </span>
              <strong>{a.label}</strong>
            </button>
          );
        })}
      </div>

      {reviewSheet}
    </>
  );
}
