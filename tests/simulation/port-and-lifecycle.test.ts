import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { slots } from "../../contracts";
import {
  BrowserSimulationPort,
  MemorySimulationStorage,
  answerAskForge,
  createBrowserPort,
  exportAuditCsv,
  exportAuditJson,
} from "../../web/simulation";
import { useInteractionStore } from "../../web/interaction";

async function clearDb(dbName: string) {
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
}

describe("Port lifecycle, clock, races, replay, branch, IndexedDB recovery, and interaction store", () => {
  const createdDbs: string[] = [];

  afterEach(async () => {
    vi.useRealTimers();
    useInteractionStore.getState().resetInteraction();
    for (const db of createdDbs.splice(0)) {
      await clearDb(db);
    }
  });

  it("creates browser port via named export and restores full state and journal from IndexedDB", async () => {
    // Test default createBrowserPort export
    const defaultPort = await createBrowserPort();
    expect(defaultPort.getSnapshot().clock.minute).toBe(5);
    expect(defaultPort.getSnapshot().clock.paused).toBe(true);
    expect(defaultPort.getSnapshot().run.guided).toBe(true);
    (defaultPort as BrowserSimulationPort).dispose();
    await clearDb("forge-simulation-v1");

    const dbName = "forge-restore-test-" + Math.random().toString(36).slice(2);
    createdDbs.push(dbName);

    const port1 = new BrowserSimulationPort({ dbName, preset: "film", guided: true });
    await port1.init({ preset: "film", guided: true });

    const dec = port1.getSnapshot().decisions.find((d) => d.id === "film")!;
    const wrap = dec.quotes.find((q) => q.supplierId === "wrapnest")!;

    await port1.command({
      commandId: "c-apr",
      expectedVersion: port1.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: dec.revision,
        supplierId: "wrapnest",
        quoteHash: wrap.hash,
        action: "approve",
        reason: "Approved",
      },
    });
    await port1.command({
      commandId: "c-sub",
      expectedVersion: port1.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: dec.revision,
        supplierId: "wrapnest",
        quoteHash: wrap.hash,
        action: "submit",
        reason: "Submit",
      },
    });
    await port1.command({
      commandId: "c-step",
      expectedVersion: port1.getSnapshot().version,
      action: { type: "step", minutes: 500 },
    });
    const savedVersion = port1.getSnapshot().version;
    const savedSpent = port1.getSnapshot().spent;
    const savedShipped = port1.getSnapshot().production.shipped;
    const savedEventsLen = port1.getSnapshot().events.length;
    port1.dispose();

    // Reload a brand-new port instance against the same IndexedDB
    const port2 = new BrowserSimulationPort({ dbName });
    await port2.init();
    const restored = port2.getSnapshot();
    expect(restored.version).toBe(savedVersion);
    expect(restored.spent).toBe(savedSpent);
    expect(restored.production.shipped).toBe(savedShipped);
    expect(restored.events).toHaveLength(savedEventsLen);

    // Idempotency survives reload!
    const retry = await port2.command({
      commandId: "c-sub",
      expectedVersion: 999,
      action: {
        type: "review",
        decisionId: "film",
        revision: dec.revision,
        supplierId: "wrapnest",
        quoteHash: wrap.hash,
        action: "submit",
        reason: "Submit",
      },
    });
    expect(retry.ok).toBe(true);
    expect(port2.getSnapshot().orders).toHaveLength(1);
    port2.dispose();
  });

  it("advances simulated clock at 6 min/s * speed independently of agent stop", async () => {
    vi.useFakeTimers();

    const port = new BrowserSimulationPort({
      storage: new MemorySimulationStorage(),
      preset: "film",
      guided: false,
      tickIntervalMs: 50,
    });
    await port.init({ preset: "film", guided: false });

    // Pause agent stop independently; clock should still advance when played!
    const stopRes = await port.command({
      commandId: "stop-early",
      expectedVersion: 0, // Stale version must still succeed for stop!
      action: { type: "stop" },
    });
    expect(stopRes.ok).toBe(true);
    expect(port.getSnapshot().run.stopped).toBe(true);

    await port.command({
      commandId: "play-1",
      expectedVersion: port.getSnapshot().version,
      action: { type: "play" },
    });
    await vi.advanceTimersByTimeAsync(10000); // 10s at 1x = 60 sim minutes
    expect(port.getSnapshot().clock.minute).toBe(65);

    await port.command({
      commandId: "speed-5",
      expectedVersion: port.getSnapshot().version,
      action: { type: "speed", speed: 5 },
    });
    await vi.advanceTimersByTimeAsync(2000); // 2s at 5x = 60 sim minutes
    expect(port.getSnapshot().clock.minute).toBe(125);

    await port.command({
      commandId: "speed-20",
      expectedVersion: port.getSnapshot().version,
      action: { type: "speed", speed: 20 },
    });
    await vi.advanceTimersByTimeAsync(1000); // 1s at 20x = 120 sim minutes
    expect(port.getSnapshot().clock.minute).toBe(245);
    port.dispose();
  });

  it("enforces immutable snapshots for useSyncExternalStore, idempotency, and stale/expired approvals", async () => {
    const dbName = "forge-immut-test-" + Math.random().toString(36).slice(2);
    createdDbs.push(dbName);
    const port = new BrowserSimulationPort({ dbName, preset: "bearing", guided: true });
    await port.init({ preset: "bearing", guided: true });

    const s1 = port.getSnapshot();
    const s1Again = port.getSnapshot();
    expect(s1).toBe(s1Again);
    expect(Object.isFrozen(s1)).toBe(true);
    expect(() => {
      (s1 as { spent: number }).spent = 999;
    }).toThrow();

    const dec = s1.decisions.find((d) => d.id === "bearing")!;
    const axis = dec.quotes.find((q) => q.supplierId === "axismotion")!;

    // Submit without approval fails
    const noApr = await port.command({
      commandId: "sub-no-apr",
      expectedVersion: s1.version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "No approval",
      },
    });
    expect(noApr.ok).toBe(false);

    // Approve -> expires after 30 minutes
    await port.command({
      commandId: "apr-1",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "approve",
        reason: "OK",
      },
    });
    await port.command({
      commandId: "step-31",
      expectedVersion: port.getSnapshot().version,
      action: { type: "step", minutes: 31 },
    });
    const expiredSub = await port.command({
      commandId: "sub-exp",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "Too late",
      },
    });
    expect(expiredSub.ok).toBe(false);
    expect(expiredSub.message).toMatch(/expired/i);

    // Re-approve, stop, resume, verify old approval is stale, re-approve, submit once, block double submit
    await port.command({
      commandId: "apr-2",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "approve",
        reason: "Fresh",
      },
    });
    await port.command({
      commandId: "stop-race",
      expectedVersion: 0,
      action: { type: "stop" },
    });
    const subWhileStopped = await port.command({
      commandId: "sub-stopped",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "Should fail",
      },
    });
    expect(subWhileStopped.ok).toBe(false);

    await port.command({
      commandId: "resume-1",
      expectedVersion: port.getSnapshot().version,
      action: { type: "resume" },
    });
    const subAfterStop = await port.command({
      commandId: "sub-stale-epoch",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "Stale epoch",
      },
    });
    expect(subAfterStop.ok).toBe(false);

    await port.command({
      commandId: "apr-3",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "approve",
        reason: "Revalidated",
      },
    });
    const subOk = await port.command({
      commandId: "sub-ok",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "Once",
      },
    });
    expect(subOk.ok).toBe(true);
    expect(port.getSnapshot().orders).toHaveLength(1);

    // Double submit with different commandId is blocked
    const dblSub = await port.command({
      commandId: "sub-dbl",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "Double",
      },
    });
    expect(dblSub.ok).toBe(false);
    expect(port.getSnapshot().orders).toHaveLength(1);

    // Reusing commandId with different payload conflicts
    const conflict = await port.command({
      commandId: "sub-ok",
      expectedVersion: port.getSnapshot().version,
      action: { type: "pause" },
    });
    expect(conflict.ok).toBe(false);
    expect(conflict.message).toMatch(/conflict/i);
    port.dispose();
  });

  it("handles manual PO race while approval is open, suppresses duplicate, and supports reject/cancel", async () => {
    const dbName = "forge-race-test-" + Math.random().toString(36).slice(2);
    createdDbs.push(dbName);
    const port = new BrowserSimulationPort({ dbName, preset: "bearing", guided: true });
    await port.init({ preset: "bearing", guided: true });

    const dec = port.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    const axis = dec.quotes.find((q) => q.supplierId === "axismotion")!;

    await port.command({
      commandId: "apr-bearing",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "approve",
        reason: "Pending submit",
      },
    });

    // Competing manual order arrives while approval is open!
    const manualRes = await port.command({
      commandId: "manual-bearing",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "manual",
        supplierId: "primespindle",
        packs: 120,
        reason: "Urgent phone buy",
      },
    });
    expect(manualRes.ok).toBe(true);
    const afterRace = port.getSnapshot();
    expect(afterRace.avoided).toBe(axis.total);
    expect(afterRace.decisions.find((d) => d.id === "bearing")?.status).toBe("monitor");
    expect(afterRace.events.some((e) => e.type === "duplicate-suppressed")).toBe(true);

    // Subsequent submit of stale approval is blocked
    const staleSubmit = await port.command({
      commandId: "sub-race",
      expectedVersion: afterRace.version,
      action: {
        type: "review",
        decisionId: "bearing",
        revision: dec.revision,
        supplierId: "axismotion",
        quoteHash: axis.hash,
        action: "submit",
        reason: "Race submit",
      },
    });
    expect(staleSubmit.ok).toBe(false);
    expect(port.getSnapshot().orders).toHaveLength(1);

    // Cancel transitions confirmed -> cancelRequested -> cancelled and releases spent
    const poId = port.getSnapshot().orders[0].id;
    const cancelReq = await port.command({
      commandId: "cancel-po",
      expectedVersion: port.getSnapshot().version,
      action: { type: "cancel", orderId: poId, reason: "Test cancel" },
    });
    expect(cancelReq.ok).toBe(true);
    expect(port.getSnapshot().orders[0].status).toBe("cancelRequested");

    await port.command({
      commandId: "step-cancel",
      expectedVersion: port.getSnapshot().version,
      action: { type: "step", minutes: 20 },
    });
    expect(port.getSnapshot().orders[0].status).toBe("cancelled");
    expect(port.getSnapshot().spent).toBe(0);

    // Reject requires reason and increments overrides
    const steelDec = port.getSnapshot().decisions.find((d) => d.id === "bearing")!;
    if (steelDec.quotes[0]) {
      const badReject = await port.command({
        commandId: "rej-empty",
        expectedVersion: port.getSnapshot().version,
        action: {
          type: "review",
          decisionId: "bearing",
          revision: steelDec.revision,
          supplierId: steelDec.quotes[0].supplierId,
          quoteHash: steelDec.quotes[0].hash,
          action: "reject",
          reason: "",
        },
      });
      expect(badReject.ok).toBe(false);
    }
    port.dispose();
  });

  it("receives inbound before slot consumption at equal minutes and supports exact replay and branch", async () => {
    const dbName = "forge-replay-test-" + Math.random().toString(36).slice(2);
    createdDbs.push(dbName);
    const port = new BrowserSimulationPort({ dbName, preset: "bearing", guided: true });
    await port.init({ preset: "bearing", guided: true });

    // Step to minute 2784 so PrimeSpindle (120m lead) arrives at exact slot 2904 (Day 3 slot 1)
    await port.command({
      commandId: "step-to-2784",
      expectedVersion: port.getSnapshot().version,
      action: { type: "step", minutes: slots[40] - 120 - 5 },
    });
    const orderMinute = port.getSnapshot().clock.minute;
    expect(orderMinute).toBe(slots[40] - 120);

    await port.command({
      commandId: "manual-exact-eta",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "manual",
        supplierId: "primespindle",
        packs: 120,
        reason: "Exact slot arrival test",
      },
    });
    expect(port.getSnapshot().orders[0].eta).toBe(slots[40]);

    const seqAtOrder =
      port.getSnapshot().events[port.getSnapshot().events.length - 1].sequence;

    // Step past slots[40]: receipt must occur BEFORE slot 40 consumption -> 0 idleSlots!
    await port.command({
      commandId: "step-past-slot40",
      expectedVersion: port.getSnapshot().version,
      action: { type: "step", minutes: 125 },
    });
    expect(port.getSnapshot().production.idleSlots).toBe(0);
    expect(port.getSnapshot().production.assembled).toBe(41);

    // Read-only replay of seqAtOrder does not mutate live snapshot
    const liveBeforeReplay = port.getSnapshot();
    const replayed = await port.replay(seqAtOrder);
    expect(replayed.clock.minute).toBe(orderMinute);
    expect(replayed.production.assembled).toBe(40);
    expect(port.getSnapshot()).toBe(liveBeforeReplay);
    expect(port.getSnapshot().production.assembled).toBe(41);

    // Opening sequence replay (seq 2 = Day 1 08:02)
    const seq2 = await port.replay(2);
    expect(seq2.clock.minute).toBe(2);
    expect(seq2.events).toHaveLength(2);

    // Branch creates a distinct sandbox run at seqAtOrder
    const branchRes = await port.command({
      commandId: "branch-1",
      expectedVersion: port.getSnapshot().version,
      action: { type: "branch", sequence: seqAtOrder },
    });
    expect(branchRes.ok).toBe(true);
    const branched = port.getSnapshot();
    expect(branched.run.id).not.toBe("run-1");
    expect(branched.clock.minute).toBe(orderMinute);
    expect(branched.production.assembled).toBe(40);
    port.dispose();
  });

  it("supports Ask FORGE, audit export, urgent scoring, and Zustand interaction selectors", async () => {
    const dbName = "forge-ask-test-" + Math.random().toString(36).slice(2);
    createdDbs.push(dbName);
    const port = new BrowserSimulationPort({ dbName, preset: "film", guided: true });
    await port.init({ preset: "film", guided: true });

    const snap = port.getSnapshot();
    const why = answerAskForge("Why this supplier?", snap, "film");
    expect(why.supported).toBe(true);
    expect(why.evidenceIds).toContain("flood");

    const machines = answerAskForge("Show affected machines", snap, "film");
    expect(machines.supported).toBe(true);
    expect(machines.cameraJump?.station).toBe("packaging");

    const whatIf = answerAskForge("What if demand rises by 50?", snap, "film");
    expect(whatIf.supported).toBe(true);
    expect(whatIf.whatIfBranches).toHaveLength(3);
    expect(port.getSnapshot().run.target).toBe(100);

    const unsupported = answerAskForge("Who is the CEO?", snap, "film");
    expect(unsupported.supported).toBe(false);

    const jsonText = exportAuditJson(snap);
    expect(JSON.parse(jsonText).run.preset).toBe("film");
    const csvText = exportAuditCsv(snap);
    expect(csvText).toContain("sequence,simMinute,time,type,entityId,message");

    // Urgent mode updates scoring weights cleanly
    await port.command({
      commandId: "urgent-policy",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "policy",
        policy: {
          version: 2,
          autoLimit: 5000000,
          riseLimitPct: 10,
          urgent: true,
          allowLate: true,
        },
        budget: 20000000,
      },
    });
    expect(port.getSnapshot().policy.urgent).toBe(true);

    // Zustand interaction store stays completely separate from domain state
    const store = useInteractionStore.getState();
    store.focusCamera("packaging", "film");
    store.setHoveredEntity("station", "packaging");
    store.openDrawer("approvals");
    store.setShowAllDepots(true);
    expect(useInteractionStore.getState().cameraFocus.target).toBe("packaging");
    expect(useInteractionStore.getState().activeDrawer).toBe("approvals");
    expect(useInteractionStore.getState().showAllDepots).toBe(true);
    port.dispose();
  });

  it("enforces review actions (hold, wait, clarify, reject), late exception, coverage, and integer paise invariants", async () => {
    const dbName = "forge-invariants-test-" + Math.random().toString(36).slice(2);
    createdDbs.push(dbName);
    const port = new BrowserSimulationPort({ dbName, preset: "film", guided: true });
    await port.init({ preset: "film", guided: true });

    const dec = port.getSnapshot().decisions.find((d) => d.id === "film")!;
    const wrap = dec.quotes.find((q) => q.supplierId === "wrapnest")!;
    const poly = dec.quotes.find((q) => q.supplierId === "polytrail")!;
    expect(poly.eligible).toBe(false);

    // Reject with reason while recommended is wrapnest increments overrides
    const overridesBefore = port.getSnapshot().overrides;
    await port.command({
      commandId: "rej-valid",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: dec.revision,
        supplierId: wrap.supplierId,
        quoteHash: wrap.hash,
        action: "reject",
        reason: "Testing manual rejection",
      },
    });
    expect(port.getSnapshot().decisions.find((d) => d.id === "film")?.status).toBe("rejected");
    expect(port.getSnapshot().overrides).toBe(overridesBefore + 1);

    // Hold -> status becomes held
    await port.command({
      commandId: "hold-1",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: dec.revision,
        supplierId: "wrapnest",
        quoteHash: wrap.hash,
        action: "hold",
        reason: "Checking dock space",
      },
    });
    expect(port.getSnapshot().decisions.find((d) => d.id === "film")?.status).toBe("held");

    // Wait -> schedules 24h reassessment
    await port.command({
      commandId: "wait-1",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: dec.revision,
        supplierId: "wrapnest",
        quoteHash: wrap.hash,
        action: "wait",
        reason: "Wait 24h",
      },
    });
    expect(port.getSnapshot().decisions.find((d) => d.id === "film")?.status).toBe("waiting");
    await port.command({
      commandId: "step-24h",
      expectedVersion: port.getSnapshot().version,
      action: { type: "step", minutes: 1440 },
    });
    expect(port.getSnapshot().events.some((e) => e.type === "reassess" && e.entityId === "film")).toBe(true);

    const decAfterWait = port.getSnapshot().decisions.find((d) => d.id === "film")!;
    const polyAfterWait = decAfterWait.quotes.find((q) => q.supplierId === "polytrail")!;

    // Late supplier exception requires reason when allowLate is true
    const lateNoReason = await port.command({
      commandId: "late-no-reason",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: decAfterWait.revision,
        supplierId: polyAfterWait.supplierId,
        quoteHash: polyAfterWait.hash,
        action: "approve",
        reason: "",
      },
    });
    expect(lateNoReason.ok).toBe(false);

    const lateWithReason = await port.command({
      commandId: "late-with-reason",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "review",
        decisionId: "film",
        revision: decAfterWait.revision,
        supplierId: polyAfterWait.supplierId,
        quoteHash: polyAfterWait.hash,
        action: "approve",
        reason: "Accepting 2-shift delay to save budget",
      },
    });
    expect(lateWithReason.ok).toBe(true);

    // Budget enforcement blocks orders over remaining budget
    await port.command({
      commandId: "low-budget",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "policy",
        policy: port.getSnapshot().policy,
        budget: 100000, // ₹1,000 < ₹3,150
      },
    });
    const overBudgetManual = await port.command({
      commandId: "over-budget-manual",
      expectedVersion: port.getSnapshot().version,
      action: {
        type: "manual",
        supplierId: "wrapnest",
        packs: 3,
        reason: "Should fail budget check",
      },
    });
    expect(overBudgetManual.ok).toBe(false);

    // Monetary & inventory invariants
    const finalSnap = port.getSnapshot();
    expect(Number.isInteger(finalSnap.spent)).toBe(true);
    expect(Number.isInteger(finalSnap.avoided)).toBe(true);
    expect(finalSnap.spent).toBeLessThanOrEqual(finalSnap.run.budget);
    for (const lot of Object.values(finalSnap.inventory)) {
      if (lot.onHand !== null) {
        expect(Number.isInteger(lot.onHand)).toBe(true);
        expect(lot.onHand).toBeGreaterThanOrEqual(0);
      }
    }
    port.dispose();
  });
});
