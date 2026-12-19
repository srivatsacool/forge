import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";
import type { Material } from "../../contracts";

export type CameraTarget =
  | "factory-overview"
  | "packaging"
  | "assembly"
  | "loading-dock"
  | "warehouse"
  | "component"
  | "supply-map"
  | "route";

export type EntityKind =
  | "material"
  | "station"
  | "supplier"
  | "route"
  | "order"
  | "decision";

export type DrawerId =
  | "none"
  | "scenarios"
  | "inject"
  | "supplier"
  | "approvals"
  | "audit"
  | "policy"
  | "settings"
  | "summary"
  | "ask-forge";

export type InjectKind =
  | "demand"
  | "weather"
  | "quote"
  | "supplier"
  | "delay"
  | "receipt"
  | "stock"
  | "evidence"
  | "manual"
  | "agent";

const TUTORIAL_STORAGE_KEY = "forge-tutorial-dismissed-v1";
const MISSION_STORAGE_KEY = "forge-mission-seen-v1";
const AI_ENGINE_STORAGE_KEY = "forge-ai-engine-mode-v1";
const GEMINI_KEY_SESSION_KEY = "forge-gemini-api-key-v1";

export type AiEngineMode = "deterministic" | "gemini";

function readFlag(key: string): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    if (typeof localStorage !== "undefined") {
      if (value) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors in restricted environments
  }
}

function readAiEngineMode(): AiEngineMode {
  try {
    return typeof localStorage !== "undefined" &&
      localStorage.getItem(AI_ENGINE_STORAGE_KEY) === "deterministic"
      ? "deterministic"
      : "gemini";
  } catch {
    return "gemini";
  }
}

function writeAiEngineMode(mode: AiEngineMode) {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(AI_ENGINE_STORAGE_KEY, mode);
    }
  } catch {
    // ignore
  }
}

function readGeminiKey(): string {
  try {
    return typeof sessionStorage !== "undefined"
      ? sessionStorage.getItem(GEMINI_KEY_SESSION_KEY) ?? ""
      : "";
  } catch {
    return "";
  }
}

function writeGeminiKey(key: string) {
  try {
    if (typeof sessionStorage !== "undefined") {
      if (key.trim()) sessionStorage.setItem(GEMINI_KEY_SESSION_KEY, key.trim());
      else sessionStorage.removeItem(GEMINI_KEY_SESSION_KEY);
    }
  } catch {
    // ignore
  }
}

export type ModelRoutingMode = "mock" | "scripted" | "live";

export interface EntityRef {
  kind: EntityKind | null;
  id: string | null;
}

export interface CameraFocusState {
  target: CameraTarget;
  focusId: string | null;
  nonce: number;
  zoomLevel: number;
}

export interface LayerVisibility {
  routes: boolean;
  labels: boolean;
  riskOverlays: boolean;
  workers: boolean;
}

export interface FuturesScrubberState {
  minute: number;
  playing: boolean;
  syncedCameras: boolean;
  selectedBranch: "A" | "B" | "C" | null;
}

export interface ModelRoutingState {
  mode: ModelRoutingMode;
  selectedModel: string;
  simulateLlmLoss: boolean;
  simulateOfflineFeeds: boolean;
  simulateEmptyState: boolean;
  simulateImportError: boolean;
  simulateReconnectFailure: boolean;
}

export interface InteractionState {
  cameraFocus: CameraFocusState;
  hoveredEntity: EntityRef;
  selectedEntity: EntityRef;
  explodeAmount: number;
  activeDrawer: DrawerId;
  showAllDepots: boolean;
  layers: LayerVisibility;
  futuresScrubber: FuturesScrubberState;
  modelRouting: ModelRoutingState;
  selectedQuoteByDecision: Partial<Record<Material, string>>;
  replaySequence: number | null;
  reducedMotion: boolean;
  lowQuality: boolean;
  injectPresetKind: InjectKind | null;
  supplierFilterMaterial: Material | "all";
  tutorialOpen: boolean;
  tutorialStep: number;
  tutorialDismissed: boolean;
  missionModalOpen: boolean;
  scorecardOpen: boolean;
  situationCollapsed: boolean;
  aiEngineMode: AiEngineMode;
  geminiApiKey: string;

  focusCamera: (target: CameraTarget, focusId?: string | null) => void;
  resetCamera: () => void;
  adjustZoom: (delta: number) => void;
  setHoveredEntity: (kind: EntityKind | null, id: string | null) => void;
  clearHoveredEntity: () => void;
  setSelectedEntity: (kind: EntityKind | null, id: string | null) => void;
  setExplodeAmount: (amount: number) => void;
  openDrawer: (drawer: DrawerId) => void;
  openInjectWithKind: (kind: InjectKind) => void;
  clearInjectPresetKind: () => void;
  setSupplierFilterMaterial: (mat: Material | "all") => void;
  openSuppliersForMaterial: (mat: Material) => void;
  closeDrawer: () => void;
  toggleDrawer: (drawer: Exclude<DrawerId, "none">) => void;
  setShowAllDepots: (showAll: boolean) => void;
  toggleLayer: (layer: keyof LayerVisibility) => void;
  setFuturesMinute: (minute: number) => void;
  setFuturesPlaying: (playing: boolean) => void;
  setFuturesSynced: (synced: boolean) => void;
  setSelectedBranch: (branch: "A" | "B" | "C" | null) => void;
  setSelectedQuote: (material: Material, supplierId: string) => void;
  setReplaySequence: (sequence: number | null) => void;
  setModelRouting: (patch: Partial<ModelRoutingState>) => void;
  setReducedMotion: (reduced: boolean) => void;
  setLowQuality: (lowQuality: boolean) => void;
  startTutorial: (step?: number) => void;
  setTutorialStep: (step: number) => void;
  closeTutorial: (persistDismiss?: boolean) => void;
  openMissionModal: () => void;
  closeMissionModal: (persistSeen?: boolean) => void;
  openScorecard: () => void;
  closeScorecard: () => void;
  toggleSituationCollapsed: () => void;
  setAiEngineMode: (mode: AiEngineMode) => void;
  setGeminiApiKey: (key: string) => void;
  resetInteraction: () => void;
}

const DEFAULT_CAMERA: CameraFocusState = {
  target: "factory-overview",
  focusId: null,
  nonce: 0,
  zoomLevel: 1,
};

const DEFAULT_LAYERS: LayerVisibility = {
  routes: true,
  labels: true,
  riskOverlays: true,
  workers: true,
};

const DEFAULT_FUTURES: FuturesScrubberState = {
  minute: 6240,
  playing: false,
  syncedCameras: true,
  selectedBranch: "B",
};

const DEFAULT_MODEL_ROUTING: ModelRoutingState = {
  mode: "mock",
  selectedModel: "deterministic-fallback",
  simulateLlmLoss: false,
  simulateOfflineFeeds: false,
  simulateEmptyState: false,
  simulateImportError: false,
  simulateReconnectFailure: false,
};

export const useInteractionStore = create<InteractionState>()((set) => ({
  cameraFocus: { ...DEFAULT_CAMERA },
  hoveredEntity: { kind: null, id: null },
  selectedEntity: { kind: null, id: null },
  explodeAmount: 0.85,
  activeDrawer: "none",
  showAllDepots: false,
  layers: { ...DEFAULT_LAYERS },
  futuresScrubber: { ...DEFAULT_FUTURES },
  modelRouting: { ...DEFAULT_MODEL_ROUTING },
  selectedQuoteByDecision: {},
  replaySequence: null,
  reducedMotion: false,
  lowQuality: false,
  injectPresetKind: null,
  supplierFilterMaterial: "all",
  tutorialOpen: true,
  tutorialStep: 0,
  tutorialDismissed: readFlag(TUTORIAL_STORAGE_KEY),
  missionModalOpen: false,
  scorecardOpen: false,
  situationCollapsed: false,
  aiEngineMode: readAiEngineMode(),
  geminiApiKey: readGeminiKey(),

  focusCamera: (target, focusId = null) =>
    set((state) => ({
      cameraFocus: {
        ...state.cameraFocus,
        target,
        focusId,
        nonce: state.cameraFocus.nonce + 1,
      },
    })),

  resetCamera: () =>
    set((state) => ({
      cameraFocus: {
        ...DEFAULT_CAMERA,
        nonce: state.cameraFocus.nonce + 1,
      },
    })),

  adjustZoom: (delta) =>
    set((state) => ({
      cameraFocus: {
        ...state.cameraFocus,
        zoomLevel: Math.max(
          0.5,
          Math.min(2.5, Math.round((state.cameraFocus.zoomLevel + delta) * 100) / 100),
        ),
      },
    })),

  setHoveredEntity: (kind, id) =>
    set((state) =>
      state.hoveredEntity.kind === kind && state.hoveredEntity.id === id
        ? state
        : { hoveredEntity: { kind, id } },
    ),

  clearHoveredEntity: () =>
    set((state) =>
      state.hoveredEntity.kind === null && state.hoveredEntity.id === null
        ? state
        : { hoveredEntity: { kind: null, id: null } },
    ),

  setSelectedEntity: (kind, id) =>
    set({ selectedEntity: { kind, id } }),

  setExplodeAmount: (amount) =>
    set({ explodeAmount: Math.max(0, Math.min(1, amount)) }),

  openDrawer: (drawer) => set({ activeDrawer: drawer }),

  openInjectWithKind: (injectPresetKind) =>
    set({ activeDrawer: "inject", injectPresetKind }),

  clearInjectPresetKind: () => set({ injectPresetKind: null }),

  setSupplierFilterMaterial: (supplierFilterMaterial) =>
    set({ supplierFilterMaterial }),

  openSuppliersForMaterial: (mat) =>
    set({ activeDrawer: "supplier", supplierFilterMaterial: mat }),

  closeDrawer: () =>
    set((state) =>
      state.activeDrawer === "none" && state.injectPresetKind === null
        ? state
        : { activeDrawer: "none", injectPresetKind: null },
    ),

  toggleDrawer: (drawer) =>
    set((state) => ({
      activeDrawer: state.activeDrawer === drawer ? "none" : drawer,
    })),

  setShowAllDepots: (showAll) => set({ showAllDepots: showAll }),

  toggleLayer: (layer) =>
    set((state) => ({
      layers: {
        ...state.layers,
        [layer]: !state.layers[layer],
      },
    })),

  setFuturesMinute: (minute) =>
    set((state) => ({
      futuresScrubber: {
        ...state.futuresScrubber,
        minute: Math.max(0, Math.min(6240, Math.round(minute))),
      },
    })),

  setFuturesPlaying: (playing) =>
    set((state) => ({
      futuresScrubber: { ...state.futuresScrubber, playing },
    })),

  setFuturesSynced: (syncedCameras) =>
    set((state) => ({
      futuresScrubber: { ...state.futuresScrubber, syncedCameras },
    })),

  setSelectedBranch: (selectedBranch) =>
    set((state) => ({
      futuresScrubber: { ...state.futuresScrubber, selectedBranch },
    })),

  setSelectedQuote: (material, supplierId) =>
    set((state) => ({
      selectedQuoteByDecision: {
        ...state.selectedQuoteByDecision,
        [material]: supplierId,
      },
    })),

  setReplaySequence: (replaySequence) => set({ replaySequence }),

  setModelRouting: (patch) =>
    set((state) => ({
      modelRouting: { ...state.modelRouting, ...patch },
    })),

  setReducedMotion: (reducedMotion) => set({ reducedMotion }),

  setLowQuality: (lowQuality) => set({ lowQuality }),

  startTutorial: (step = 0) =>
    set({ tutorialOpen: true, tutorialStep: step, missionModalOpen: false }),

  setTutorialStep: (tutorialStep) => set({ tutorialStep }),

  closeTutorial: (persistDismiss = true) => {
    if (persistDismiss) writeFlag(TUTORIAL_STORAGE_KEY, true);
    set((state) => ({
      tutorialOpen: false,
      tutorialDismissed: persistDismiss ? true : state.tutorialDismissed,
    }));
  },

  openMissionModal: () => set({ missionModalOpen: true, scorecardOpen: false }),

  closeMissionModal: (persistSeen = true) => {
    if (persistSeen) writeFlag(MISSION_STORAGE_KEY, true);
    set({ missionModalOpen: false });
  },

  openScorecard: () => set({ scorecardOpen: true }),

  closeScorecard: () => set({ scorecardOpen: false }),

  toggleSituationCollapsed: () =>
    set((state) => ({ situationCollapsed: !state.situationCollapsed })),

  setAiEngineMode: (aiEngineMode) => {
    writeAiEngineMode(aiEngineMode);
    set({ aiEngineMode });
  },

  setGeminiApiKey: (key) => {
    const trimmed = key.trim();
    writeGeminiKey(trimmed);
    set({ geminiApiKey: trimmed });
  },

  resetInteraction: () =>
    set({
      cameraFocus: { ...DEFAULT_CAMERA },
      hoveredEntity: { kind: null, id: null },
      selectedEntity: { kind: null, id: null },
      explodeAmount: 0.85,
      activeDrawer: "none",
      showAllDepots: false,
      layers: { ...DEFAULT_LAYERS },
      futuresScrubber: { ...DEFAULT_FUTURES },
      modelRouting: { ...DEFAULT_MODEL_ROUTING },
      selectedQuoteByDecision: {},
      replaySequence: null,
      injectPresetKind: null,
      supplierFilterMaterial: "all",
      scorecardOpen: false,
    }),
}));

export const useCameraFocus = () =>
  useInteractionStore((s) => s.cameraFocus);

export const useHoveredEntity = () =>
  useInteractionStore((s) => s.hoveredEntity);

export const useSelectedEntity = () =>
  useInteractionStore((s) => s.selectedEntity);

export const useExplodeAmount = () =>
  useInteractionStore((s) => s.explodeAmount);

export const useActiveDrawer = () =>
  useInteractionStore((s) => s.activeDrawer);

export const useShowAllDepots = () =>
  useInteractionStore((s) => s.showAllDepots);

export const useLayerVisibility = () =>
  useInteractionStore((s) => s.layers);

export const useFuturesScrubber = () =>
  useInteractionStore((s) => s.futuresScrubber);

export const useModelRouting = () =>
  useInteractionStore((s) => s.modelRouting);

export const useReplaySequence = () =>
  useInteractionStore((s) => s.replaySequence);

export const useInteractionActions = () =>
  useInteractionStore(
    useShallow((s) => ({
      focusCamera: s.focusCamera,
      resetCamera: s.resetCamera,
      adjustZoom: s.adjustZoom,
      setHoveredEntity: s.setHoveredEntity,
      clearHoveredEntity: s.clearHoveredEntity,
      setSelectedEntity: s.setSelectedEntity,
      setExplodeAmount: s.setExplodeAmount,
      openDrawer: s.openDrawer,
      closeDrawer: s.closeDrawer,
      toggleDrawer: s.toggleDrawer,
      setShowAllDepots: s.setShowAllDepots,
      toggleLayer: s.toggleLayer,
      setFuturesMinute: s.setFuturesMinute,
      setFuturesPlaying: s.setFuturesPlaying,
      setFuturesSynced: s.setFuturesSynced,
      setSelectedBranch: s.setSelectedBranch,
      setSelectedQuote: s.setSelectedQuote,
      setReplaySequence: s.setReplaySequence,
      setModelRouting: s.setModelRouting,
      setReducedMotion: s.setReducedMotion,
      setLowQuality: s.setLowQuality,
      resetInteraction: s.resetInteraction,
    })),
  );
