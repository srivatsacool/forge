import {
  bom,
  seed,
  SimulationSnapshot,
  type Preset,
  type InventoryLot,
  type PurchaseOrder,
  type ScenarioEvent,
} from "./index";

// Opening facts only. The engine evaluates supplier eligibility and decisions from here.
export function opening(
  preset: Preset = "film",
  runId = "preview",
  seedNumber = seed.seed,
  guided = true,
): SimulationSnapshot {
  const active = (which: Preset) => preset === which || preset === "monsoon";
  const inventory = Object.fromEntries(
    seed.bom.map((b) => {
      const raw = seed.presets[preset][b.id];
      const onHand = raw === undefined ? seed.target * b.perPump : raw;
      const lot: InventoryLot = {
        material: b.id,
        onHand,
        reserved: 0,
        rawValue: onHand ?? seed.paintImport.rawValue,
        rawUnit: onHand === null ? seed.paintImport.rawUnit : b.unit,
        unit: onHand === null ? null : b.unit,
      };
      return [b.id, lot];
    }),
  );
  const events: ScenarioEvent[] = [];
  function log(
    simMinute: number,
    type: string,
    entityId: string,
    message: string,
  ) {
    events.push({
      runId,
      simMinute,
      sequence: events.length + 1,
      type,
      entityId,
      correlationId: runId + "-opening",
      payload: { message },
    });
  }
  const orders: PurchaseOrder[] = [];
  if (active("gasket")) {
    const manual = seed.gasketOrder;
    orders.push({
      ...manual,
      id: "po-manual",
      material: "gasket",
      quantity: manual.packs * bom.gasket.packSize,
      received: 0,
      total: manual.packs * bom.gasket.lastPrice,
      status: "confirmed",
    });
    log(
      manual.orderedAt,
      "manual",
      "po-manual",
      "Manual gasket order confirmed",
    );
  }
  log(0, "shift", "factory", "Shift started");
  log(2, "inventory", "factory", "Inventory checked");
  if (active("film")) log(3, "shortage", "film", "Packaging film low");
  if (active("bearing")) log(3, "shortage", "bearing", "Bearings low");
  if (active("paint")) log(3, "unknown", "paint", "Paint unit unverified");
  if (active("gasket")) log(3, "covered", "gasket", "Inbound covers gaskets");
  if (active("steel")) log(3, "price", "steel", "Steel quote up 22%");
  if (active("film")) log(4, "bulletin", "flexora", "Bridge flooded");
  const suppliers = seed.suppliers.map((s) =>
    s.id === "ferropeak" && active("steel")
      ? { ...s, price: seed.steelShock }
      : s,
  );
  return SimulationSnapshot.parse({
    schemaVersion: 1,
    version: 0,
    run: {
      id: runId,
      seed: seedNumber,
      preset,
      target: seed.target,
      guided,
      stopEpoch: 0,
      stopped: false,
      budget: seed.budget,
    },
    clock: { minute: seed.start, paused: guided, speed: 1 },
    policy: seed.policy,
    inventory,
    suppliers,
    routes: suppliers.map((s) => {
      const blocked = s.id === "flexora" && active("film");
      return {
        supplierId: s.id,
        leadMinutes: blocked ? seed.floodLeadMinutes : s.leadMinutes,
        blocked,
        evidenceIds: blocked ? ["flood", "history"] : [],
      };
    }),
    evidence: active("film")
      ? [
          {
            id: "flood",
            source: "Simulated bulletin",
            summary: "The east crossing is closed to freight.",
            minute: 4,
            expiresAt: 1444,
            mode: "scripted",
            observedAt: null,
            confirmed: true,
          },
          {
            id: "history",
            source: "Simulated receiving log",
            summary: "Recent Flexora deliveries arrived late.",
            minute: 2,
            expiresAt: 7200,
            mode: "scripted",
            observedAt: null,
            confirmed: true,
          },
        ]
      : [],
    orders,
    shipments: orders.map((o) => ({
      id: "shipment-" + o.id,
      orderId: o.id,
      eta: o.eta,
      quantity: o.quantity,
      receivedAt: null,
    })),
    decisions: [],
    approvals: [],
    events,
    pending: [],
    production: {
      assembled: 0,
      shipped: 0,
      dailyShipped: [0, 0, 0, 0, 0],
      idleSlots: 0,
      packingMisses: 0,
    },
    spent: 0,
    avoided: 0,
    overrides: 0,
  });
}
