import { describe, expect, it } from "vitest";
import {
  dayEnd,
  golden,
  seed,
  slots,
  stock,
  type Preset,
} from "../../contracts";
import {
  BrowserSimulationPort,
  MemorySimulationStorage,
  getShiftSummary,
} from "../../web/simulation";

async function createTestPort(preset: Preset, guided = true) {
  const port = new BrowserSimulationPort({
    storage: new MemorySimulationStorage(),
    preset,
    guided,
  });
  await port.init({ preset, guided });
  return port;
}

async function sendCmd(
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

describe("Step 6 presets and golden invariants", () => {
  it("evaluates all 5 managed decisions with id=material at startup for every preset", async () => {
    for (const preset of ["film", "bearing", "steel", "gasket", "paint", "monsoon"] as const) {
      const port = await createTestPort(preset, true);
      const snap = port.getSnapshot();
      expect(snap.clock.minute).toBe(5);
      expect(snap.clock.paused).toBe(true);
      expect(snap.run.guided).toBe(true);
      expect(snap.decisions.map((d) => d.id)).toEqual([
        "bearing",
        "steel",
        "film",
        "gasket",
        "paint",
      ]);
      expect(snap.events.every((e) => typeof e.payload.message === "string")).toBe(true);
      port.dispose();
    }
  });

  it("matches golden Normal bearings in both autonomous and guided modes", async () => {
    const autoPort = await createTestPort("bearing", false);
    const autoSnap = autoPort.getSnapshot();
    const bearingOrders = autoSnap.orders.filter((o) => o.material === "bearing");
    expect(bearingOrders).toHaveLength(1);
    expect(bearingOrders[0]).toMatchObject({
      supplierId: golden.bearing.winner,
      packs: golden.bearing.packs,
      total: golden.bearing.cost,
    });
    expect(autoSnap.spent).toBe(golden.bearing.cost);
    expect(autoSnap.run.budget - autoSnap.spent).toBe(golden.bearing.available);

    await sendCmd(autoPort, { type: "step", minutes: dayEnd(5) - 5 });
    const endSnap = autoPort.getSnapshot();
    expect(endSnap.production.shipped).toBe(100);
    expect(endSnap.orders.filter((o) => o.material === "bearing")).toHaveLength(1);
    expect(
      endSnap.events.filter(
        (e) => e.type === "receipt" && e.entityId === bearingOrders[0].id,
      ),
    ).toHaveLength(golden.bearing.receipts);
    expect(endSnap.spent).toBe(golden.bearing.cost);
    autoPort.dispose();
  });

  it("matches golden Steel shock: +22% triggers review on entire decision", async () => {
    const port = await createTestPort("steel", false);
    const snap = port.getSnapshot();
    const steelDec = snap.decisions.find((d) => d.id === "steel")!;

    // Even in autonomous mode, preferred spike > 10% blocks auto-submit and holds for review.
    expect(steelDec.status).toBe("review");
    expect(steelDec.recommended).toBe(golden.steel.winner);
    expect(snap.orders).toHaveLength(0);

    const ferro = steelDec.quotes.find((q) => q.supplierId === "ferropeak")!;
    const alloy = steelDec.quotes.find((q) => q.supplierId === "alloybridge")!;
    const iron = steelDec.quotes.find((q) => q.supplierId === "ironvale")!;

    expect(ferro.total).toBe(golden.steel.preferred);
    expect(alloy.total).toBe(golden.steel.cost);
    expect(ferro.total - alloy.total).toBe(golden.steel.savings);
    expect(iron.total).toBe(golden.steel.late);
    expect(iron.eligible).toBe(false);
    expect(alloy.review).toBe(golden.steel.requiresReview);
    port.dispose();
  });

  it("matches golden Film disruption and leaves 60 m after shipping 100 pumps", async () => {
    const port = await createTestPort("film", true);
    const snap = port.getSnapshot();
    const filmDec = snap.decisions.find((d) => d.id === "film")!;
    expect(filmDec.shortage).toBe(golden.film.short);
    expect(filmDec.recommended).toBe(golden.film.winner);

    const flexora = filmDec.quotes.find((q) => q.supplierId === "flexora")!;
    const wrapnest = filmDec.quotes.find((q) => q.supplierId === "wrapnest")!;
    const polytrail = filmDec.quotes.find((q) => q.supplierId === "polytrail")!;

    expect(flexora.risk).toBe("high");
    expect(flexora.eligible).toBe(false);
    expect(flexora.total).toBe(360000);
    expect(wrapnest.eligible).toBe(true);
    expect(wrapnest.packs).toBe(golden.film.packs);
    expect(wrapnest.total).toBe(375000);
    expect(polytrail.eligible).toBe(false);
    expect(polytrail.total).toBe(315000);

    const apr = await sendCmd(port, {
      type: "review",
      decisionId: "film",
      revision: filmDec.revision,
      supplierId: "wrapnest",
      quoteHash: wrapnest.hash,
      action: "approve",
      reason: "Flood bypass",
    });
    expect(apr.ok).toBe(true);
    expect(port.getSnapshot().spent).toBe(0);

    const sub = await sendCmd(port, {
      type: "review",
      decisionId: "film",
      revision: filmDec.revision,
      supplierId: "wrapnest",
      quoteHash: wrapnest.hash,
      action: "submit",
      reason: "Confirm WrapNest",
    });
    expect(sub.ok).toBe(true);
    expect(port.getSnapshot().spent).toBe(375000);

    await sendCmd(port, { type: "step", minutes: dayEnd(5) - 5 });
    const endSnap = port.getSnapshot();
    expect(endSnap.production.shipped).toBe(100);
    expect(endSnap.inventory.film.onHand).toBe(golden.film.remaining);
    port.dispose();
  });

  it("matches golden Duplicate gasket including partial receipt and delayed inbound", async () => {
    const port = await createTestPort("gasket", false);
    const snap = port.getSnapshot();
    expect(snap.spent).toBe(0); // Existing manual gasket order predates opening budget.
    expect(snap.orders).toHaveLength(1);
    expect(snap.orders[0].id).toBe("po-manual");
    expect(snap.avoided).toBe(golden.gasket.avoided);
    expect(snap.decisions.find((d) => d.id === "gasket")?.status).toBe("monitor");

    // Partial receipt of 20 gaskets
    const partialRes = await sendCmd(port, {
      type: "inject",
      event: { kind: "receipt", orderId: "po-manual", quantity: 20 },
    });
    expect(partialRes.ok).toBe(true);
    const afterPartial = port.getSnapshot();
    expect(afterPartial.inventory.gasket.onHand).toBe(60);
    expect(afterPartial.orders[0].status).toBe("partial");
    expect(afterPartial.orders).toHaveLength(1); // Still no new order!
    expect(afterPartial.decisions.find((d) => d.id === "gasket")?.status).toBe(
      "monitor",
    );

    // Delay remaining 40 past Day 4 first slot -> creates timing gap -> review!
    const delayMinutes = slots[60] - afterPartial.orders[0].eta + 10;
    const delayRes = await sendCmd(port, {
      type: "inject",
      event: { kind: "delay", orderId: "po-manual", minutes: delayMinutes },
    });
    expect(delayRes.ok).toBe(true);
    const afterDelay = port.getSnapshot();
    expect(stock(afterDelay, "gasket").gap).toBeGreaterThan(0);
    expect(afterDelay.decisions.find((d) => d.id === "gasket")?.status).toBe(
      "review",
    );
    port.dispose();
  });

  it("matches golden Paint ambiguity for both L and drum resolutions without touching raw arithmetic", async () => {
    const portL = await createTestPort("paint", true);
    expect(portL.getSnapshot().inventory.paint.onHand).toBeNull();
    expect(portL.getSnapshot().decisions.find((d) => d.id === "paint")?.status).toBe(
      "clarify",
    );

    // Advancing while paint is null blocks assembly cleanly without NaN/arithmetic.
    await sendCmd(portL, { type: "step", minutes: 30 });
    expect(portL.getSnapshot().production.assembled).toBe(0);
    expect(portL.getSnapshot().production.idleSlots).toBe(1);
    expect(portL.getSnapshot().inventory.paint.onHand).toBeNull();

    // Fresh port: resolve to Litres -> 40 L -> needs 1 drum @ ₹6,000, leaves 10 L.
    const portLitres = await createTestPort("paint", false);
    const resL = await sendCmd(portLitres, {
      type: "resolve",
      unit: "L",
      reason: "Verified dipstick label in L",
    });
    expect(resL.ok).toBe(true);
    const snapL = portLitres.getSnapshot();
    expect(snapL.inventory.paint.onHand).toBe(40000);
    const paintOrders = snapL.orders.filter((o) => o.material === "paint");
    expect(paintOrders).toHaveLength(1);
    expect(paintOrders[0].packs).toBe(golden.paint.litres.packs);
    expect(paintOrders[0].total).toBe(golden.paint.litres.cost);

    await sendCmd(portLitres, { type: "step", minutes: dayEnd(5) - 5 });
    expect(portLitres.getSnapshot().production.shipped).toBe(100);
    expect(portLitres.getSnapshot().inventory.paint.onHand).toBe(
      golden.paint.litres.remaining,
    );

    // Fresh port: resolve to Drums -> 40 drums = 800 L -> 0 orders.
    const portDrums = await createTestPort("paint", false);
    await sendCmd(portDrums, {
      type: "resolve",
      unit: "drum",
      reason: "Warehouse tally confirmed 20 L drums",
    });
    const snapD = portDrums.getSnapshot();
    expect(snapD.inventory.paint.onHand).toBe(golden.paint.drums.opening);
    expect(snapD.orders.filter((o) => o.material === "paint")).toHaveLength(
      golden.paint.drums.packs,
    );
    expect(
      snapD.events.some((e) => e.type === "resolve" && e.entityId === "paint"),
    ).toBe(true);

    portL.dispose();
    portLitres.dispose();
    portDrums.dispose();
  });

  it("runs Monsoon Crisis combining all 5 conditions and produces shift summary", async () => {
    const port = await createTestPort("monsoon", true);
    const s0 = port.getSnapshot();
    expect(s0.orders.some((o) => o.id === "po-manual")).toBe(true);
    expect(s0.decisions.find((d) => d.id === "film")?.recommended).toBe("wrapnest");
    expect(s0.decisions.find((d) => d.id === "bearing")?.recommended).toBe("axismotion");
    expect(s0.decisions.find((d) => d.id === "steel")?.status).toBe("review");
    expect(s0.decisions.find((d) => d.id === "gasket")?.status).toBe("monitor");
    expect(s0.decisions.find((d) => d.id === "paint")?.status).toBe("clarify");
    expect(s0.avoided).toBe(480000);

    // Resolve paint as L, approve & submit film, bearing, steel, paint
    await sendCmd(port, { type: "resolve", unit: "L", reason: "Verified 40 L" });

    for (const mat of ["bearing", "steel", "film", "paint"] as const) {
      const dec = port.getSnapshot().decisions.find((d) => d.id === mat)!;
      const quote = dec.quotes.find((q) => q.supplierId === dec.recommended)!;
      await sendCmd(port, {
        type: "review",
        decisionId: mat,
        revision: dec.revision,
        supplierId: quote.supplierId,
        quoteHash: quote.hash,
        action: "approve",
        reason: "Monsoon recovery",
      });
      await sendCmd(port, {
        type: "review",
        decisionId: mat,
        revision: dec.revision,
        supplierId: quote.supplierId,
        quoteHash: quote.hash,
        action: "submit",
        reason: "Monsoon order",
      });
    }

    await sendCmd(port, { type: "step", minutes: dayEnd(5) - 5 });
    const summary = getShiftSummary(port.getSnapshot());
    expect(summary.shipped).toBe(100);
    expect(summary.overdueUnits).toBe(0);
    expect(summary.avoided).toBe(480000);
    expect(summary.approvalCount).toBe(4);
    expect(summary.spent).toBe(
      seed.bom.length > 0 ? 2880000 + 3240000 + 375000 + 600000 : 0,
    );
    port.dispose();
  });
});
