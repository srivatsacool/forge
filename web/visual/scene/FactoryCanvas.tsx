import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
import { Canvas } from "@react-three/fiber";
import { useProgress } from "@react-three/drei";
import * as THREE from "three";
import type { Material, SimulationSnapshot } from "../../../contracts";
import { useVisualStore, type StationId } from "../store";
import { FactoryArchitecture } from "./FactoryArchitecture";
import { FactoryMechanics } from "./FactoryMechanics";
import {
  FactoryCameraRig,
  HOME_CAMERA_POS,
  type CanvasSceneMode,
} from "./FactoryCameraRig";
import {
  HeroComponentStage,
  type ComponentAnchorMap,
} from "./HeroComponentStage";
import {
  SupplyMapScene,
  type MapAnchorPoint,
} from "./SupplyMapScene";
import { FuturesTriptychScene } from "./FuturesTriptychScene";
import {
  preloadFactoryModels,
  retryFailedFactoryModels,
} from "./PolyforkModel";

interface FactoryCanvasProps {
  mode: CanvasSceneMode;
  selectedMaterial: Material;
  selectedSupplierId: string | null;
  showAllDepots: boolean;
  showRoutes: boolean;
  showRiskOverlays: boolean;
  explodeAmount: number;
  snapshot: SimulationSnapshot;
  isAnimating: boolean;
  speedMultiplier: number;
  anchorsRef: React.MutableRefObject<ComponentAnchorMap>;
  onAnchorsFrame: () => void;
  mapAnchorsRef: React.MutableRefObject<MapAnchorPoint[]>;
  onMapAnchorsUpdate: () => void;
  onSelectStation: (station: StationId) => void;
  onHoverStation?: (station: StationId | null) => void;
  onInspectPackaging: () => void;
  onSelectComponentMaterial: (material: Material) => void;
  onSelectMapSupplier: (supplierId: string) => void;
  onSelectMapFactory: () => void;
  onWebglLost: () => void;
}

class CanvasErrorBoundary extends Component<
  { onRetry: () => void; children: ReactNode },
  { failed: boolean; errorMsg: string }
> {
  state = { failed: false, errorMsg: "" };
  static getDerivedStateFromError(error: unknown) {
    return {
      failed: true,
      errorMsg: error instanceof Error ? error.message : String(error),
    };
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="forge-retry-banner" role="alert">
          <div>
            <strong>3D scene resource error</strong>
            <p>{this.state.errorMsg || "Unable to render WebGL factory scene."}</p>
          </div>
          <button
            type="button"
            className="forge-primary-cta"
            style={{ width: "auto", padding: "0 18px" }}
            onClick={() => {
              this.setState({ failed: false, errorMsg: "" });
              this.props.onRetry();
            }}
          >
            Retry 3D scene
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function detectWebGLOnce(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2") ||
      canvas.getContext("webgl") ||
      canvas.getContext("experimental-webgl");
    const ok = Boolean(gl);
    if (gl && "getExtension" in gl) {
      (gl as WebGLRenderingContext).getExtension("WEBGL_lose_context")?.loseContext();
    }
    return ok;
  } catch {
    return false;
  }
}

export const INITIAL_WEBGL_SUPPORTED = detectWebGLOnce();

preloadFactoryModels();

function AssetProgressOverlay({ onRetry }: { onRetry: () => void }) {
  const { active, progress, errors } = useProgress();

  if (errors && errors.length > 0) {
    return (
      <div className="forge-loading-pill is-error" role="alert">
        <span>Failed to load 3D resource ({errors[0]})</span>
        <button type="button" className="forge-outline-btn" onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  }

  if (!active || progress >= 100) return null;

  return (
    <div className="forge-loading-pill" role="status" aria-live="polite">
      <span>Loading 3D assets… {Math.round(progress)}%</span>
    </div>
  );
}

/**
 * Unified single-renderer WebGL canvas shared seamlessly across Factory (01),
 * Component Inspection (02), and Regional Supply Map (03) with zero renderer recreation.
 */
export function FactoryCanvas({
  mode,
  selectedMaterial,
  selectedSupplierId,
  showAllDepots,
  showRoutes,
  showRiskOverlays,
  explodeAmount,
  snapshot,
  isAnimating,
  speedMultiplier,
  anchorsRef,
  onAnchorsFrame,
  mapAnchorsRef,
  onMapAnchorsUpdate,
  onSelectStation,
  onHoverStation,
  onInspectPackaging,
  onSelectComponentMaterial,
  onSelectMapSupplier,
  onSelectMapFactory,
  onWebglLost,
}: FactoryCanvasProps) {
  const showRoof = useVisualStore((s) => s.showRoof);
  const showLabels = useVisualStore((s) => s.showLabels);
  const showAisles = useVisualStore((s) => s.showAisles);
  const lowQuality = useVisualStore((s) => s.lowQuality);
  const reducedMotion = useVisualStore((s) => s.reducedMotion);
  const selectedStation = useVisualStore((s) => s.selectedStation);
  const selectStation = useVisualStore((s) => s.selectStation);

  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!mq) return;
    const onChange = () => useVisualStore.getState().setReducedMotion(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const isComponent = mode === "component";
  const isMap = mode === "supply-map" || mode === "decisions";
  const isFutures = mode === "futures";

  return (
    <CanvasErrorBoundary onRetry={() => setRetryKey((k) => k + 1)}>
      <div className="forge-canvas-wrap" data-testid="factory-canvas-wrap">
        <Canvas
          key={retryKey}
          orthographic
          shadows={!lowQuality}
          dpr={lowQuality ? 1 : [1, 1.5]}
          camera={{
            position: HOME_CAMERA_POS,
            zoom: 26.8,
            near: -140,
            far: 320,
          }}
          gl={{
            antialias: !lowQuality,
            powerPreference: "high-performance",
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: isFutures ? 1.02 : isMap ? 1.06 : 1.08,
          }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener("webglcontextlost", (e) => {
              e.preventDefault();
              onWebglLost();
            });
          }}
          onPointerMissed={() => {
            if (mode === "factory") selectStation(null, false);
          }}
        >
          {isFutures ? (
            <FuturesTriptychScene />
          ) : (
            <>
              <color
                attach="background"
                args={[isComponent ? "#5e6a3a" : isMap ? "#84a040" : "#8da744"]}
              />

              <hemisphereLight
                args={[
                  isMap ? "#fff5df" : "#f7f9fc",
                  isMap ? "#839246" : "#98907e",
                  isComponent ? 0.85 : 1.15,
                ]}
              />
              <ambientLight
                intensity={isComponent ? 0.18 : 0.25}
                color={isMap ? "#fff4dc" : "#f7f6f2"}
              />

              <directionalLight
                position={isMap ? [-38, 42, -18] : [-34, 36, -14]}
                intensity={isComponent ? 1.65 : isMap ? 2.45 : 2.35}
                color={isMap ? "#ffefd1" : "#fff9f0"}
                castShadow={!lowQuality && !isComponent}
                shadow-mapSize-width={1024}
                shadow-mapSize-height={1024}
                shadow-camera-left={isMap ? -48 : -36}
                shadow-camera-right={isMap ? 48 : 36}
                shadow-camera-top={isMap ? 38 : 28}
                shadow-camera-bottom={isMap ? -38 : -28}
                shadow-camera-near={5}
                shadow-camera-far={135}
                shadow-bias={-0.0005}
                shadow-normalBias={0.04}
              />

              <directionalLight
                position={[28, 18, 26]}
                intensity={isComponent ? 0.52 : 0.78}
                color="#ffdba8"
              />

              <FactoryCameraRig mode={mode} />

              <Suspense fallback={null}>
                {isMap ? (
                  <SupplyMapScene
                    snapshot={snapshot}
                    material={selectedMaterial}
                    selectedSupplierId={selectedSupplierId}
                    showAllDepots={showAllDepots}
                    showRoutes={showRoutes}
                    showRiskOverlays={showRiskOverlays}
                    decisionsMode={mode === "decisions"}
                    isAnimating={isAnimating}
                    reducedMotion={reducedMotion}
                    onSelectSupplier={onSelectMapSupplier}
                    onSelectFactory={onSelectMapFactory}
                    mapAnchorsRef={mapAnchorsRef}
                    onMapAnchorsUpdate={onMapAnchorsUpdate}
                  />
                ) : (
                  <>
                    <FactoryArchitecture
                      showRoof={showRoof}
                      showAisles={showAisles}
                      onSelectDock={
                        mode === "factory" ? () => onSelectStation("dock") : undefined
                      }
                    />
                    <FactoryMechanics
                      snapshot={snapshot}
                      isAnimating={isAnimating}
                      speedMultiplier={speedMultiplier}
                      reducedMotion={reducedMotion}
                      showLabels={mode === "factory" && showLabels}
                      selectedStation={mode === "factory" ? selectedStation : null}
                      onSelectStation={(st) => {
                        if (mode === "factory") onSelectStation(st);
                      }}
                      onHoverStation={mode === "factory" ? onHoverStation : undefined}
                      onInspectPackaging={onInspectPackaging}
                    />

                    {isComponent && (
                      <HeroComponentStage
                        selectedMaterial={selectedMaterial}
                        explodeTarget={explodeAmount}
                        reducedMotion={reducedMotion}
                        isAnimating={isAnimating}
                        snapshotVersion={snapshot.version}
                        onSelectMaterial={onSelectComponentMaterial}
                        anchorsRef={anchorsRef}
                        onAnchorsFrame={onAnchorsFrame}
                      />
                    )}
                  </>
                )}
              </Suspense>
            </>
          )}
        </Canvas>

        <AssetProgressOverlay onRetry={retryFailedFactoryModels} />
      </div>
    </CanvasErrorBoundary>
  );
}
