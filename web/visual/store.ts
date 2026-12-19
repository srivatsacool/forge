import { create } from "zustand";
import type { Material } from "../../contracts";

export type StationId =
  | "packaging"
  | "assembly"
  | "conveyor"
  | "film-storage"
  | "racking"
  | "dock"
  | "forklift"
  | "workbench";

export type DrawerKind =
  | null
  | "layers"
  | "credits"
  | "scenario"
  | "inspector"
  | "inventory";

export interface StationMeta {
  id: StationId;
  label: string;
  material: Material;
  worldPos: [number, number, number];
  cameraOffset: [number, number, number];
  cameraZoom: number;
  summary: string;
}

export const STATIONS: Record<StationId, StationMeta> = {
  packaging: {
    id: "packaging",
    label: "Packaging station",
    material: "film",
    worldPos: [10.4, 1.4, -0.6],
    cameraOffset: [-14, 15, 19],
    cameraZoom: 62,
    summary:
      "Automated stretch-film wrapping cell at the east end of the TORRENT P100 line. Consumes 4 m film per pump.",
  },
  "film-storage": {
    id: "film-storage",
    label: "Film roll staging",
    material: "film",
    worldPos: [14.6, 1.1, -2.5],
    cameraOffset: [-14, 15, 20],
    cameraZoom: 58,
    summary:
      "Industrial 100 m stretch-film rolls on timber EUR pallets feeding the packaging spindle.",
  },
  assembly: {
    id: "assembly",
    label: "Robotic assembly cell",
    material: "bearing",
    worldPos: [-2.8, 1.5, -0.6],
    cameraOffset: [-16, 16, 22],
    cameraZoom: 54,
    summary:
      "Dual 6-axis assembly arms fitting impellers, bearings, gaskets, and ribbed motors onto cast orange volutes.",
  },
  conveyor: {
    id: "conveyor",
    label: "Main roller conveyor",
    material: "steel",
    worldPos: [2.2, 1.0, -0.6],
    cameraOffset: [-16, 16, 22],
    cameraZoom: 50,
    summary:
      "24-minute slot production line moving assembled TORRENT P100 pumps toward packaging and dispatch.",
  },
  racking: {
    id: "racking",
    label: "Component racking",
    material: "gasket",
    worldPos: [-0.5, 2.2, -9.2],
    cameraOffset: [-16, 18, 24],
    cameraZoom: 48,
    summary:
      "High-bay navy-and-orange pallet racking holding bearings, gaskets, steel bases, and paint drums.",
  },
  dock: {
    id: "dock",
    label: "Loading dock",
    material: "paint",
    worldPos: [-17.5, 1.8, 3.2],
    cameraOffset: [-20, 18, 22],
    cameraZoom: 48,
    summary:
      "West freight bays handling inbound raw materials and outbound crated TORRENT P100 pump shipments.",
  },
  forklift: {
    id: "forklift",
    label: "Dispatch forklift",
    material: "housing",
    worldPos: [2.8, 1.2, 5.4],
    cameraOffset: [-16, 16, 22],
    cameraZoom: 56,
    summary:
      "Counterbalance forklift transferring wrapped pump cartons between packaging and outbound dock staging.",
  },
  workbench: {
    id: "workbench",
    label: "Quality bench",
    material: "fasteners",
    worldPos: [-12.2, 1.2, -5.8],
    cameraOffset: [-14, 15, 20],
    cameraZoom: 58,
    summary:
      "Operator inspection desk for torque checks, barcode scanning, and shift inventory verification.",
  },
};

export interface PerfMetrics {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
}

export interface CameraRequest {
  id: number;
  kind: "home" | "zoom-in" | "zoom-out" | "focus" | "fly-and-navigate";
  station?: StationId;
  onArrive?: () => void;
}

interface VisualState {
  selectedStation: StationId | null;
  hoveredStation: StationId | null;
  activeDrawer: DrawerKind;
  showRoof: boolean;
  showLabels: boolean;
  showAisles: boolean;
  lowQuality: boolean;
  reducedMotion: boolean;
  previewNotice: string | null;
  previewPaused: boolean;
  previewSpeed: 1 | 5 | 20;
  modelRetryVersion: number;
  cameraRequest: CameraRequest | null;
  pendingConfirmMaterial: Material | null;
  perf: PerfMetrics;

  selectStation: (station: StationId | null, openInspector?: boolean) => void;
  hoverStation: (station: StationId | null) => void;
  setDrawer: (drawer: DrawerKind) => void;
  toggleDrawer: (drawer: Exclude<DrawerKind, null>) => void;
  toggleLayer: (
    key: "showRoof" | "showLabels" | "showAisles" | "lowQuality",
  ) => void;
  setReducedMotion: (value: boolean) => void;
  setPreviewNotice: (msg: string | null) => void;
  setPreviewPaused: (paused: boolean) => void;
  setPreviewSpeed: (speed: 1 | 5 | 20) => void;
  retryModels: () => void;
  requestCamera: (req: Omit<CameraRequest, "id">) => void;
  clearCameraRequest: () => void;
  setPendingConfirmMaterial: (material: Material | null) => void;
  updatePerf: (perf: PerfMetrics) => void;
}

let reqSeq = 1;

export const useVisualStore = create<VisualState>((set) => ({
  selectedStation: null,
  hoveredStation: null,
  activeDrawer: null,
  showRoof: true,
  showLabels: true,
  showAisles: true,
  lowQuality: false,
  reducedMotion:
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  previewNotice: null,
  previewPaused: false,
  previewSpeed: 1,
  modelRetryVersion: 0,
  cameraRequest: null,
  pendingConfirmMaterial: null,
  perf: { fps: 60, drawCalls: 0, triangles: 0, geometries: 0, textures: 0 },

  selectStation: (station, openInspector = true) =>
    set((s) => ({
      selectedStation: station,
      activeDrawer:
        station && openInspector
          ? "inspector"
          : station === null && s.activeDrawer === "inspector"
            ? null
            : s.activeDrawer,
    })),
  hoverStation: (station) => set({ hoveredStation: station }),
  setDrawer: (drawer) => set({ activeDrawer: drawer }),
  toggleDrawer: (drawer) =>
    set((s) => ({ activeDrawer: s.activeDrawer === drawer ? null : drawer })),
  toggleLayer: (key) => set((s) => ({ [key]: !s[key] })),
  setReducedMotion: (value) => set({ reducedMotion: value }),
  setPreviewNotice: (msg) => set({ previewNotice: msg }),
  setPreviewPaused: (paused) => set({ previewPaused: paused }),
  setPreviewSpeed: (speed) => set({ previewSpeed: speed }),
  retryModels: () => set((s) => ({ modelRetryVersion: s.modelRetryVersion + 1 })),
  requestCamera: (req) => set({ cameraRequest: { ...req, id: reqSeq++ } }),
  clearCameraRequest: () => set({ cameraRequest: null }),
  setPendingConfirmMaterial: (pendingConfirmMaterial) =>
    set({ pendingConfirmMaterial }),
  updatePerf: (perf) => set({ perf }),
}));
