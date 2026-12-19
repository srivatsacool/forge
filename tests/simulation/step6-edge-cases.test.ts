import { describe, expect, it } from "vitest";
import { dayEnd, seed, type Preset } from "../../contracts";
import {
  BrowserSimulationPort,
  MemorySimulationStorage,
  answerAskForge,
  cloneSnapshot,
  computeFutures,
  evaluateMaterialDecision,
  initializeRun,
} from "../../web/simulation";

async function createMemPort(preset: Preset = "film", guided = true) {
  const port = new BrowserSimulationPort({
    storage: new MemorySimulationStorage(),
    preset,
    guided,
  });
  await port.init({ preset, guided });
  return port;
}

async function send(
  port: BrowserSimulationPort,
  action: Parameters<BrowserSimulationPort["command"]>[0]["action"],
  commandId = crypto.randomUUID(),
) {
  return port.command({
    commandId,
    expectedVersion: port.getSnapshot().version,
    action,
  });
}

describe("Step 6 decision, policy, race, paint, futures, and Ask FORGE edge cases", () => {
  it("scores all 3 paint suppliers deterministically in normal and urgent modes after 40 L resolve", async () => {
    const port = await createMemPort("paint", true);
    const res = await send(port, {
      type: "resolve",
      unit: "L",
      reason: "Verified dipstick label as 40 L",
    });
    expect(res.ok).toBe(true);

    const normalDec = port.getSnapshot().decisions.find((d) => d.id === "paint")!;
    expect(normalDec.status).toBe("ready");
    expect(normalDec.recommended).toBe("chromaforge");
    expect(normalDec.quotes).toHaveLength(3);

    const chroma = normalDec.quotes.find((q) => q.supplierId === "chromaforge")!;
    const coat = normalDec.quotes.find((q) => q.supplierId === "coatsphere")!;
    const dura = normalDec.quotes.find((q) => q.supplierId === "durashield")!;

    expect(chroma).toMatchObject({
      total: 600000,
      risk: "low",
      eligible: true,
      review: false,
      score: 97.35,
    });
    expect(dura).toMatchObject({
      total: 640000,
      risk: "low",
      eligible: true,
      review: false,
      score: 95.9,
    });
    expect(coat).toMatchObject({
      total: 560000,
      risk: "medium",
      eligible: true,
      review: true, // Medium risk requires review even when another supplier wins
      score: 91.1,
    });
    expect(dura.reasons.some((r) => r.includes("Lost:"))).toBe(true);
    expect(coat.reasons.some((r) => r.includes("Lost:"))).toBe(true);

    // Enable urgent mode (15% cost / 40% delivery: 100 * fastestLead / candidateLead)
    await send(port, {
      type: "policy",
      policy: {
        ...port.getSnapshot().policy,
        urgent: true,
      },
      budget: port.getSnapshot().run.budget,
    });

    const urgentDec = port.getSnapshot().decisions.find((d) => d.id === "paint")!;
    expect(urgentDec.recommended).toBe("durashield");
    const uDura = urgentDec.quotes.find((q) => q.supplierId === "durashield")!;
    const uChroma = urgentDec.quotes.find((q) => q.supplierId === "chromaforge")!;
    const uCoat = urgentDec.quotes.find((q) => q.supplierId === "coatsphere")!;

    expect(uDura.score).toBe(97.78);
    expect(uChroma.score).toBe(61.68);
    expect(uCoat.score).toBe(52.21);
    expect(uChroma.reasons.some((r) => /slower delivery in urgent mode/i.test(r))).toBe(true);
    expect(uCoat.reasons.some((r) => /slower delivery in urgent mode/i.test(r))).toBe(true);
    port.dispose();
  });

  it("enforces ₹50,000 auto-limit, 10% vs 11% rise limit, budget exhaustion, non-negative stock, MOQ/pack rounding, and deterministic tie-breaks", async () => {
    // 1. Exact ₹50,000 (5,000,000 paise) vs ₹50,001 (5,000,100 paise)
    const steelPort = await createMemPort("steel", true);
    await send(steelPort, {
      type: "inject",
      event: { kind: "quote", supplierId: "ferropeak", price: 50000 }, // baseline ₹500
    });
    await send(steelPort, {
      type: "inject",
      event: { kind: "demand", target: 140 }, // 100 blanks short -> 100 * 50,000 = ₹50,000 exact
    });
    const exactLimitDec = steelPort.getSnapshot().decisions.find((d) => d.id === "steel")!;
    expect(exactLimitDec.recommended).toBe("ferropeak");
    expect(exactLimitDec.quotes.find((q) => q.supplierId === "ferropeak")?.total).toBe(5000000);
    expect(exactLimitDec.status).toBe("ready");

    await send(steelPort, {
      type: "inject",
      event: { kind: "quote", supplierId: "ferropeak", price: 50001 }, // ₹50,001 total
    });
    const overLimitDec = steelPort.getSnapshot().decisions.find((d) => d.id === "steel")!;
    expect(overLimitDec.quotes.find((q) => q.supplierId === "ferropeak")?.total).toBe(5000100);
    expect(overLimitDec.status).toBe("review");

    // 2. Exact 10% preferred price rise allowed vs 11% forcing review on entire decision including cheaper alternatives
    const risePort = await createMemPort("steel", true);
    await send(risePort, {
      type: "inject",
      event: { kind: "quote", supplierId: "ferropeak", price: 55000 }, // +10% exact
    });
    const at10Dec = risePort.getSnapshot().decisions.find((d) => d.id === "steel")!;
    expect(at10Dec.recommended).toBe("alloybridge"); // ₹540 beats ₹550
    expect(at10Dec.status).toBe("ready");
    expect(at10Dec.quotes.find((q) => q.supplierId === "alloybridge")?.review).toBe(false);

    await send(risePort, {
      type: "inject",
      event: { kind: "quote", supplierId: "ferropeak", price: 55500 }, // +11% > 10%
    });
    const at11Dec = risePort.getSnapshot().decisions.find((d) => d.id === "steel")!;
    expect(at11Dec.recommended).toBe("alloybridge");
    expect(at11Dec.status).toBe("review");
    expect(at11Dec.quotes.find((q) => q.supplierId === "alloybridge")?.review).toBe(true);

    // 3. Total budget exhaustion blocks new auto and manual orders without negative remaining budget
    const exhaustPort = await createMemPort("bearing", false); // spends ₹28,800 (2,880,000)
    expect(exhaustPort.getSnapshot().spent).toBe(2880000);
    await send(exhaustPort, {
      type: "policy",
      policy: exhaustPort.getSnapshot().policy,
      budget: 2880000, // zero remaining budget
    });
    // Trigger new demand shortage with ₹0 remaining
    await send(exhaustPort, {
      type: "inject",
      event: { kind: "demand", target: 110 },
    });
    const exhaustedDec = exhaustPort.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    expect(exhaustedDec.status).toBe("blocked");
    expect(exhaustedDec.quotes.every((q) => !q.eligible)).toBe(true);
    const manualExhausted = await send(exhaustPort, {
      type: "manual",
      supplierId: "axismotion",
      packs: 20,
      reason: "Over exhausted budget",
    });
    expect(manualExhausted.ok).toBe(false);
    expect(exhaustPort.getSnapshot().run.budget - exhaustPort.getSnapshot().spent).toBe(0);

    // 4. Negative stock prevention across all 5 managed materials past depletion
    for (const preset of ["bearing", "steel", "film", "gasket", "paint"] as const) {
      const p = await createMemPort(preset, true);
      if (preset === "paint") {
        await send(p, { type: "resolve", unit: "L", reason: "40 L test" });
      }
      await send(p, { type: "step", minutes: dayEnd(5) - 5 });
      for (const mat of ["bearing", "steel", "film", "gasket", "paint"] as const) {
        const onHand = p.getSnapshot().inventory[mat].onHand;
        expect(onHand).not.toBeNull();
        expect(onHand!).toBeGreaterThanOrEqual(0);
      }
      p.dispose();
    }

    // 5. MOQ and pack rounding up exactly once (film 100 m rolls, MOQ 4 vs shortage 240 m)
    const { snapshot: moqSnap } = initializeRun("film", "moq-test", seed.seed, true);
    const snapCopy = cloneSnapshot(moqSnap);
    snapCopy.suppliers.forEach((s) => {
      if (s.id === "wrapnest") s.moq = 4;
    });
    const moqEval = evaluateMaterialDecision(snapCopy, "film");
    expect(moqEval.decision.quotes.find((q) => q.supplierId === "wrapnest")?.packs).toBe(4);

    // Shortage 200,001 mm rounds to 3 rolls; 200,000 mm rounds to 2 rolls (rounded once)
    snapCopy.inventory.film.onHand = 199999; // shortage 200,001
    const round3 = evaluateMaterialDecision(snapCopy, "film");
    expect(round3.decision.quotes.find((q) => q.supplierId === "polytrail")?.packs).toBe(3);
    snapCopy.inventory.film.onHand = 200000; // shortage 200,000
    const round2 = evaluateMaterialDecision(snapCopy, "film");
    expect(round2.decision.quotes.find((q) => q.supplierId === "polytrail")?.packs).toBe(2);

    // 6. Tie-break on earliest arrival then stable supplier ID when scores are equal
    const { snapshot: tieSnap } = initializeRun("bearing", "tie-test", seed.seed, true);
    const t1 = cloneSnapshot(tieSnap);
    t1.suppliers = t1.suppliers.map((s) =>
      s.material === "bearing"
        ? {
            ...s,
            price: 24000,
            reliability: 98,
            risk: "low",
            quality: 98,
            capacity: 240,
            leadMinutes: s.id === "primespindle" ? 120 : s.id === "axismotion" ? 1440 : 5760,
          }
        : s,
    );
    const etaTie = evaluateMaterialDecision(t1, "bearing");
    expect(etaTie.decision.recommended).toBe("primespindle"); // earliest ETA wins equal score

    const t2 = cloneSnapshot(t1);
    t2.suppliers = t2.suppliers.map((s) =>
      s.material === "bearing" ? { ...s, leadMinutes: 1440 } : s,
    );
    const idTie = evaluateMaterialDecision(t2, "bearing");
    // Among equal scores and equal ETAs, lexicographically smallest supplierId ("axismotion") wins
    expect(idTie.decision.recommended).toBe("axismotion");

    steelPort.dispose();
    risePort.dispose();
    exhaustPort.dispose();
  });

  it("handles approval races, stop epoch disarm, 30-min expiry, quote/evidence invalidation, reject/hold, and late exception rules", async () => {
    // 1. Reproducible race on film: approve WrapNest, then manual PO covers film -> submit blocked & no duplicate spend
    const racePort = await createMemPort("film", true);
    const dec = racePort.getSnapshot().decisions.find((d) => d.id === "film")!;
    const wrap = dec.quotes.find((q) => q.supplierId === "wrapnest")!;
    await send(racePort, {
      type: "review",
      decisionId: "film",
      revision: dec.revision,
      supplierId: "wrapnest",
      quoteHash: wrap.hash,
      action: "approve",
      reason: "About to submit",
    });
    const manualRace = await send(racePort, {
      type: "manual",
      supplierId: "wrapnest",
      packs: 3,
      reason: "Desk buyer placed manual PO first",
    });
    expect(manualRace.ok).toBe(true);
    expect(racePort.getSnapshot().spent).toBe(375000);
    expect(racePort.getSnapshot().avoided).toBe(375000);
    expect(
      racePort.getSnapshot().events.some((e) => e.type === "duplicate-suppressed"),
    ).toBe(true);

    const raceSubmit = await send(racePort, {
      type: "review",
      decisionId: "film",
      revision: dec.revision,
      supplierId: "wrapnest",
      quoteHash: wrap.hash,
      action: "submit",
      reason: "Delayed submit click",
    });
    expect(raceSubmit.ok).toBe(false);
    expect(racePort.getSnapshot().orders).toHaveLength(1);
    expect(racePort.getSnapshot().spent).toBe(375000);
    racePort.dispose();

    // 2. Stop epoch disarm + 30-min expiry + quote/evidence invalidation
    const authPort = await createMemPort("bearing", true);
    const bDec = authPort.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    const axis = bDec.quotes.find((q) => q.supplierId === "axismotion")!;
    await send(authPort, {
      type: "review",
      decisionId: "bearing",
      revision: bDec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "approve",
      reason: "Before stop",
    });
    await send(authPort, { type: "stop" });
    await send(authPort, { type: "resume" });
    const postStopSub = await send(authPort, {
      type: "review",
      decisionId: "bearing",
      revision: bDec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "submit",
      reason: "Stale stop epoch",
    });
    expect(postStopSub.ok).toBe(false);
    expect(postStopSub.message).toMatch(/stale/i);

    // Re-approve, step 31 min -> expired
    await send(authPort, {
      type: "review",
      decisionId: "bearing",
      revision: bDec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "approve",
      reason: "Fresh",
    });
    await send(authPort, { type: "step", minutes: 31 });
    const expSub = await send(authPort, {
      type: "review",
      decisionId: "bearing",
      revision: bDec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "submit",
      reason: "Expired",
    });
    expect(expSub.ok).toBe(false);
    expect(expSub.message).toMatch(/expired/i);

    // Quote price change invalidates prior approval
    const curDec = authPort.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    const curAxis = curDec.quotes.find((q) => q.supplierId === "axismotion")!;
    await send(authPort, {
      type: "review",
      decisionId: "bearing",
      revision: curDec.revision,
      supplierId: "axismotion",
      quoteHash: curAxis.hash,
      action: "approve",
      reason: "Before quote shock",
    });
    await send(authPort, {
      type: "inject",
      event: { kind: "quote", supplierId: "axismotion", price: 24500 },
    });
    const staleHashSub = await send(authPort, {
      type: "review",
      decisionId: "bearing",
      revision: curDec.revision,
      supplierId: "axismotion",
      quoteHash: curAxis.hash,
      action: "submit",
      reason: "Old hash",
    });
    expect(staleHashSub.ok).toBe(false);
    authPort.dispose();

    // 3. Weather/evidence change invalidation, reject/hold, and late PolyTrail under allowLate false/true
    const filmPort = await createMemPort("film", true);
    const fDec = filmPort.getSnapshot().decisions.find((d) => d.id === "film")!;
    const fWrap = fDec.quotes.find((q) => q.supplierId === "wrapnest")!;
    const fPoly = fDec.quotes.find((q) => q.supplierId === "polytrail")!;

    await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDec.revision,
      supplierId: "wrapnest",
      quoteHash: fWrap.hash,
      action: "approve",
      reason: "Before weather clears",
    });
    await send(filmPort, {
      type: "inject",
      event: { kind: "weather", flood: false },
    });
    const staleAfterWeather = await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDec.revision,
      supplierId: "wrapnest",
      quoteHash: fWrap.hash,
      action: "submit",
      reason: "Old weather revision",
    });
    expect(staleAfterWeather.ok).toBe(false);

    // Reject blank fails, valid reject & hold work
    const fDec2 = filmPort.getSnapshot().decisions.find((d) => d.id === "film")!;
    const fRec2 = fDec2.quotes.find((q) => q.supplierId === fDec2.recommended)!;
    const blankRej = await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDec2.revision,
      supplierId: fRec2.supplierId,
      quoteHash: fRec2.hash,
      action: "reject",
      reason: "   ",
    });
    expect(blankRej.ok).toBe(false);

    await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDec2.revision,
      supplierId: fRec2.supplierId,
      quoteHash: fRec2.hash,
      action: "reject",
      reason: "Need alternative check",
    });
    expect(filmPort.getSnapshot().decisions.find((d) => d.id === "film")?.status).toBe("rejected");

    await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDec2.revision,
      supplierId: fRec2.supplierId,
      quoteHash: fRec2.hash,
      action: "hold",
      reason: "Hold on dock",
    });
    expect(filmPort.getSnapshot().decisions.find((d) => d.id === "film")?.status).toBe("held");

    // Late PolyTrail never auto-submitted; blocked when allowLate=false, exception-allowed with reason when allowLate=true
    expect(fPoly.eligible).toBe(false);
    await send(filmPort, {
      type: "policy",
      policy: { ...filmPort.getSnapshot().policy, allowLate: false },
      budget: filmPort.getSnapshot().run.budget,
    });
    const fDecNoLate = filmPort.getSnapshot().decisions.find((d) => d.id === "film")!;
    const fPolyNoLate = fDecNoLate.quotes.find((q) => q.supplierId === "polytrail")!;
    const lateBlocked = await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDecNoLate.revision,
      supplierId: "polytrail",
      quoteHash: fPolyNoLate.hash,
      action: "approve",
      reason: "Try late when disallowed",
    });
    expect(lateBlocked.ok).toBe(false);

    await send(filmPort, {
      type: "policy",
      policy: { ...filmPort.getSnapshot().policy, allowLate: true },
      budget: filmPort.getSnapshot().run.budget,
    });
    const fDecAllowLate = filmPort.getSnapshot().decisions.find((d) => d.id === "film")!;
    const fPolyAllowLate = fDecAllowLate.quotes.find((q) => q.supplierId === "polytrail")!;
    const lateApproved = await send(filmPort, {
      type: "review",
      decisionId: "film",
      revision: fDecAllowLate.revision,
      supplierId: "polytrail",
      quoteHash: fPolyAllowLate.hash,
      action: "approve",
      reason: "Documented 2-shift delay acceptance",
    });
    expect(lateApproved.ok).toBe(true);
    filmPort.dispose();
  });

  it("verifies computeFutures isolation across presets (including paint and monsoon) and deterministic Ask FORGE responses", async () => {
    // 1. Paint futures blocked before resolve, works after resolve("L") without mutating live state
    const paintPort = await createMemPort("paint", true);
    await expect(paintPort.compareFutures("paint")).rejects.toThrow(/unverified/i);
    await send(paintPort, {
      type: "resolve",
      unit: "L",
      reason: "Verified 40 L",
    });
    const paintBefore = paintPort.getSnapshot();
    const paintBranches = await paintPort.compareFutures("paint");
    expect(paintBranches).toHaveLength(3);
    expect(paintBranches[0].supplierId).toBe("coatsphere");
    expect(paintBranches[0].cost).toBe(560000);
    expect(paintBranches[1].supplierId).toBe("chromaforge");
    expect(paintBranches[1].cost).toBe(600000);
    expect(paintBranches[2].delayMinutes).toBe(1440);
    expect(paintPort.getSnapshot()).toBe(paintBefore);
    expect(paintPort.getSnapshot().orders).toHaveLength(0);
    expect(paintPort.getSnapshot().spent).toBe(0);
    paintPort.dispose();

    // 2. Non-mutating computeFutures across bearing, steel, film, monsoon
    for (const [preset, mat] of [
      ["bearing", "bearing"],
      ["steel", "steel"],
      ["film", "film"],
      ["monsoon", "film"],
    ] as const) {
      const p = await createMemPort(preset, true);
      const before = p.getSnapshot();
      const branches = computeFutures(before, mat);
      expect(branches).toHaveLength(3);
      expect(p.getSnapshot()).toBe(before);
      expect(p.getSnapshot().spent).toBe(0);
      p.dispose();
    }

    // 3. Ask FORGE deterministic answers for film and unresolved paint
    const filmPort = await createMemPort("film", true);
    const filmSnap = filmPort.getSnapshot();
    const filmWhy = answerAskForge("Why this supplier?", filmSnap, "film");
    expect(filmWhy.supported).toBe(true);
    expect(filmWhy.answer).toContain("WrapNest");
    expect(filmWhy.evidenceIds).toEqual(expect.arrayContaining(["flood", "history"]));
    expect(filmWhy.cameraJump).toEqual({
      screen: "decisions",
      material: "film",
      station: "supply-map",
    });

    const filmMachines = answerAskForge("Show affected machines", filmSnap, "film");
    expect(filmMachines.supported).toBe(true);
    expect(filmMachines.answer).toContain("Packaging wrapper");
    expect(filmMachines.cameraJump?.station).toBe("packaging");

    const filmWhatIf = answerAskForge("What if demand rises by 50?", filmSnap, "film");
    expect(filmWhatIf.supported).toBe(true);
    expect(filmWhatIf.answer).toContain("150 pumps");
    expect(filmWhatIf.whatIfBranches).toHaveLength(3);
    expect(filmPort.getSnapshot()).toBe(filmSnap); // live snapshot untouched

    const filmUnsupported = answerAskForge("Predict stock market tomorrow", filmSnap, "film");
    expect(filmUnsupported.supported).toBe(false);
    expect(filmUnsupported.cameraJump).toBeNull();
    filmPort.dispose();

    const unresolvedPaintPort = await createMemPort("paint", true);
    const paintSnap = unresolvedPaintPort.getSnapshot();
    const paintWhy = answerAskForge("Why this supplier?", paintSnap, "paint");
    expect(paintWhy.supported).toBe(true);
    expect(paintWhy.answer).toMatch(/unverified/i);

    const paintMachines = answerAskForge("Show affected machines", paintSnap, "paint");
    expect(paintMachines.supported).toBe(true);
    expect(paintMachines.answer).toContain("Orange paint");
    expect(paintMachines.cameraJump?.station).toBe("assembly");

    const paintWhatIf = answerAskForge("What if demand rises by 50?", paintSnap, "paint");
    expect(paintWhatIf.supported).toBe(true);
    expect(paintWhatIf.answer).toContain("Verify unit");
    expect(paintWhatIf.whatIfBranches).toBeUndefined();

    const paintUnsupported = answerAskForge("Send email to supplier", paintSnap, "paint");
    expect(paintUnsupported.supported).toBe(false);
    unresolvedPaintPort.dispose();
  });
});
