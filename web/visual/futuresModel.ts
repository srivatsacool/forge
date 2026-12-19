import {
  bom,
  dayEnd,
  seed,
  type ForecastBranch,
  type ForecastFrame,
  type Material,
  type SimulationSnapshot,
} from "../../contracts";

export type BranchId = "A" | "B" | "C";
export type BeaconStatus = "green" | "amber" | "red";

export const BRANCH_IDS: BranchId[] = ["A", "B", "C"];
export const BRANCH_TITLE: Record<BranchId, string> = {
  A: "Cheapest supplier",
  B: "Recommended",
  C: "Wait 24 hours",
};

/** Scrubber node minutes: Day 1..Day 5 end-of-shift checkpoints. */
export const DAY_NODES = Array.from({ length: seed.days }, (_, i) => ({
  day: i + 1,
  minute: dayEnd(i + 1),
}));
export const FORECAST_END = dayEnd(seed.days);

export interface BranchView {
  frame: ForecastFrame;
  prev: ForecastFrame | null;
  wip: number;
  shipped: number;
  target: number;
  flowing: boolean;
  blockedNow: boolean;
  delayDays: number;
  status: BeaconStatus;
  statusLabel: string;
  ordered: boolean;
  orderCost: number;
  filmCoverDays: number | null;
}

/** Last simulated frame at or before the scrubbed minute. */
export function frameIndexAt(branch: ForecastBranch, minute: number): number {
  let idx = 0;
  for (let i = 0; i < branch.frames.length; i += 1) {
    if (branch.frames[i].minute <= minute) idx = i;
    else break;
  }
  return idx;
}

export function dayOfMinute(minute: number): number {
  for (let d = 1; d <= seed.days; d += 1) {
    if (minute <= dayEnd(d)) return d;
  }
  return seed.days;
}

/**
 * Derive everything a pane and its card show from the branch's simulated frames
 * at the scrubbed minute. Cumulative delay counts shifts that fell short of the
 * 20-pump shift capacity, so it stays visible at Day 5 even after a late truck.
 */
export function branchViewAt(
  branch: ForecastBranch,
  minute: number,
  target: number,
  material: Material,
): BranchView {
  const idx = frameIndexAt(branch, minute);
  const frame = branch.frames[idx];
  const prev = idx > 0 ? branch.frames[idx - 1] : null;
  const wip = Math.max(0, frame.assembled - frame.shipped);
  const flowing = prev !== null && frame.shipped > prev.shipped;
  const blockedNow = prev !== null && frame.packingMisses > prev.packingMisses;

  const perShift = seed.slotsPerShift;
  let delayDays = 0;
  for (let d = 1; d <= seed.days; d += 1) {
    if (frame.minute < dayEnd(d)) break;
    if ((frame.dailyShipped[d - 1] ?? 0) < perShift) delayDays += 1;
  }
  if (delayDays === 0 && frame.packingMisses >= perShift) {
    delayDays = Math.floor(frame.packingMisses / perShift);
  }

  let status: BeaconStatus = "green";
  if (delayDays >= 2 || (blockedNow && wip >= perShift)) status = "red";
  else if (delayDays === 1 || blockedNow || wip >= perShift / 2) status = "amber";

  const dailyFilm = bom.film.perPump * perShift;
  const filmCoverDays =
    material === "film" && frame.stock !== null && dailyFilm > 0
      ? frame.stock / dailyFilm
      : null;

  return {
    frame,
    prev,
    wip,
    shipped: frame.shipped,
    target,
    flowing,
    blockedNow,
    delayDays,
    status,
    statusLabel:
      status === "red"
        ? "Packing blocked"
        : status === "amber"
          ? "Partial delay"
          : "Flowing",
    ordered:
      branch.delayMinutes === 0 || frame.spent > branch.frames[0].spent,
    orderCost: branch.cost,
    filmCoverDays,
  };
}

export function delayLabel(days: number): string {
  if (days <= 0) return "None";
  return days === 1 ? "1 day" : `${days} days`;
}

export function supplierName(snapshot: SimulationSnapshot, id: string): string {
  return snapshot.suppliers.find((s) => s.id === id)?.name ?? id;
}

export interface BlockedExplanation {
  title: string;
  body: string;
  linkLabel: string;
  linkScreen: "decisions" | "component";
}

/** Map a compareFutures failure to an actionable, accessible explanation. */
export function explainBlocked(
  material: Material,
  message: string,
): BlockedExplanation {
  const name = bom[material].name;
  if (material === "paint" || /unverified|unit/i.test(message)) {
    return {
      title: `${name} units are unresolved`,
      body: "The raw inventory value is ambiguous (litres vs drums), so a forecast would invent a quantity. Verify the physical container unit first; futures unlock as soon as it is resolved.",
      linkLabel: "Resolve units in Decisions",
      linkScreen: "decisions",
    };
  }
  if (/already covered|covered/i.test(message)) {
    return {
      title: `${name} demand is already covered`,
      body: "Stock plus inbound orders already satisfy the Day 5 target, so there is nothing to compare. Monitor the existing order instead of buying again.",
      linkLabel: "Review the covering order",
      linkScreen: "decisions",
    };
  }
  if (/unknown decision|unmanaged|kit/i.test(message)) {
    return {
      title: `${name} is an internal kit, not a purchasable decision`,
      body: "No supplier quotes exist for this component, so FORGE will not invent vendors. Inspect how it is assembled instead.",
      linkLabel: "Inspect component",
      linkScreen: "component",
    };
  }
  return {
    title: `No comparable futures for ${name}`,
    body:
      message ||
      "No compatible supplier offers are available within budget and capacity.",
    linkLabel: "Open decision review",
    linkScreen: "decisions",
  };
}
