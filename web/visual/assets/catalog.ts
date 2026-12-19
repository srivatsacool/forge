export interface AssetManifestEntry {
  assetId: string;
  name: string;
  purpose: string;
  designInstruction?: string;
  status: string;
  sourceUrl: string;
  author?: string;
  provider?: string;
  retrievalDate?: string;
  license?: string;
  licenseShort?: string;
  licenseUrl?: string;
  credit?: string;
  attribution?: string;
  localPath?: string;
  sha256?: string;
  bytes?: number;
  triangleCount?: number;
  meshCount?: number;
  materials?: string[];
  animationClips?: string[];
  bboxSizeMetres?: [number, number, number];
  fallback?: string;
}

export interface ProceduralAssetEntry {
  assetId: string;
  name: string;
  purpose: string;
  author: string;
  license: string;
  notes: string;
}

export interface AssetManifest {
  schemaVersion: number;
  generatedAt: string;
  paidGenerationSpendUsd: number;
  licenseNote: string;
  assets: AssetManifestEntry[];
  proceduralAssets?: ProceduralAssetEntry[];
}

export const MODEL_PATHS = {
  conveyor: "/models/roller-conveyor-run-738ae2.glb",
  filmRollHand: "/models/hand-stretch-film-roll-0e602d.glb",
  stretchWrapper: "/models/pallet-stretch-wrapper-8723a6.glb",
  packingBench: "/models/packing-bench-302f02.glb",
  rackingBay: "/models/pallet-racking-bay-bf8fc7.glb",
  eurPallet: "/models/timber-eur-pallet-a1f655.glb",
  reachTruck: "/models/reach-truck-40830f.glb",
  operator: "/models/forklift-operator-746575.glb",
  amr: "/models/autonomous-mobile-robot-0d4a64.glb",
  dockFace: "/models/loading-dock-face-run-dd81d7.glb",
  dockLight: "/models/dock-traffic-light-7ccd77.glb",
  roofBay: "/models/warehouse-roof-bay-c8aa9a.glb",
  yardTractor: "/models/yard-terminal-tractor-4dd4b7.glb",
} as const;

export type ModelKey = keyof typeof MODEL_PATHS;

let cachedManifest: AssetManifest | null = null;

export async function loadAssetManifest(): Promise<AssetManifest> {
  if (cachedManifest) return cachedManifest;
  const res = await fetch("/credits/manifest.json");
  if (!res.ok) throw new Error(`Manifest HTTP ${res.status}`);
  cachedManifest = (await res.json()) as AssetManifest;
  return cachedManifest;
}
