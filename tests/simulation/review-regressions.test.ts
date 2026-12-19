import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { dayEnd, type Preset } from "../../contracts";
import {
  BrowserSimulationPort,
  MemorySimulationStorage,
  type CommandRecord,
  type JournalEntry,
  type SimulationStorage,
  type StoredRunState,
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

class FailingCommitStorage extends MemorySimulationStorage implements SimulationStorage {
  failNextCommit = false;

  override async saveRun(state: StoredRunState): Promise<void> {
    if (this.failNextCommit) {
      throw new Error("Simulated IndexedDB quota/write failure");
    }
    return super.saveRun(state);
  }

  override async saveJournalEntries(entries: JournalEntry[]): Promise<void> {
    if (this.failNextCommit) {
      throw new Error("Simulated IndexedDB quota/write failure");
    }
    return super.saveJournalEntries(entries);
  }

  override async saveCommandRecord(runId: string, record: CommandRecord): Promise<void> {
    if (this.failNextCommit) {
      throw new Error("Simulated IndexedDB quota/write failure");
    }
    return super.saveCommandRecord(runId, record);
  }

  async commitState(params: {
    run: StoredRunState;
    journalEntries?: JournalEntry[];
    commandRecord?: CommandRecord;
    activeRunId?: string;
  }): Promise<void> {
    if (this.failNextCommit) {
      throw new Error("Simulated IndexedDB atomic commit failure");
    }
    if (params.journalEntries) {
      await super.saveJournalEntries(params.journalEntries);
    }
    if (params.commandRecord) {
      await super.saveCommandRecord(params.run.runId, params.commandRecord);
    }
    await super.saveRun(params.run);
    if (params.activeRunId) {
      await super.setActiveRunId(params.activeRunId);
    }
  }
}

describe("Integration review regressions", () => {
  afterEach(() => {
    // Cleanup handled per-test via MemorySimulationStorage or unique DBs
  });

  it("enforces stop, high risk, unverified unit, duplicate coverage, reason, net demand, and late policy on manual orders", async () => {
    // 1. Stop blocks manual
    const filmPort = await createMemPort("film", true);
    await send(filmPort, { type: "stop" });
    const manualStopped = await send(filmPort, {
      type: "manual",
      supplierId: "wrapnest",
      packs: 3,
      reason: "Stopped test",
    });
    expect(manualStopped.ok).toBe(false);
    expect(filmPort.getSnapshot().orders).toHaveLength(0);

    await send(filmPort, { type: "resume" });

    // 2. Confirmed high risk blocks manual (Flexora while flooded)
    const manualHighRisk = await send(filmPort, {
      type: "manual",
      supplierId: "flexora",
      packs: 3,
      reason: "Try blocked bridge",
    });
    expect(manualHighRisk.ok).toBe(false);

    // 3. Blank reason rejected
    const manualBlankReason = await send(filmPort, {
      type: "manual",
      supplierId: "wrapnest",
      packs: 3,
      reason: "   ",
    });
    expect(manualBlankReason.ok).toBe(false);

    // 4. Exceeding remaining net demand rejected (film needs 3 rolls, ordering 4 fails)
    const manualExcess = await send(filmPort, {
      type: "manual",
      supplierId: "wrapnest",
      packs: 4,
      reason: "Over-order test",
    });
    expect(manualExcess.ok).toBe(false);

    // 5. Duplicate coverage blocked (bearing is already covered in film preset)
    const manualDuplicate = await send(filmPort, {
      type: "manual",
      supplierId: "axismotion",
      packs: 10,
      reason: "Duplicate check",
    });
    expect(manualDuplicate.ok).toBe(false);

    // 6. Late manual order blocked when allowLate is false
    await send(filmPort, {
      type: "policy",
      policy: { ...filmPort.getSnapshot().policy, allowLate: false },
      budget: filmPort.getSnapshot().run.budget,
    });
    const manualLateBlocked = await send(filmPort, {
      type: "manual",
      supplierId: "polytrail",
      packs: 3,
      reason: "Late order",
    });
    expect(manualLateBlocked.ok).toBe(false);

    // 7. Unverified paint blocks manual order
    const paintPort = await createMemPort("paint", true);
    const manualUnverified = await send(paintPort, {
      type: "manual",
      supplierId: "chromaforge",
      packs: 1,
      reason: "Unverified paint",
    });
    expect(manualUnverified.ok).toBe(false);

    filmPort.dispose();
    paintPort.dispose();
  });

  it("refunds only unreceived portion on cancellation and blocks stock injection on unknown paint", async () => {
    const port = await createMemPort("bearing", true);
    const dec = port.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    const axis = dec.quotes.find((q) => q.supplierId === "axismotion")!;
    await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "approve",
      reason: "OK",
    });
    await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "submit",
      reason: "Submit",
    });
    expect(port.getSnapshot().spent).toBe(2880000);
    const orderId = port.getSnapshot().orders[0].id;

    // Receive 40 out of 120 bearings (1/3 = ₹9,600)
    const recRes = await send(port, {
      type: "inject",
      event: { kind: "receipt", orderId, quantity: 40 },
    });
    expect(recRes.ok).toBe(true);
    expect(port.getSnapshot().orders[0].status).toBe("partial");

    // Cancel remaining 80 bearings -> only ₹19,200 refunded, ₹9,600 stays spent
    const cancelRes = await send(port, {
      type: "cancel",
      orderId,
      reason: "Cancel remaining",
    });
    expect(cancelRes.ok).toBe(true);

    // Receipt while cancelRequested must be rejected
    const recWhileCancelling = await send(port, {
      type: "inject",
      event: { kind: "receipt", orderId, quantity: 10 },
    });
    expect(recWhileCancelling.ok).toBe(false);

    await send(port, { type: "step", minutes: 20 });
    expect(port.getSnapshot().orders[0].status).toBe("cancelled");
    expect(port.getSnapshot().spent).toBe(960000);
    port.dispose();

    // Stock injection on unknown paint must be rejected
    const paintPort = await createMemPort("paint", true);
    const before = paintPort.getSnapshot();
    const badStock = await send(paintPort, {
      type: "inject",
      event: { kind: "stock", material: "paint", quantity: 40000 },
    });
    expect(badStock.ok).toBe(false);
    expect(paintPort.getSnapshot()).toBe(before);
    expect(paintPort.getSnapshot().inventory.paint.onHand).toBeNull();
    paintPort.dispose();
  });

  it("keeps rejected commands side-effect free, disarms approvals on hold/wait, and guards exact +30 min expiry", async () => {
    const port = await createMemPort("bearing", true);
    const dec = port.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    const axis = dec.quotes.find((q) => q.supplierId === "axismotion")!;

    // Stale version command is strictly side-effect free
    const beforeStale = port.getSnapshot();
    const staleCmd = await port.command({
      commandId: "stale-cmd",
      expectedVersion: 999,
      action: { type: "play" },
    });
    expect(staleCmd.ok).toBe(false);
    expect(port.getSnapshot()).toBe(beforeStale);

    // Approve at minute 5 -> expires at minute 35 (exact +30 min)
    await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "approve",
      reason: "Window test",
    });

    await send(port, { type: "step", minutes: 30 }); // clock.minute === 35 === expiresAt
    const snapAt35 = port.getSnapshot();
    expect(snapAt35.clock.minute).toBe(35);
    const exactExpirySub = await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "submit",
      reason: "At exact 30m boundary",
    });
    expect(exactExpirySub.ok).toBe(false);
    expect(exactExpirySub.message).toMatch(/expired/i);
    // Side-effect free rejection: snapshot ref unchanged
    expect(port.getSnapshot()).toBe(snapAt35);

    // Re-approve, then HOLD -> must disarm open approval & block autonomous submit
    await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "approve",
      reason: "Before hold",
    });
    await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "hold",
      reason: "Hold check",
    });
    expect(
      port.getSnapshot().approvals.filter((a) => a.status === "approved"),
    ).toHaveLength(0);

    const subAfterHold = await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "submit",
      reason: "Should fail after hold",
    });
    expect(subAfterHold.ok).toBe(false);

    // Switching to autonomous mode while held must NOT auto-execute
    await send(port, { type: "guided", enabled: false });
    expect(port.getSnapshot().orders).toHaveLength(0);

    // WAIT -> re-evaluating before wait expires must preserve waiting & prevent auto-execution
    await send(port, {
      type: "review",
      decisionId: "bearing",
      revision: dec.revision,
      supplierId: "axismotion",
      quoteHash: axis.hash,
      action: "wait",
      reason: "Wait 24h",
    });
    await send(port, {
      type: "inject",
      event: { kind: "stock", material: "steel", quantity: 100 },
    });
    await send(port, { type: "step", minutes: 300 });
    expect(port.getSnapshot().decisions.find((d) => d.id === "bearing")?.status).toBe(
      "waiting",
    );
    expect(port.getSnapshot().orders).toHaveLength(0);
    port.dispose();
  });

  it("invalidates quote cache on quality/evidence/expiry/policy changes, clears expired flood, and refreshes ETA without breaking approvals", async () => {
    const port = await createMemPort("film", true);
    const dec0 = port.getSnapshot().decisions.find((d) => d.id === "film")!;
    const wrap0 = dec0.quotes.find((q) => q.supplierId === "wrapnest")!;
    expect(wrap0.eta).toBe(2885);

    // 1. Advancing 15 minutes updates WrapNest ETA (2885 -> 2900) without invalidating active approval!
    await send(port, {
      type: "review",
      decisionId: "film",
      revision: dec0.revision,
      supplierId: "wrapnest",
      quoteHash: wrap0.hash,
      action: "approve",
      reason: "Keep valid during time tick",
    });
    await send(port, { type: "step", minutes: 15 }); // minute = 20
    const decAt20 = port.getSnapshot().decisions.find((d) => d.id === "film")!;
    const wrapAt20 = decAt20.quotes.find((q) => q.supplierId === "wrapnest")!;
    expect(decAt20.revision).toBe(dec0.revision);
    expect(wrapAt20.hash).toBe(wrap0.hash);
    expect(wrapAt20.eta).toBe(2900);

    // 2. Supplier quality injection must immediately recalculate quote score (not cached)
    const oldScore = wrapAt20.score;
    await send(port, {
      type: "inject",
      event: {
        kind: "supplier",
        supplierId: "wrapnest",
        capacity: 6,
        quality: 60,
        approved: true,
        specValid: true,
      },
    });
    const wrapAfterQuality = port
      .getSnapshot()
      .decisions.find((d) => d.id === "film")!
      .quotes.find((q) => q.supplierId === "wrapnest")!;
    expect(wrapAfterQuality.score).toBeLessThan(oldScore);

    // 3. Uncertain flood evidence forces review & removes confirmed high-risk block
    await send(port, {
      type: "inject",
      event: { kind: "evidence", confirmed: false },
    });
    const decUncertain = port.getSnapshot().decisions.find((d) => d.id === "film")!;
    const flexUncertain = decUncertain.quotes.find((q) => q.supplierId === "flexora")!;
    expect(decUncertain.status).toBe("review");
    expect(flexUncertain.risk).not.toBe("high");
    expect(flexUncertain.review).toBe(true);

    // 4. Expired flood closure does NOT remain confirmed high risk due to delivery history alone
    const freshFilm = await createMemPort("film", true);
    await send(freshFilm, { type: "step", minutes: 1445 - 5 }); // minute = 1445 > flood.expiresAt (1444)
    const decAfterExpiry = freshFilm.getSnapshot().decisions.find((d) => d.id === "film")!;
    const flexAfterExpiry = decAfterExpiry.quotes.find((q) => q.supplierId === "flexora")!;
    expect(flexAfterExpiry.risk).not.toBe("high");
    expect(freshFilm.getSnapshot().routes.find((r) => r.supplierId === "flexora")?.blocked).toBe(false);

    // 5. Policy boundaries: exact ₹50,000 autoLimit and exact 10% riseLimitPct
    const steelPort = await createMemPort("steel", true);
    await send(steelPort, {
      type: "inject",
      event: { kind: "quote", supplierId: "ferropeak", price: 55000 }, // exact +10%
    });
    const dec10 = steelPort.getSnapshot().decisions.find((d) => d.id === "steel")!;
    expect(dec10.status).toBe("ready"); // +10% does NOT require review

    await send(steelPort, {
      type: "inject",
      event: { kind: "quote", supplierId: "ferropeak", price: 55500 }, // +11% > 10%
    });
    const dec11 = steelPort.getSnapshot().decisions.find((d) => d.id === "steel")!;
    expect(dec11.status).toBe("review"); // +11% triggers review

    // Exact autoLimit ₹50,000 vs ₹50,001
    const bearingPort = await createMemPort("bearing", true);
    await send(bearingPort, {
      type: "policy",
      policy: { ...bearingPort.getSnapshot().policy, autoLimit: 2880000 }, // exact ₹28,800
      budget: 20000000,
    });
    expect(bearingPort.getSnapshot().decisions.find((d) => d.id === "bearing")?.status).toBe("ready");
    await send(bearingPort, {
      type: "policy",
      policy: { ...bearingPort.getSnapshot().policy, autoLimit: 2879999 },
      budget: 20000000,
    });
    expect(bearingPort.getSnapshot().decisions.find((d) => d.id === "bearing")?.status).toBe("review");

    // 6. Under-three-shift trigger & short remaining horizon covered on hand (no bogus duplicate avoided value)
    const horizonPort = await createMemPort("bearing", true);
    await send(horizonPort, {
      type: "inject",
      event: { kind: "stock", material: "bearing", quantity: 140 }, // 3.5 shifts >= 3, shortage 60
    });
    expect(horizonPort.getSnapshot().decisions.find((d) => d.id === "bearing")?.status).toBe("monitor");

    // Advance 11 slots (22 bearings consumed -> 118 pc = 2.95 shifts < 3) -> triggers ready!
    await send(horizonPort, { type: "step", minutes: 11 * 24 });
    expect(horizonPort.getSnapshot().decisions.find((d) => d.id === "bearing")?.status).toBe("ready");

    // 7. Short remaining horizon fully covered on hand avoids bogus duplicate value
    const gasketPort = await createMemPort("gasket", true);
    await send(gasketPort, { type: "step", minutes: 4320 }); // Day 4, po-manual already received -> 60 on hand, 40 remaining
    const gasketDec = gasketPort.getSnapshot().decisions.find((d) => d.id === "gasket")!;
    expect(gasketDec.status).toBe("monitor");
    expect(gasketDec.reason).toMatch(/Stock covers remaining demand/i);
    expect(gasketPort.getSnapshot().avoided).toBe(480000); // Unchanged from opening

    // 8. Delayed committed inbound explicitly flags reconciliation
    const delayedGasket = await createMemPort("gasket", true);
    await send(delayedGasket, {
      type: "inject",
      event: { kind: "delay", orderId: "po-manual", minutes: 2000 },
    });
    const delayedDec = delayedGasket.getSnapshot().decisions.find((d) => d.id === "gasket")!;
    expect(delayedDec.status).toBe("review");
    expect(delayedDec.reason).toMatch(/reconcile/i);

    port.dispose();
    freshFilm.dispose();
    steelPort.dispose();
    bearingPort.dispose();
    horizonPort.dispose();
    gasketPort.dispose();
    delayedGasket.dispose();
  });

  it(
    "replays and branches early opening entries cleanly, preserves event timestamps on large steps, matches 1x/20x/step parity, and fails atomically on storage error",
    async () => {
    // 1. Early opening replay (seq 2 @ minute 2) must keep pending slots and not leak minute-4 flood
    const port = await createMemPort("film", true);
    const replay2 = await port.replay(2);
    expect(replay2.clock.minute).toBe(2);
    expect(replay2.events).toHaveLength(2);
    expect(replay2.evidence.some((e) => e.id === "flood")).toBe(false);
    expect(replay2.routes.find((r) => r.supplierId === "flexora")?.blocked).toBe(false);
    expect(replay2.pending.filter((p) => p.type === "slot")).toHaveLength(100);

    // Branching at seq 2 and stepping past minute 4 fires flood at minute 4 and ships Day 1 20 pumps!
    const br = await send(port, { type: "branch", sequence: 2 });
    expect(br.ok).toBe(true);
    await send(port, { type: "step", minutes: 500 });
    expect(port.getSnapshot().production.shipped).toBe(20);
    expect(port.getSnapshot().events.some((e) => e.type === "bulletin" && e.simMinute === 4)).toBe(true);
    port.dispose();

    // 2. Large step must NOT overwrite earlier journal entry timestamps
    const stepPort = await createMemPort("film", true);
    await send(stepPort, { type: "step", minutes: 1000 }); // clock -> 1005
    const events = stepPort.getSnapshot().events;
    const day1EndEvent = events.find((e) => e.type === "shift-end" && e.entityId === "day-1")!;
    expect(day1EndEvent.simMinute).toBe(480);
    const replayedDay1 = await stepPort.replay(day1EndEvent.sequence);
    expect(replayedDay1.clock.minute).toBe(480);
    expect(replayedDay1.production.shipped).toBe(20);
    stepPort.dispose();

    // 3. 1x (1-min steps) vs 20x (20-min steps) vs large step parity
    const p1 = await createMemPort("bearing", false);
    const p20 = await createMemPort("bearing", false);
    const pLarge = await createMemPort("bearing", false);

    for (let m = 5; m < dayEnd(5); m += 1) {
      await send(p1, { type: "step", minutes: 1 });
    }
    for (let m = 5; m < dayEnd(5); m += 20) {
      await send(p20, { type: "step", minutes: Math.min(20, dayEnd(5) - m) });
    }
    await send(pLarge, { type: "step", minutes: dayEnd(5) - 5 });

    const norm = (s: ReturnType<BrowserSimulationPort["getSnapshot"]>) => ({
      minute: s.clock.minute,
      production: s.production,
      spent: s.spent,
      inventory: s.inventory,
      orders: s.orders,
      events: s.events.map((e) => [e.simMinute, e.type, e.entityId, e.payload.message]),
    });
    expect(norm(p1.getSnapshot())).toEqual(norm(pLarge.getSnapshot()));
    expect(norm(p20.getSnapshot())).toEqual(norm(pLarge.getSnapshot()));
    p1.dispose();
    p20.dispose();
    pLarge.dispose();

    // 4. Atomic storage failure leaves live snapshot & journal untouched (no uncommitted PO)
    const failingStorage = new FailingCommitStorage();
    const atomicPort = new BrowserSimulationPort({
      storage: failingStorage,
      preset: "bearing",
      guided: true,
    });
    await atomicPort.init({ preset: "bearing", guided: true });
    const beforeFail = atomicPort.getSnapshot();
    const bDec = beforeFail.decisions.find((d) => d.id === "bearing")!;
    const bAxis = bDec.quotes.find((q) => q.supplierId === "axismotion")!;
    await send(atomicPort, {
      type: "review",
      decisionId: "bearing",
      revision: bDec.revision,
      supplierId: "axismotion",
      quoteHash: bAxis.hash,
      action: "approve",
      reason: "Atomic test",
    });
    const beforeSubmit = atomicPort.getSnapshot();

    failingStorage.failNextCommit = true;
    const failedSubmit = await send(atomicPort, {
      type: "review",
      decisionId: "bearing",
      revision: bDec.revision,
      supplierId: "axismotion",
      quoteHash: bAxis.hash,
      action: "submit",
      reason: "Should fail atomically",
    });
    expect(failedSubmit.ok).toBe(false);
    expect(atomicPort.getSnapshot()).toBe(beforeSubmit);
    expect(atomicPort.getSnapshot().orders).toHaveLength(0);
    expect(atomicPort.getSnapshot().spent).toBe(0);
    atomicPort.dispose();
  },
  30000,
  );
});
