export { BrowserSimulationPort, createBrowserPort } from "./port";
export type { BrowserPortOptions } from "./port";
export {
  IndexedDBSimulationStorage,
  MemorySimulationStorage,
} from "./storage";
export type { CommitStateParams, SimulationStorage } from "./storage";
export {
  advanceClock,
  applyAction,
  cloneSnapshot,
  evaluateAllDecisions,
  freezeSnapshot,
  getCoverageMetrics,
  getShiftSummary,
  initializeRun,
} from "./engine";
export {
  buildQuoteHash,
  evaluateMaterialDecision,
  resolveSupplierRouteState,
} from "./scoring";
export { computeFutures } from "./futures";
export { compareHumanVsAutonomous } from "./comparison";
export type {
  ComparisonDelta,
  HumanVsAutonomousComparison,
  UnmatchedComparisonInput,
} from "./comparison";
export {
  answerAskForge,
  exportAuditCsv,
  exportAuditJson,
} from "./askForge";
export type { AskForgeAnswer } from "./askForge";
export {
  explainMaterialDecision,
  summarizeShiftAiImpact,
} from "./explain";
export type {
  AiValueImpact,
  CandidateExplanation,
  DecisionExplanation,
  DemandMathBreakdown,
  EligibilityGateResult,
  PolicyGateCheck,
  ScoreFactorBreakdown,
  ShiftAiImpactSummary,
} from "./explain";
export { MANAGED_MATERIALS } from "./types";
export type {
  CommandRecord,
  DecisionEvaluation,
  JournalEntry,
  ManagedMaterial,
  ShiftSummary,
  StoredRunState,
} from "./types";
