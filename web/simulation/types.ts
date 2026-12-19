import type {
  Action,
  Decision,
  Material,
  Preset,
  Result,
  ScenarioEvent,
  SimulationSnapshot,
} from "../../contracts";

export const MANAGED_MATERIALS = [
  "bearing",
  "steel",
  "film",
  "gasket",
  "paint",
] as const satisfies readonly Material[];

export type ManagedMaterial = (typeof MANAGED_MATERIALS)[number];

export interface ShiftSummary {
  runId: string;
  preset: Preset;
  minute: number;
  target: number;
  assembled: number;
  shipped: number;
  wip: number;
  overdueUnits: number;
  lateUnits: number;
  dailyShipped: number[];
  spent: number;
  availableBudget: number;
  avoided: number;
  idleSlots: number;
  packingMisses: number;
  approvalCount: number;
  overrides: number;
  openOrders: number;
  completedOrders: number;
}

export interface CommandRecord {
  commandId: string;
  action: Action;
  result: Result;
  sequence: number;
  simMinute: number;
}

export interface JournalEntry {
  runId: string;
  sequence: number;
  simMinute: number;
  event: ScenarioEvent;
  snapshot: SimulationSnapshot;
}

export interface StoredRunState {
  runId: string;
  activeSnapshot: SimulationSnapshot;
  commands: CommandRecord[];
  updatedAt: number;
}

export interface DecisionEvaluation {
  decision: Decision;
  signature: string;
  uncertainEvidence: boolean;
  preferredRisePct: number;
  winnerReview: boolean;
  avoidedOrderValue: number;
}
