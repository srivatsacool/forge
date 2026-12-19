import { describe, expect, it } from "vitest";
import { dayEnd, type Preset } from "../../contracts";
import {
  BrowserSimulationPort,
  MemorySimulationStorage,
  compareHumanVsAutonomous,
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

describe("Additional input guards and human vs autonomous comparison", () => {
  it("enforces resolve guards, preserves original rawUnit and evidence, blocks repeat refill, enforces policy budget/version, and rejects excess receipts", async () => {
    // 1. Resolve rejected when paint is already resolved (e.g. film preset)
    const filmPort = await createMemPort("film", true);
    const repeatOnFilm = await send(filmPort, {
      type: "resolve",
      unit: "drum",
      reason: "Already verified",
    });
    expect(repeatOnFilm.ok).toBe(false);
    filmPort.dispose();

    // 2. Paint preset: blank reason rejected; valid resolve preserves rawUnit="units" & records evidence; repeat blocked after consumption
    const paintPort = await createMemPort("paint", true);
    const blankResolve = await send(paintPort, {
      type: "resolve",
      unit: "L",
      reason: "   ",
    });
    expect(blankResolve.ok).toBe(false);

    const okResolve = await send(paintPort, {
      type: "resolve",
      unit: "L",
      reason: "Checked physical drum label",
    });
    expect(okResolve.ok).toBe(true);
    const afterResolve = paintPort.getSnapshot();
    expect(afterResolve.inventory.paint.onHand).toBe(40000);
    expect(afterResolve.inventory.paint.rawValue).toBe(40);
    expect(afterResolve.inventory.paint.rawUnit).toBe("units");
    expect(
      afterResolve.evidence.some((e) => e.id === "paint-resolve" && e.confirmed),
    ).toBe(true);

    // Step 1 shift (consumes 10 L -> 30 L left) then verify repeat resolve cannot refill paint
    await send(paintPort, { type: "step", minutes: dayEnd(1) - 5 });
    expect(paintPort.getSnapshot().inventory.paint.onHand).toBe(30000);
    const refillAttempt = await send(paintPort, {
      type: "resolve",
      unit: "drum",
      reason: "Attempt refill",
    });
    expect(refillAttempt.ok).toBe(false);
    expect(paintPort.getSnapshot().inventory.paint.onHand).toBe(30000);
    paintPort.dispose();

    // 3. Policy budget below committed spend rejected; policy version always advances
    const bearingPort = await createMemPort("bearing", false); // auto-orders ₹28,800 (2880000 paise)
    expect(bearingPort.getSnapshot().spent).toBe(2880000);
    const badBudget = await send(bearingPort, {
      type: "policy",
      policy: bearingPort.getSnapshot().policy,
      budget: 2879999,
    });
    expect(badBudget.ok).toBe(false);
    expect(bearingPort.getSnapshot().run.budget).toBe(20000000);

    const prevPolicyVer = bearingPort.getSnapshot().policy.version;
    const sameVerPolicy = await send(bearingPort, {
      type: "policy",
      policy: bearingPort.getSnapshot().policy, // passing old version must still advance
      budget: 2880000, // exact committed spend allowed
    });
    expect(sameVerPolicy.ok).toBe(true);
    expect(bearingPort.getSnapshot().policy.version).toBeGreaterThan(prevPolicyVer);

    // 4. Nonsensical receipt quantities over remaining amount rejected
    const poId = bearingPort.getSnapshot().orders[0].id;
    const overReceipt = await send(bearingPort, {
      type: "inject",
      event: { kind: "receipt", orderId: poId, quantity: 121 },
    });
    expect(overReceipt.ok).toBe(false);
    expect(overReceipt.message).toMatch(/exceeds remaining/i);
    expect(bearingPort.getSnapshot().orders[0].received).toBe(0);
    bearingPort.dispose();
  });

  it("compares human vs autonomous runs purely, reproducibly, and flags unmatched interventions", async () => {
    // Scenario A: Human picks late PolyTrail (₹3,150 -> 60 shipped) while autonomous picks WrapNest (₹3,750 -> 100 shipped)
    // Plus an exogenous demand or weather/quote check is replayed identically.
    const humanPort = await createMemPort("film", true);
    await send(humanPort, {
      type: "inject",
      event: { kind: "quote", supplierId: "polytrail", price: 100000 }, // exogenous quote drop
    });

    const filmDec = humanPort.getSnapshot().decisions.find((d) => d.id === "film")!;
    const poly = filmDec.quotes.find((q) => q.supplierId === "polytrail")!;
    await send(humanPort, {
      type: "review",
      decisionId: "film",
      revision: filmDec.revision,
      supplierId: "polytrail",
      quoteHash: poly.hash,
      action: "approve",
      reason: "Accepting cheaper late PolyTrail",
    });
    await send(humanPort, {
      type: "review",
      decisionId: "film",
      revision: filmDec.revision,
      supplierId: "polytrail",
      quoteHash: poly.hash,
      action: "submit",
      reason: "Submit PolyTrail",
    });
    await send(humanPort, { type: "step", minutes: dayEnd(5) - 5 });

    const snapBefore = humanPort.getSnapshot();
    const cmp1 = compareHumanVsAutonomous(snapBefore);
    const cmp2 = compareHumanVsAutonomous(snapBefore);

    // Reproducible & zero mutation of actual state
    expect(cmp1).toEqual(cmp2);
    expect(humanPort.getSnapshot()).toBe(snapBefore);

    // Human chose PolyTrail (60 shipped, ₹3,000); autonomous chose WrapNest (100 shipped, ₹3,750)
    expect(cmp1.human.shipped).toBe(60);
    expect(cmp1.autonomous.shipped).toBe(100);
    expect(cmp1.deltas.shipped).toBe(-40);
    expect(cmp1.human.spent).toBe(300000);
    expect(cmp1.autonomous.spent).toBe(375000);
    expect(cmp1.deltas.spent).toBe(-75000);
    expect(cmp1.replayedCount).toBe(1); // quote injection replayed
    expect(cmp1.limitations.length).toBeGreaterThan(0);
    humanPort.dispose();

    // Scenario B: Monsoon with unit check + competing manual order + delay + policy flagged unmatched
    const monsoonPort = await createMemPort("monsoon", true);
    await send(monsoonPort, {
      type: "resolve",
      unit: "L",
      reason: "Dipstick verified in L",
    });
    // Human delays po-manual (exogenous inbound delay)
    await send(monsoonPort, {
      type: "inject",
      event: { kind: "delay", orderId: "po-manual", minutes: 60 },
    });
    // Human changes policy (buyer intervention -> flagged unmatched rather than forced parity)
    await send(monsoonPort, {
      type: "policy",
      policy: { ...monsoonPort.getSnapshot().policy, urgent: true },
      budget: 20000000,
    });
    // Human places competing manual order for bearing (autonomous baseline already ordered bearing at minute 5 -> flagged unmatched)
    await send(monsoonPort, {
      type: "manual",
      supplierId: "primespindle",
      packs: 120,
      reason: "Express manual bearing",
    });
    await send(monsoonPort, { type: "step", minutes: dayEnd(2) - 5 });

    const monsoonCmp = compareHumanVsAutonomous(monsoonPort.getSnapshot());
    expect(monsoonCmp.replayedCount).toBe(2); // resolve + delay on po-manual
    expect(
      monsoonCmp.unmatchedInputs.some((u) => u.type === "policy"),
    ).toBe(true);
    expect(
      monsoonCmp.unmatchedInputs.some((u) => u.type === "manual"),
    ).toBe(true);
    expect(monsoonCmp.limitations.some((l) => l.includes("mid-run"))).toBe(true);
    monsoonPort.dispose();
  });
});
