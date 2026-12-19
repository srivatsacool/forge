import { describe, expect, it } from "vitest";
import { dayEnd, golden, type Preset, type SimulationSnapshot } from "../../contracts";
import {
  MANAGED_MATERIALS,
  advanceClock,
  applyAction,
  cloneSnapshot,
  evaluateMaterialDecision,
  explainMaterialDecision,
  initializeRun,
  summarizeShiftAiImpact,
} from "../../web/simulation";

const ALL_PRESETS: Preset[] = [
  "film",
  "bearing",
  "steel",
  "gasket",
  "paint",
  "monsoon",
];

function initSnap(preset: Preset) {
  return initializeRun(preset).snapshot;
}

describe("Decision AI Explainability & Exact Calculation layer", () => {
  it("evaluates all 6 presets and unmanaged BOM kits without crashing or mutating snapshot", () => {
    for (const preset of ALL_PRESETS) {
      const snap = initSnap(preset);
      const before = JSON.stringify(snap);

      for (const material of MANAGED_MATERIALS) {
        const exp = explainMaterialDecision(snap, material);
        expect(exp.material).toBe(material);
        expect(exp.policyGates).toHaveLength(6);
        expect(exp.demandMath.formulaSteps.length).toBeGreaterThan(0);
        for (const cand of exp.candidates) {
          expect(cand.gates.map((g) => g.id)).toEqual([
            "specValid",
            "approved",
            "capacity",
            "risk",
            "onTime",
            "budget",
          ]);
          expect(cand.factors).toHaveLength(6);
        }
      }

      const motorExp = explainMaterialDecision(snap, "motor");
      expect(motorExp.material).toBe("motor");
      expect(motorExp.candidates).toEqual([]);
      expect(motorExp.policyGates).toHaveLength(6);
      expect(motorExp.demandMath.remainingPumps).toBe(100);
      expect(motorExp.valueImpact.verdictKind).toBe("covered");

      const summary = summarizeShiftAiImpact(snap);
      expect(summary.suppliersEvaluatedCount).toBeGreaterThanOrEqual(0);
      expect(JSON.stringify(snap)).toBe(before);
    }
  });

  it("maintains exact score-factor parity and pack parity with evaluateMaterialDecision in both normal and urgent modes", () => {
    for (const urgent of [false, true]) {
      for (const preset of ALL_PRESETS) {
        const snap = cloneSnapshot(initSnap(preset));
        snap.policy.urgent = urgent;

        for (const material of MANAGED_MATERIALS) {
          const evalResult = evaluateMaterialDecision(
            snap,
            material,
            snap.decisions.find((d) => d.id === material),
          );
          const exp = explainMaterialDecision(snap, material);
          expect(exp.policyMode).toBe(urgent ? "urgent" : "normal");

          const expectedWeights = urgent
            ? [15, 40, 15, 15, 10, 5]
            : [30, 25, 15, 15, 10, 5];

          for (const quote of evalResult.decision.quotes) {
            const cand = exp.candidates.find(
              (c) => c.supplierId === quote.supplierId,
            );
            expect(cand).toBeDefined();
            expect(cand!.eligible).toBe(quote.eligible);
            expect(cand!.packs).toBe(quote.packs);
            expect(cand!.total).toBe(quote.total);
            expect(cand!.score).toBe(quote.score);
            expect(cand!.factors.map((f) => f.weightPct)).toEqual(
              expectedWeights,
            );

            if (quote.eligible) {
              const factorSum = cand!.factors.reduce(
                (sum, f) => sum + f.weightedPoints,
                0,
              );
              expect(Math.abs(factorSum - quote.score)).toBeLessThanOrEqual(
                0.05,
              );
            }
          }

          if (evalResult.decision.recommended) {
            const recQuote = evalResult.decision.quotes.find(
              (q) => q.supplierId === evalResult.decision.recommended,
            )!;
            expect(exp.demandMath.packsNeeded).toBe(recQuote.packs);
            expect(exp.recommendedSupplierId).toBe(
              evalResult.decision.recommended,
            );
          }
        }
      }
    }
  });

  it("explains film flood disruption with exact gate failures and +40 pumps saved", () => {
    const snap = initSnap("film");
    const exp = explainMaterialDecision(snap, "film");

    expect(exp.recommendedSupplierId).toBe(golden.film.winner);
    expect(exp.demandMath.qtyToCover).toBe(golden.film.short);
    expect(exp.demandMath.packsNeeded).toBe(golden.film.packs);

    const flexora = exp.candidates.find((c) => c.supplierId === "flexora")!;
    const polytrail = exp.candidates.find((c) => c.supplierId === "polytrail")!;
    const wrapnest = exp.candidates.find((c) => c.supplierId === "wrapnest")!;

    expect(flexora.eligible).toBe(false);
    expect(flexora.routeBlocked).toBe(true);
    expect(flexora.failedGates.map((g) => g.id)).toContain("risk");
    expect(flexora.estimatedDay5Pumps).toBe(60);

    expect(polytrail.eligible).toBe(false);
    expect(polytrail.failedGates.map((g) => g.id)).toContain("onTime");
    expect(polytrail.estimatedDay5Pumps).toBe(60);

    expect(wrapnest.eligible).toBe(true);
    expect(wrapnest.recommended).toBe(true);
    expect(wrapnest.estimatedDay5Pumps).toBe(100);
    expect(wrapnest.costVsPreferredPaise).toBe(golden.film.premiumPreferred);
    expect(wrapnest.costVsCheapestPaise).toBe(golden.film.premiumCheapest);

    expect(exp.valueImpact.verdictKind).toBe("reroute");
    expect(exp.valueImpact.pumpsSaved).toBe(40);
    expect(exp.valueImpact.costDeltaPaise).toBe(15000);
  });

  it("explains steel price shock with exact ₹4,200 (420000 paise) savings", () => {
    const snap = initSnap("steel");
    const exp = explainMaterialDecision(snap, "steel");

    expect(exp.recommendedSupplierId).toBe(golden.steel.winner);
    const ferro = exp.candidates.find((c) => c.supplierId === "ferropeak")!;
    const alloy = exp.candidates.find((c) => c.supplierId === "alloybridge")!;

    expect(ferro.priceRisePct).toBe(22);
    expect(ferro.total).toBe(golden.steel.preferred);
    expect(alloy.total).toBe(golden.steel.cost);
    expect(alloy.costVsPreferredPaise).toBe(-golden.steel.savings);

    const priceGate = exp.policyGates.find((g) => g.id === "priceRise")!;
    expect(priceGate.triggered).toBe(true);
    expect(priceGate.status).toBe("review");

    expect(exp.valueImpact.verdictKind).toBe("save_spike");
    expect(exp.valueImpact.rupeesSavedPaise).toBe(420000);
  });

  it("explains gasket duplicate PO guard with exact ₹4,800 (480000 paise) prevented", () => {
    const snap = initSnap("gasket");
    const exp = explainMaterialDecision(snap, "gasket");

    const dupGate = exp.policyGates.find((g) => g.id === "duplicatePo")!;
    expect(dupGate.triggered).toBe(true);
    expect(dupGate.status).toBe("saved");

    expect(exp.demandMath.packsNeeded).toBe(0);
    expect(exp.valueImpact.verdictKind).toBe("prevent_duplicate");
    expect(exp.valueImpact.rupeesSavedPaise).toBe(480000);
  });

  it("explains unverified paint unit block and prevents blind arithmetic", () => {
    const snap = initSnap("paint");
    const exp = explainMaterialDecision(snap, "paint");

    expect(exp.status).toBe("clarify");
    expect(exp.demandMath.onHand).toBeNull();
    expect(exp.demandMath.netShortage).toBeNull();
    expect(exp.candidates).toEqual([]);

    const unitGate = exp.policyGates.find((g) => g.id === "unitVerification")!;
    expect(unitGate.triggered).toBe(true);
    expect(unitGate.status).toBe("block");

    expect(exp.valueImpact.verdictKind).toBe("block_bad_data");
    expect(exp.valueImpact.naiveBaseline.costPaise).toBe(1800000);
  });

  it("explains bearing auto-eligible fast-track with all 6 policy gates passing", () => {
    const snap = initSnap("bearing");
    const exp = explainMaterialDecision(snap, "bearing");

    expect(exp.status).toBe("ready");
    expect(exp.recommendedSupplierId).toBe(golden.bearing.winner);
    expect(exp.demandMath.packsNeeded).toBe(golden.bearing.packs);
    expect(exp.policyGates.every((g) => g.status === "pass")).toBe(true);
    expect(exp.valueImpact.verdictKind).toBe("auto_fast_track");
  });

  it("summarizes full shift AI impact across the monsoon preset", () => {
    const snap = initSnap("monsoon");
    const summary = summarizeShiftAiImpact(snap);

    expect(summary.totalPumpsProtected).toBe(40);
    expect(summary.spikeSavingsPaise).toBe(420000);
    expect(summary.duplicateSpendPreventedPaise).toBe(480000);
    expect(summary.totalRupeesSavedPaise).toBe(900000);
    expect(summary.badDataBlocksCount).toBe(1);
    expect(summary.suppliersEvaluatedCount).toBeGreaterThan(0);
    expect(summary.policyGatesEnforcedCount).toBeGreaterThanOrEqual(4);
    expect(summary.highlights.length).toBeGreaterThanOrEqual(4);
    expect(summary.noAiBaseline).toEqual({
      shipped: 0,
      spentPaise: 4500000,
      note: "Compound bottlenecks halt factory without AI triage",
    });
    expect(summary.guidedVsAutonomousNote).toContain("Autonomous can only handle routine low-risk items");
    expect(summary.metricDetails.pumpsProtectedDetail.length).toBeGreaterThan(10);
    expect(summary.metricDetails.spendSavedDetail.length).toBeGreaterThan(10);
    expect(summary.metricDetails.guardrailsDetail.length).toBeGreaterThan(10);
  });

  function runApprovedOrderToDay5(
    preset: Preset,
    decisionId: "bearing" | "film" | "steel",
    supplierId: string,
  ): SimulationSnapshot {
    const snap = cloneSnapshot(initSnap(preset));
    const dec = snap.decisions.find((d) => d.id === decisionId)!;
    const quote = dec.quotes.find((q) => q.supplierId === supplierId)!;

    const approveRes = applyAction(snap, {
      type: "review",
      decisionId,
      revision: dec.revision,
      supplierId,
      quoteHash: quote.hash,
      action: "approve",
      reason: `Approve ${supplierId} for Day 5 regression test`,
    });
    expect(approveRes.ok).toBe(true);

    const submitRes = applyAction(snap, {
      type: "review",
      decisionId,
      revision: dec.revision,
      supplierId,
      quoteHash: quote.hash,
      action: "submit",
      reason: `Submit ${supplierId} for Day 5 regression test`,
    });
    expect(submitRes.ok).toBe(true);

    advanceClock(snap, dayEnd(5) - snap.clock.minute);
    expect(snap.clock.minute).toBe(dayEnd(5));
    expect(snap.production.shipped).toBe(100);
    return snap;
  }

  it("preserves full AI impact on completed Day 5 bearing shift (no zeroed scorecard)", () => {
    const endSnap = runApprovedOrderToDay5("bearing", "bearing", "axismotion");
    const summary = summarizeShiftAiImpact(endSnap);

    expect(summary.totalPumpsProtected).toBe(60);
    expect(summary.totalRupeesSavedPaise).toBe(360000);
    expect(summary.policyGatesEnforcedCount).toBeGreaterThanOrEqual(6);
    expect(summary.suppliersEvaluatedCount).toBeGreaterThan(0);
    expect(summary.highlights.length).toBeGreaterThan(0);
    expect(summary.noAiBaseline).toEqual({
      shipped: 40,
      spentPaise: 0,
      note: "Opening 80 bearings run dry after 40 pumps",
    });
    expect(summary.guidedVsAutonomousNote).toBe(
      "Both reach 100/100 at ₹28,800 — Guided paused for your 2-step approval, while Autonomous auto-ordered AxisMotion at Day 1 · 08:05 with 0 clicks because it passed all 6 low-risk gates.",
    );
    expect(summary.metricDetails.pumpsProtectedDetail).toContain("60");
    expect(summary.metricDetails.spendSavedDetail).toContain("PrimeSpindle");
    expect(summary.metricDetails.guardrailsDetail).toContain("6");
  });

  it("preserves full AI impact on completed Day 5 film shift", () => {
    const endSnap = runApprovedOrderToDay5("film", "film", "wrapnest");
    const summary = summarizeShiftAiImpact(endSnap);

    expect(summary.totalPumpsProtected).toBe(40);
    expect(summary.policyGatesEnforcedCount).toBeGreaterThanOrEqual(6);
    expect(summary.suppliersEvaluatedCount).toBeGreaterThan(0);
    expect(summary.highlights.length).toBeGreaterThan(0);
    expect(summary.noAiBaseline).toEqual({
      shipped: 60,
      spentPaise: 360000,
      note: "Flexora flooded — 40 pumps lost",
    });
    expect(summary.guidedVsAutonomousNote).toBe(
      "Guided let you compare flooded Flexora vs WrapNest (+₹150) and verify 100/100 before dispatching.",
    );
    expect(summary.metricDetails.pumpsProtectedDetail).toContain("40");
    expect(summary.metricDetails.spendSavedDetail).toContain("+₹150");
    expect(summary.metricDetails.guardrailsDetail).toContain("6");
  });

  it("preserves full AI impact on completed Day 5 steel shift", () => {
    const endSnap = runApprovedOrderToDay5("steel", "steel", "alloybridge");
    const summary = summarizeShiftAiImpact(endSnap);

    expect(summary.totalPumpsProtected).toBe(60);
    expect(summary.spikeSavingsPaise).toBe(420000);
    expect(summary.totalRupeesSavedPaise).toBe(420000);
    expect(summary.policyGatesEnforcedCount).toBeGreaterThanOrEqual(6);
    expect(summary.suppliersEvaluatedCount).toBeGreaterThan(0);
    expect(summary.highlights.length).toBeGreaterThan(0);
    expect(summary.noAiBaseline).toEqual({
      shipped: 100,
      spentPaise: 3660000,
      note: "Naive preferred FerroPeak overpays ₹4,200 (+22% shock)",
    });
    expect(summary.guidedVsAutonomousNote).toBe(
      "Autonomous holds for review because FerroPeak's +22% spike breaches the 10% cap — your human approval unlocked AlloyBridge and saved ₹4,200.",
    );
    expect(summary.metricDetails.pumpsProtectedDetail).toContain("60");
    expect(summary.metricDetails.spendSavedDetail).toContain("₹4,200");
    expect(summary.metricDetails.guardrailsDetail).toContain("6");
  });

  it("preserves AI impact on completed Day 5 gasket and paint shifts", () => {
    // Gasket: no order needed, po-manual delivers all 100/100
    const gasketEnd = cloneSnapshot(initSnap("gasket"));
    advanceClock(gasketEnd, dayEnd(5) - gasketEnd.clock.minute);
    const gasketSummary = summarizeShiftAiImpact(gasketEnd);
    expect(gasketSummary.duplicateSpendPreventedPaise).toBe(480000);
    expect(gasketSummary.totalRupeesSavedPaise).toBe(480000);
    expect(gasketSummary.policyGatesEnforcedCount).toBeGreaterThanOrEqual(1);
    expect(gasketSummary.highlights.length).toBeGreaterThan(0);
    expect(gasketSummary.noAiBaseline.spentPaise).toBe(480000);
    expect(gasketSummary.guidedVsAutonomousNote).toBe(
      "Both suppressed duplicate ordering after matching po-manual, saving ₹4,800 with 0 extra spend.",
    );

    // Paint: clarify as drums (40 drums = 800,000 mL covers 100/100 with 0 PO)
    const paintEnd = cloneSnapshot(initSnap("paint"));
    const clarRes = applyAction(paintEnd, {
      type: "resolve",
      unit: "drum",
      reason: "Confirmed 40 drums",
    });
    expect(clarRes.ok).toBe(true);
    advanceClock(paintEnd, dayEnd(5) - paintEnd.clock.minute);
    const paintSummary = summarizeShiftAiImpact(paintEnd);
    expect(paintSummary.badDataBlocksCount).toBe(1);
    expect(paintSummary.policyGatesEnforcedCount).toBeGreaterThanOrEqual(1);
    expect(paintSummary.highlights.length).toBeGreaterThan(0);
    expect(paintSummary.noAiBaseline.spentPaise).toBe(1800000);
    expect(paintSummary.guidedVsAutonomousNote).toBe(
      "Autonomous is hard-blocked on raw '40 units' — human unit clarification is required before any PO can be issued.",
    );
  });
});
