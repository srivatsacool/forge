import type { Material, Preset, SimulationSnapshot } from "../../contracts";
import { bom, dayEnd, money, seed, shipped, stock, time } from "../../contracts";
import type { Screen } from "../bridge";
import type { StationId } from "./store";

export interface ScenarioMeta {
  id: Preset;
  order: number;
  label: string;
  shortLabel: string;
  badge: string;
  difficulty: "Start here" | "Core" | "Policy gate" | "Spend guard" | "Data guard" | "Boss level";
  tone: "warn" | "ok" | "danger";
  story: string;
  description: string;
  winCondition: string;
  untreatedImpact: string;
  aiSuperpower: string;
  aiCatchSummary: string;
  focusMaterial: Material;
  focusStation: StationId;
  nextPreset: Preset;
}

export const SCENARIOS: ScenarioMeta[] = [
  {
    id: "film",
    order: 1,
    label: "Film disruption",
    shortLabel: "Film disruption",
    badge: "Flooded route",
    difficulty: "Start here",
    tone: "danger",
    story: "Packaging film runs out after Day 2, and your preferred vendor Flexora's bridge is flooded.",
    description: "East crossing flood blocks Flexora. Compare WrapNest vs PolyTrail across 5 days.",
    winCondition: "Order 3 film rolls from WrapNest so all 100 pumps ship on time.",
    untreatedImpact: "Factory halts on Day 3 — 40+ pumps left unshipped.",
    aiSuperpower: "Route Risk Re-ranking",
    aiCatchSummary: "AI caught flooded bridge → WrapNest saves +40 pumps",
    focusMaterial: "film",
    focusStation: "packaging",
    nextPreset: "bearing",
  },
  {
    id: "bearing",
    order: 2,
    label: "Normal bearings",
    shortLabel: "Normal bearings",
    badge: "Auto-eligible",
    difficulty: "Core",
    tone: "ok",
    story: "Routine bearing shortage with low-risk vendor AxisMotion within auto-order limits.",
    description: "Routine bearing shortage eligible for low-risk autonomous ordering from AxisMotion.",
    winCondition: "Approve AxisMotion (₹28,800) or test Autonomous mode to ship 100/100.",
    untreatedImpact: "Assembly line runs out of bearings mid-week.",
    aiSuperpower: "Safe Auto-Ordering",
    aiCatchSummary: "AI verified low risk → AxisMotion auto-eligible at ₹28,800",
    focusMaterial: "bearing",
    focusStation: "assembly",
    nextPreset: "steel",
  },
  {
    id: "steel",
    order: 3,
    label: "Steel shock (+22%)",
    shortLabel: "Steel +22% shock",
    badge: "Policy gate",
    difficulty: "Policy gate",
    tone: "warn",
    story: "Preferred vendor FerroPeak hiked steel prices by +22%, triggering the >10% mandatory review gate.",
    description: "Preferred supplier FerroPeak spiked +22% (>10% limit). Mandatory buyer review.",
    winCondition: "Switch to AlloyBridge (₹32,400) to save ₹4,200 and ship 100/100 pumps.",
    untreatedImpact: "Overpay ₹4,200 or stall assembly on Day 3.",
    aiSuperpower: "Price-Spike Guardrail",
    aiCatchSummary: "AI flagged +22% spike (>10% cap) → AlloyBridge saves ₹4,200",
    focusMaterial: "steel",
    focusStation: "conveyor",
    nextPreset: "gasket",
  },
  {
    id: "gasket",
    order: 4,
    label: "Duplicate gasket PO",
    shortLabel: "Duplicate PO",
    badge: "₹4,800 saved",
    difficulty: "Spend guard",
    tone: "ok",
    story: "Gasket stock looks low, but a buyer already placed manual PO 'po-manual' arriving tomorrow.",
    description: "An existing manual PO already covers gaskets. Agent monitors and avoids duplicate spend.",
    winCondition: "Verify the AI suppressed duplicate spend (₹4,800 saved) and run the shift.",
    untreatedImpact: "A naive agent would double-order and waste ₹4,800.",
    aiSuperpower: "Duplicate-PO Suppression",
    aiCatchSummary: "AI matched manual PO po-manual → avoids ₹4,800 duplicate",
    focusMaterial: "gasket",
    focusStation: "racking",
    nextPreset: "paint",
  },
  {
    id: "paint",
    order: 5,
    label: "Paint unit ambiguity",
    shortLabel: "Paint unit check",
    badge: "Clarify unit",
    difficulty: "Data guard",
    tone: "warn",
    story: "Imported stock reads '40 units' with no unit label. Is that 40 Litres (shortage) or 40 Drums (plenty)?",
    description: "Raw import says 40 'units' without L vs drum. Blocks ordering until buyer clarifies.",
    winCondition: "Clarify 40 L vs 40 drums — ordering is hard-blocked until you verify.",
    untreatedImpact: "Ordering blindly risks buying ₹18,000 of unnecessary paint or running dry.",
    aiSuperpower: "Ambiguous-Data Hard Block",
    aiCatchSummary: "AI blocked ordering on ambiguous '40 units' (L vs drums)",
    focusMaterial: "paint",
    focusStation: "dock",
    nextPreset: "monsoon",
  },
  {
    id: "monsoon",
    order: 6,
    label: "Monsoon crisis",
    shortLabel: "Monsoon crisis",
    badge: "5 simultaneous",
    difficulty: "Boss level",
    tone: "danger",
    story: "All 5 disruptions hit together: flooded bridge, +22% steel spike, low bearings, ambiguous paint & manual gasket PO.",
    description: "Compound crisis: flooded route, steel shock, low bearings, duplicate PO & unverified paint.",
    winCondition: "Clear every blocker in the Crisis Checklist to get all 100 pumps out the door.",
    untreatedImpact: "Zero pumps ship until all compound bottlenecks are resolved.",
    aiSuperpower: "Multi-Crisis Triage",
    aiCatchSummary: "AI ranked 5 simultaneous blockers so 100/100 pumps stay on track",
    focusMaterial: "film",
    focusStation: "packaging",
    nextPreset: "film",
  },
];

export const SCENARIO_MAP: Record<Preset, ScenarioMeta> = Object.fromEntries(
  SCENARIOS.map((s) => [s.id, s]),
) as Record<Preset, ScenarioMeta>;

export const MATERIAL_TO_STATION: Record<Material, StationId> = {
  film: "packaging",
  bearing: "assembly",
  steel: "conveyor",
  gasket: "racking",
  paint: "dock",
  motor: "assembly",
  impeller: "assembly",
  housing: "forklift",
  fasteners: "workbench",
};

export function resolveScenarioMeta(preset: Preset): ScenarioMeta {
  return SCENARIO_MAP[preset] ?? SCENARIO_MAP.film;
}

export function resolvePrimaryFocusMaterial(snapshot: SimulationSnapshot): Material {
  const presetMeta = resolveScenarioMeta(snapshot.run.preset);

  if (snapshot.run.preset !== "monsoon") {
    return presetMeta.focusMaterial;
  }

  const priorityOrder: Material[] = ["paint", "film", "steel", "bearing", "gasket"];
  for (const mat of priorityOrder) {
    const d = snapshot.decisions.find((item) => item.material === mat);
    if (
      d &&
      (d.status === "clarify" ||
        d.status === "blocked" ||
        d.status === "review" ||
        d.status === "ready" ||
        d.status === "held")
    ) {
      return mat;
    }
  }

  for (const mat of priorityOrder) {
    const st = stock(snapshot, mat);
    if (st.available === null || (st.shortage !== null && st.shortage > 0)) {
      return mat;
    }
  }

  return presetMeta.focusMaterial;
}

export interface CrisisItem {
  material: Material;
  name: string;
  status: "clarify" | "action" | "ordered" | "covered";
  badge: string;
  summary: string;
  station: StationId;
  targetScreen: Screen;
}

export function buildCrisisChecklist(snapshot: SimulationSnapshot): CrisisItem[] {
  const managed: Material[] =
    snapshot.run.preset === "monsoon"
      ? ["paint", "film", "steel", "bearing", "gasket"]
      : [resolveScenarioMeta(snapshot.run.preset).focusMaterial];

  return managed.map((mat) => {
    const line = bom[mat];
    const st = stock(snapshot, mat);
    const decision = snapshot.decisions.find((d) => d.material === mat);
    const openOrders = snapshot.orders.filter(
      (o) =>
        o.material === mat &&
        ["confirmed", "partial", "shipped"].includes(o.status),
    );
    const station = MATERIAL_TO_STATION[mat];

    if (st.available === null || decision?.status === "clarify") {
      const lot = snapshot.inventory[mat];
      return {
        material: mat,
        name: line.name,
        status: "clarify",
        badge: "Clarify unit",
        summary: `Raw count "${lot.rawValue} ${lot.rawUnit}" — verify L vs drums before ordering`,
        station,
        targetScreen: "decisions",
      };
    }

    if (decision?.status === "ordered" || (openOrders.length > 0 && (st.shortage ?? 0) === 0)) {
      const order = openOrders[0];
      if (order?.source === "manual") {
        return {
          material: mat,
          name: line.name,
          status: "covered",
          badge: "Covered · Saved",
          summary: `Manual PO ${order.id} arrives ${time(order.eta)} · ${money(snapshot.avoided)} avoided`,
          station,
          targetScreen: "decisions",
        };
      }
      return {
        material: mat,
        name: line.name,
        status: "ordered",
        badge: "PO inbound",
        summary: order
          ? `Order ${order.id} inbound (ETA ${time(order.eta)})`
          : "Order placed and inbound",
        station,
        targetScreen: "factory",
      };
    }

    if (
      decision &&
      ["review", "ready", "blocked", "held"].includes(decision.status) &&
      (st.shortage === null || st.shortage > 0)
    ) {
      const coverDays =
        st.coverage !== null
          ? `${st.coverage.toLocaleString("en-IN", { maximumFractionDigits: 1 })}d cover`
          : "shortage";
      return {
        material: mat,
        name: line.name,
        status: "action",
        badge: decision.status === "blocked" ? "Blocked" : "Needs decision",
        summary: `${coverDays} · ${decision.reason}`,
        station,
        targetScreen: "decisions",
      };
    }

    return {
      material: mat,
      name: line.name,
      status: "covered",
      badge: "Covered",
      summary: `Stock covers remaining production target`,
      station,
      targetScreen: "decisions",
    };
  });
}

export function listBlockingMaterials(snapshot: SimulationSnapshot): Array<{
  material: Material;
  status: string;
  reason: string;
}> {
  return snapshot.decisions
    .filter(
      (d) =>
        d.status === "clarify" ||
        d.status === "blocked" ||
        d.status === "review" ||
        d.status === "ready" ||
        d.status === "held" ||
        (d.shortage !== null && d.shortage > 0 && d.status !== "ordered"),
    )
    .map((d) => ({
      material: d.material,
      status: d.status,
      reason: d.reason,
    }));
}

export interface SituationSummary {
  tone: "danger" | "warn" | "ok" | "info";
  headline: string;
  detail: string;
  ctaLabel: string;
  ctaKind: "navigate" | "watch" | "scorecard" | "resume";
  ctaScreen?: Screen;
  ctaMaterial?: Material;
}

export function describeSituation(
  snapshot: SimulationSnapshot,
  screen: Screen,
  material: Material,
): SituationSummary {
  const shippedCount = shipped(snapshot);
  const shiftFinished =
    shippedCount >= snapshot.run.target || snapshot.clock.minute >= dayEnd(seed.days);

  if (shiftFinished) {
    return {
      tone: shippedCount >= snapshot.run.target ? "ok" : "warn",
      headline:
        shippedCount >= snapshot.run.target
          ? `Shift complete — ${shippedCount} / ${snapshot.run.target} pumps shipped!`
          : `5-day shift ended — ${shippedCount} / ${snapshot.run.target} pumps shipped.`,
      detail: `Spent ${money(snapshot.spent)} of ${money(snapshot.run.budget)} budget.`,
      ctaLabel: "Open Shift Scorecard",
      ctaKind: "scorecard",
    };
  }

  if (snapshot.run.stopped) {
    return {
      tone: "danger",
      headline: "Emergency Stop active — all approvals disarmed & ordering halted.",
      detail: "Click Resume agent when you are ready to re-authorize and place orders.",
      ctaLabel: "Resume agent",
      ctaKind: "resume",
    };
  }

  const checklist = buildCrisisChecklist(snapshot);
  const unresolved = checklist.filter(
    (item) => item.status === "clarify" || item.status === "action",
  );

  if (unresolved.length === 0) {
    if (snapshot.clock.paused) {
      const isGasketOnly = snapshot.run.preset === "gasket";
      return {
        tone: "ok",
        headline: isGasketOnly
          ? `Duplicate PO prevented — manual order po-manual covers all gaskets (${money(snapshot.avoided)} saved).`
          : `All shortages addressed — ready to run the 5-day shift and watch deliveries arrive.`,
        detail: `${shippedCount} / ${snapshot.run.target} shipped · ${time(snapshot.clock.minute)}`,
        ctaLabel: "Watch Delivery ▶",
        ctaKind: "watch",
      };
    }
    return {
      tone: "info",
      headline: `Simulation running at ${snapshot.clock.speed}× — watching inbound deliveries & shipments.`,
      detail: `${shippedCount} / ${snapshot.run.target} pumps shipped · ${time(snapshot.clock.minute)}`,
      ctaLabel: "View Scorecard",
      ctaKind: "scorecard",
    };
  }

  const first = unresolved[0];
  const meta = resolveScenarioMeta(snapshot.run.preset);

  if (first.status === "clarify") {
    return {
      tone: "warn",
      headline: `Action needed: ${first.name} count is unverified ("40 units").`,
      detail: "Ordering is hard-blocked until you confirm whether that means 40 L or 40 drums.",
      ctaLabel: screen === "decisions" && material === first.material
        ? "Choose 40 L or 40 drums below"
        : "Clarify Paint Units →",
      ctaKind: "navigate",
      ctaScreen: "decisions",
      ctaMaterial: first.material,
    };
  }

  if (screen === "factory") {
    return {
      tone: meta.tone === "danger" ? "danger" : "warn",
      headline:
        unresolved.length > 1
          ? `${unresolved.length} supply crises active (${unresolved.map((u) => u.name).join(", ")}).`
          : meta.story,
      detail: meta.untreatedImpact,
      ctaLabel: `Inspect ${first.name} →`,
      ctaKind: "navigate",
      ctaScreen: "component",
      ctaMaterial: first.material,
    };
  }

  if (screen === "component") {
    return {
      tone: "warn",
      headline: `Step 2 of 5: Checking ${bom[material].name} stock cover on TORRENT P100.`,
      detail: "Next, inspect supplier corridors on the Supply Map to see which routes are open.",
      ctaLabel: "Check Supply Routes →",
      ctaKind: "navigate",
      ctaScreen: "supply-map",
      ctaMaterial: first.material,
    };
  }

  if (screen === "supply-map") {
    return {
      tone: "warn",
      headline: `Step 3 of 5: Inspecting supplier routes & risk for ${bom[first.material].name}.`,
      detail: "Next, compare quotes side by side and authorize a supplier.",
      ctaLabel: "Compare & Decide →",
      ctaKind: "navigate",
      ctaScreen: "decisions",
      ctaMaterial: first.material,
    };
  }

  if (screen === "decisions") {
    return {
      tone: "warn",
      headline: `Step 4 of 5: Select a supplier for ${bom[first.material].name}, then Review & Order.`,
      detail: "Two-step safety: 1) Authorize quote (30-min lock), then 2) Dispatch PO.",
      ctaLabel: "Preview 3D Futures →",
      ctaKind: "navigate",
      ctaScreen: "futures",
      ctaMaterial: first.material,
    };
  }

  return {
    tone: "info",
    headline: `Step 5 of 5: Scrub Day 1 → Day 5 to compare outcomes before committing.`,
    detail: "Pick the branch you prefer and click 'Select this future' to authorize it.",
    ctaLabel: "Back to Decide →",
    ctaKind: "navigate",
    ctaScreen: "decisions",
    ctaMaterial: first.material,
  };
}
