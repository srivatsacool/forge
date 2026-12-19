import { z } from "zod";
import data from "./seed.v1.json";
import expected from "./golden.v1.json";

// Minutes are relative to Day 1 at 08:00 IST. Money is always integer paise.
const id = z.string().min(1);
const integer = z.int();
const n = integer.nonnegative();
const pos = integer.positive();
const pct = n.max(100);
const risk = z.enum(["low", "medium", "high"]);
export const Material = z.enum([
  "bearing",
  "steel",
  "film",
  "gasket",
  "paint",
  "motor",
  "impeller",
  "housing",
  "fasteners",
]);
export type Material = z.infer<typeof Material>;
export const Preset = z.enum([
  "film",
  "bearing",
  "steel",
  "gasket",
  "paint",
  "monsoon",
]);
export type Preset = z.infer<typeof Preset>;
export const Unit = z.enum(["pc", "mm", "mL"]);
export const Run = z.object({
  id,
  seed: n,
  preset: Preset,
  target: pos,
  guided: z.boolean(),
  stopEpoch: n,
  stopped: z.boolean(),
  budget: n,
});
export type Run = z.infer<typeof Run>;
export const Clock = z.object({
  minute: n,
  paused: z.boolean(),
  speed: z.union([z.literal(1), z.literal(5), z.literal(20)]),
});
export type Clock = z.infer<typeof Clock>;
export const InventoryLot = z
  .object({
    material: Material,
    onHand: n.nullable(),
    reserved: n,
    rawValue: n,
    rawUnit: id,
    unit: Unit.nullable(),
  })
  .refine(
    (lot) => (lot.unit === null) === (lot.onHand === null),
    "Unverified quantities must remain null",
  );
export type InventoryLot = z.infer<typeof InventoryLot>;
export const BOMLine = z.object({
  id: Material,
  name: id,
  perPump: pos,
  packSize: pos,
  unit: Unit,
  packName: id,
  lastPrice: pos,
});
export type BOMLine = z.infer<typeof BOMLine>;
export const Supplier = z.object({
  id,
  name: id,
  material: Material,
  preferred: z.boolean(),
  price: pos,
  leadMinutes: pos,
  reliability: pct,
  risk,
  quality: pct,
  approved: z.boolean(),
  capacity: n,
  moq: pos,
  specValid: z.boolean(),
});
export type Supplier = z.infer<typeof Supplier>;
export const Quote = z.object({
  supplierId: id,
  price: pos,
  packs: n,
  total: n,
  eta: integer,
  risk,
  expiresAt: integer,
  score: z.number().min(0).max(100),
  reasons: z.array(id),
  eligible: z.boolean(),
  review: z.boolean(),
  hash: id,
});
export type Quote = z.infer<typeof Quote>;
export const Route = z.object({
  supplierId: id,
  leadMinutes: pos,
  blocked: z.boolean(),
  evidenceIds: z.array(id),
});
export type Route = z.infer<typeof Route>;
export const RiskEvidence = z.object({
  id,
  source: id,
  summary: id,
  minute: integer,
  expiresAt: integer,
  mode: z.enum(["scripted", "live"]),
  observedAt: z.iso.datetime({ offset: true }).nullable(),
  confirmed: z.boolean(),
});
export type RiskEvidence = z.infer<typeof RiskEvidence>;
export const PurchaseOrder = z.object({
  id,
  supplierId: id,
  material: Material,
  packs: pos,
  quantity: pos,
  received: n,
  total: pos,
  orderedAt: integer,
  eta: integer,
  source: z.enum(["manual", "agent"]),
  status: z.enum([
    "confirmed",
    "partial",
    "shipped",
    "received",
    "cancelRequested",
    "cancelled",
  ]),
});
export type PurchaseOrder = z.infer<typeof PurchaseOrder>;
export const Shipment = z.object({
  id,
  orderId: id,
  eta: integer,
  quantity: pos,
  receivedAt: integer.nullable(),
});
export type Shipment = z.infer<typeof Shipment>;
export const Decision = z.object({
  id,
  material: Material,
  shortage: n.nullable(),
  neededBy: integer.nullable(),
  quotes: z.array(Quote),
  recommended: id.nullable(),
  status: z.enum([
    "monitor",
    "blocked",
    "review",
    "ready",
    "held",
    "rejected",
    "ordered",
    "waiting",
    "clarify",
  ]),
  reason: id,
  revision: n,
});
export type Decision = z.infer<typeof Decision>;
export const Approval = z.object({
  id,
  decisionId: id,
  revision: n,
  quoteHash: id,
  supplierId: id,
  total: pos,
  packs: pos,
  unit: Unit,
  actor: id,
  reason: z.string(),
  expiresAt: integer,
  stopEpoch: n,
  status: z.enum(["pending", "approved", "rejected", "stale", "used"]),
});
export type Approval = z.infer<typeof Approval>;
export const Policy = z.object({
  version: pos,
  autoLimit: n,
  riseLimitPct: pct,
  urgent: z.boolean(),
  allowLate: z.boolean(),
});
export type Policy = z.infer<typeof Policy>;
export const ScenarioEvent = z.object({
  runId: id,
  sequence: pos,
  simMinute: integer,
  type: id,
  entityId: id,
  correlationId: id,
  payload: z.record(id, z.json()),
});
export type ScenarioEvent = z.infer<typeof ScenarioEvent>;
export const Production = z.object({
  assembled: n,
  shipped: n,
  dailyShipped: z.array(n).length(5),
  idleSlots: n,
  packingMisses: n,
});
export type Production = z.infer<typeof Production>;
export const SimulationSnapshot = z.object({
  schemaVersion: z.literal(1),
  version: n,
  run: Run,
  clock: Clock,
  policy: Policy,
  inventory: z.record(Material, InventoryLot),
  suppliers: z.array(Supplier),
  routes: z.array(Route),
  evidence: z.array(RiskEvidence),
  orders: z.array(PurchaseOrder),
  shipments: z.array(Shipment),
  decisions: z.array(Decision),
  approvals: z.array(Approval),
  events: z.array(ScenarioEvent),
  pending: z.array(ScenarioEvent),
  production: Production,
  spent: n,
  avoided: n,
  overrides: n,
});
export type SimulationSnapshot = z.infer<typeof SimulationSnapshot>;
export const ForecastFrame = Production.extend({
  minute: n,
  stock: n.nullable(),
  arrived: z.boolean(),
  spent: n,
});
export type ForecastFrame = z.infer<typeof ForecastFrame>;
export const ForecastBranch = z.object({
  id: z.enum(["A", "B", "C"]),
  supplierId: id,
  delayMinutes: n,
  cost: n,
  eta: integer,
  frames: z.array(ForecastFrame),
  coincidesWith: id.nullable(),
});
export type ForecastBranch = z.infer<typeof ForecastBranch>;
export const Injection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("demand"), target: pos }),
  z.object({ kind: z.literal("weather"), flood: z.boolean() }),
  z.object({ kind: z.literal("quote"), supplierId: id, price: pos }),
  z.object({
    kind: z.literal("supplier"),
    supplierId: id,
    capacity: n,
    quality: pct,
    approved: z.boolean(),
    specValid: z.boolean(),
  }),
  z.object({ kind: z.literal("delay"), orderId: id, minutes: pos }),
  z.object({ kind: z.literal("receipt"), orderId: id, quantity: pos }),
  z.object({ kind: z.literal("stock"), material: Material, quantity: n }),
  z.object({ kind: z.literal("evidence"), confirmed: z.boolean() }),
]);
export type Injection = z.infer<typeof Injection>;
export const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("play") }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("speed"), speed: Clock.shape.speed }),
  z.object({ type: z.literal("step"), minutes: pos }),
  z.object({ type: z.literal("stop") }),
  z.object({ type: z.literal("resume") }),
  z.object({ type: z.literal("guided"), enabled: z.boolean() }),
  z.object({
    type: z.literal("resolve"),
    unit: z.enum(["L", "drum"]),
    reason: id,
  }),
  z.object({ type: z.literal("policy"), policy: Policy, budget: n }),
  z.object({ type: z.literal("inject"), event: Injection }),
  z.object({
    type: z.literal("manual"),
    supplierId: id,
    packs: pos,
    reason: id,
  }),
  z.object({ type: z.literal("cancel"), orderId: id, reason: id }),
  z.object({
    type: z.literal("review"),
    decisionId: id,
    revision: n,
    supplierId: id,
    quoteHash: id,
    action: z.enum(["approve", "reject", "clarify", "hold", "submit", "wait"]),
    reason: z.string(),
  }),
  z.object({ type: z.literal("branch"), sequence: pos }),
]);
export type Action = z.infer<typeof Action>;
export const Command = z.object({
  commandId: id,
  expectedVersion: n,
  action: Action,
});
export type Command = z.infer<typeof Command>;
export const Result = z.object({ ok: z.boolean(), message: id, version: n });
export type Result = z.infer<typeof Result>;
export interface SimulationPort {
  getSnapshot(): SimulationSnapshot;
  subscribe(listener: () => void): () => void;
  command(input: Command): Promise<Result>;
  compareFutures(
    decisionId: string,
    targetOverride?: number,
  ): Promise<ForecastBranch[]>;
  replay(sequence: number): Promise<SimulationSnapshot>;
  reset(preset: Preset, seed?: number, guided?: boolean): Promise<void>;
}
export const seed = z
  .object({
    schemaVersion: z.literal(1),
    seed: n,
    target: pos,
    start: n,
    budget: n,
    timeZone: id,
    days: pos,
    shiftStart: id,
    slotMinutes: pos,
    slotsPerShift: pos,
    policy: Policy,
    bom: z.array(BOMLine),
    suppliers: z.array(Supplier),
    presets: z.record(Preset, z.partialRecord(Material, n.nullable())),
    paintImport: z.object({ rawValue: n, rawUnit: id, previousUnit: id }),
    gasketOrder: PurchaseOrder.pick({
      supplierId: true,
      packs: true,
      orderedAt: true,
      eta: true,
      source: true,
    }),
    steelShock: pos,
    floodLeadMinutes: pos,
  })
  .parse(data);
export const golden = expected;
export const bom = Object.fromEntries(seed.bom.map((b) => [b.id, b])) as Record<
  Material,
  BOMLine
>;
export const dayEnd = (day: number) =>
  (day - 1) * 1440 + seed.slotMinutes * seed.slotsPerShift;
export const slots = Array.from(
  { length: seed.days * seed.slotsPerShift },
  (_, i) =>
    Math.floor(i / seed.slotsPerShift) * 1440 +
    (1 + (i % seed.slotsPerShift)) * seed.slotMinutes,
);
export const money = (paise: number) =>
  "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
export function quantity(material: Material, value: number | null) {
  if (value === null) return "Verify unit";
  const unit = bom[material].unit;
  return unit === "pc"
    ? value.toLocaleString("en-IN") + " pc"
    : (value / 1000).toLocaleString("en-IN", { maximumFractionDigits: 3 }) +
        (unit === "mm" ? " m" : " L");
}
export function time(minute: number) {
  const offset = minute + 480;
  const clock = ((offset % 1440) + 1440) % 1440;
  return (
    "Day " +
    (Math.floor(offset / 1440) + 1) +
    " · " +
    String(Math.floor(clock / 60)).padStart(2, "0") +
    ":" +
    String(clock % 60).padStart(2, "0")
  );
}
export const completed = (s: SimulationSnapshot) => s.production.assembled;
export const shipped = (s: SimulationSnapshot) => s.production.shipped;
export const waiting = (s: SimulationSnapshot) => completed(s) - shipped(s);
export const overdue = (s: SimulationSnapshot) =>
  s.clock.minute >= dayEnd(seed.days)
    ? Math.max(0, s.run.target - shipped(s))
    : 0;
export const committed = (s: SimulationSnapshot) => s.spent;
export const onHand = (s: SimulationSnapshot, m: Material) =>
  s.inventory[m].onHand;
export function stock(s: SimulationSnapshot, m: Material) {
  const line = bom[m],
    lot = s.inventory[m];
  const count = Math.max(
    0,
    s.run.target - (m === "film" ? shipped(s) : completed(s)),
  );
  const required = count * line.perPump;
  const available =
    lot.onHand === null ? null : Math.max(0, lot.onHand - lot.reserved);
  const inbound = s.orders
    .filter(
      (o) =>
        o.material === m &&
        o.status !== "cancelled" &&
        o.status !== "received" &&
        o.received < o.quantity,
    )
    .sort((a, b) => a.eta - b.eta);
  const daily = line.perPump * seed.slotsPerShift;
  if (available === null)
    return {
      available,
      required,
      inbound,
      daily,
      coverage: null,
      projected: null,
      neededBy: null,
      shortage: null,
      gap: null,
    };
  let projected = available,
    neededBy: number | null = null,
    gap = 0;
  let index = 0;
  for (const minute of slots
    .filter((t) => t > s.clock.minute)
    .slice(0, count)) {
    while (index < inbound.length && inbound[index].eta <= minute) {
      const po = inbound[index++];
      projected += po.quantity - po.received;
    }
    projected -= line.perPump;
    if (projected < 0) {
      neededBy ??= minute;
      gap = Math.max(gap, -projected);
    }
  }
  const secured = inbound.reduce(
    (a, o) => a + o.quantity - o.received,
    available,
  );
  return {
    available,
    required,
    inbound,
    daily,
    coverage: available / daily,
    projected: secured - required,
    neededBy,
    shortage: Math.max(0, required - secured),
    gap,
  };
}
