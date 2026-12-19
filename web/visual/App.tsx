import { useCallback, useEffect, useRef, useState } from "react";
import {
  dayEnd,
  seed,
  shipped,
  type Material,
  type Preset,
  type ScenarioEvent,
} from "../../contracts";
import { canChangeRun, type ViewProps } from "../bridge";
import {
  useExplodeAmount,
  useInteractionStore,
  useLayerVisibility,
  useSelectedEntity,
  useShowAllDepots,
} from "../interaction";
import { Inventory } from "../Inventory";
import { TopBar } from "./components/TopBar";
import { FactoryHud, eventToStation } from "./components/FactoryHud";
import { ComponentHud } from "./components/ComponentHud";
import {
  NonWebGLSupplyMap,
  resolveActiveMapSupplier,
  SupplyMapHud,
} from "./components/SupplyMapHud";
import {
  DecisionsHud,
  resolveActiveDecisionSupplier,
} from "./components/DecisionsHud";
import { FuturesHud } from "./components/FuturesHud";
import { Drawers } from "./components/Drawers";
import { MissionBriefing } from "./components/MissionBriefing";
import { OnboardingTour } from "./components/OnboardingTour";
import { ShiftScorecard } from "./components/ShiftScorecard";
import { SituationStrip } from "./components/SituationStrip";
import {
  MATERIAL_TO_STATION,
  resolvePrimaryFocusMaterial,
} from "./scenarios";
import {
  FactoryCanvas,
  INITIAL_WEBGL_SUPPORTED,
} from "./scene/FactoryCanvas";
import { ContactSheetCanvas } from "./scene/ContactSheetCanvas";
import type { ComponentAnchorMap } from "./scene/HeroComponentStage";
import type { MapAnchorPoint } from "./scene/SupplyMapScene";
import { STATIONS, useVisualStore, type StationId } from "./store";
import "./styles.css";
import "./decision-ai.css";

export default function App({
  screen,
  material,
  snapshot,
  port,
  remote,
  send,
  reset,
  navigate,
}: ViewProps) {
  const writable = port !== null && canChangeRun(remote);
  const activeDrawer = useVisualStore((s) => s.activeDrawer);
  const previewNotice = useVisualStore((s) => s.previewNotice);
  const previewPaused = useVisualStore((s) => s.previewPaused);
  const previewSpeed = useVisualStore((s) => s.previewSpeed);
  const setDrawer = useVisualStore((s) => s.setDrawer);
  const toggleDrawer = useVisualStore((s) => s.toggleDrawer);
  const selectStation = useVisualStore((s) => s.selectStation);
  const hoverStation = useVisualStore((s) => s.hoverStation);
  const requestCamera = useVisualStore((s) => s.requestCamera);
  const setPreviewNotice = useVisualStore((s) => s.setPreviewNotice);
  const setPreviewPaused = useVisualStore((s) => s.setPreviewPaused);
  const setPreviewSpeed = useVisualStore((s) => s.setPreviewSpeed);

  const explodeAmount = useExplodeAmount();
  const selectedEntity = useSelectedEntity();
  const showAllDepots = useShowAllDepots();
  const interactionLayers = useLayerVisibility();
  const selectedQuoteChoice = useInteractionStore(
    (s) => s.selectedQuoteByDecision[material] ?? null,
  );
  const [webglAvailable, setWebglAvailable] = useState(INITIAL_WEBGL_SUPPORTED);

  // Selected supplier synced with useInteractionStore (from web/operator Suppliers or map clicks)
  const preferredSupplierId =
    selectedEntity.kind === "supplier" ? selectedEntity.id : null;
  const activeMapSupplier = resolveActiveMapSupplier(
    snapshot,
    material,
    preferredSupplierId,
    showAllDepots,
  );
  const resolvedMapSupplierId = activeMapSupplier?.id ?? null;
  const resolvedDecisionSupplierId = resolveActiveDecisionSupplier(
    snapshot,
    material,
    selectedQuoteChoice,
  );

  // Component 3D-to-2D anchor projection channel
  const anchorsRef = useRef<ComponentAnchorMap>({
    paint: { x: 14, y: 42 },
    gasket: { x: 22, y: 44 },
    bearingA: { x: 37, y: 44 },
    bearingB: { x: 43, y: 44 },
    steel: { x: 36, y: 65 },
    film: { x: 61, y: 69 },
  });
  const anchorListenersRef = useRef(new Set<() => void>());
  const notifyAnchors = useCallback(() => {
    anchorListenersRef.current.forEach((fn) => fn());
  }, []);
  const registerAnchorUpdater = useCallback((fn: () => void) => {
    anchorListenersRef.current.add(fn);
    return () => {
      anchorListenersRef.current.delete(fn);
    };
  }, []);

  // Supply Map 3D-to-2D depot/factory/bridge label anchor channel
  const mapAnchorsRef = useRef<MapAnchorPoint[]>([]);
  const mapAnchorListenersRef = useRef(new Set<() => void>());
  const notifyMapAnchors = useCallback(() => {
    mapAnchorListenersRef.current.forEach((fn) => fn());
  }, []);
  const registerMapAnchors = useCallback((fn: () => void) => {
    mapAnchorListenersRef.current.add(fn);
    return () => {
      mapAnchorListenersRef.current.delete(fn);
    };
  }, []);

  const isArtSheet =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).has("artsheet");

  const flashNotice = useCallback(
    (msg: string) => {
      setPreviewNotice(msg);
      window.setTimeout(() => {
        if (useVisualStore.getState().previewNotice === msg) {
          setPreviewNotice(null);
        }
      }, 2800);
    },
    [setPreviewNotice],
  );

  const isPaused = port ? snapshot.clock.paused : previewPaused;
  const activeSpeed: 1 | 5 | 20 = port ? snapshot.clock.speed : previewSpeed;
  const isAnimating = port ? !snapshot.clock.paused : !previewPaused;

  const handleTogglePause = useCallback(() => {
    if (!port) {
      setPreviewPaused(!previewPaused);
      return;
    }
    void send({ type: snapshot.clock.paused ? "play" : "pause" });
  }, [port, previewPaused, setPreviewPaused, send, snapshot.clock.paused]);

  const handleSetSpeed = useCallback(
    (speed: 1 | 5 | 20) => {
      if (!port) {
        setPreviewSpeed(speed);
        setPreviewPaused(false);
        return;
      }
      void send({ type: "speed", speed });
    },
    [port, setPreviewSpeed, setPreviewPaused, send],
  );

  const handleToggleStop = useCallback(() => {
    if (!port) {
      flashNotice("Read-only preview — connect simulation engine to stop/resume agent.");
      return;
    }
    void send({ type: snapshot.run.stopped ? "resume" : "stop" });
  }, [port, flashNotice, send, snapshot.run.stopped]);

  // Smoothly fast-forward & watch deliveries arrive on the 3D Factory floor
  const handleWatchDelivery = useCallback(async () => {
    setDrawer(null);
    useInteractionStore.getState().closeScorecard();
    navigate("factory", resolvePrimaryFocusMaterial(snapshot));
    if (!port) {
      setPreviewSpeed(20);
      setPreviewPaused(false);
      return;
    }
    if (snapshot.run.stopped) {
      await send({ type: "resume" });
    }
    await send({ type: "speed", speed: 20 });
    await send({ type: "play" });
    flashNotice("Running at 20× — watch inbound trucks arrive & pumps ship to 100/100!");
  }, [
    port,
    snapshot,
    send,
    navigate,
    setDrawer,
    setPreviewSpeed,
    setPreviewPaused,
    flashNotice,
  ]);

  // Step cleanly to Day 5 end and immediately open the Shift Outcome Scorecard
  const handleSkipToDay5 = useCallback(async () => {
    setDrawer(null);
    if (port) {
      if (snapshot.run.stopped) {
        await send({ type: "resume" });
      }
      await send({ type: "pause" });
      const maxMin = dayEnd(seed.days);
      for (let i = 0; i < 6; i += 1) {
        const cur = port.getSnapshot();
        if (cur.clock.minute >= maxMin || shipped(cur) >= cur.run.target) break;
        const delta = Math.max(1, Math.min(1440, maxMin - cur.clock.minute));
        await send({ type: "step", minutes: delta });
      }
    }
    useInteractionStore.getState().openScorecard();
  }, [port, snapshot.run.stopped, send, setDrawer]);

  // Automatically celebrate & open Shift Scorecard once when a run completes Day 5
  const autoScoredRunRef = useRef<string | null>(null);
  const currentShipped = shipped(snapshot);
  const isShiftFinished =
    currentShipped >= snapshot.run.target || snapshot.clock.minute >= dayEnd(seed.days);
  useEffect(() => {
    if (isArtSheet) return;
    if (isShiftFinished && autoScoredRunRef.current !== snapshot.run.id) {
      autoScoredRunRef.current = snapshot.run.id;
      useInteractionStore.getState().openScorecard();
    }
  }, [isArtSheet, isShiftFinished, snapshot.run.id]);

  const handleOpenAudit = useCallback(() => {
    setDrawer(null);
    useInteractionStore.getState().openDrawer("audit");
  }, [setDrawer]);

  const handleResetPreset = useCallback(
    (preset: Preset) => {
      if (!port) {
        flashNotice("Read-only preview — scenario reset enables with BrowserSimulationPort.");
        return;
      }
      setDrawer(null);
      void reset(preset);
    },
    [port, flashNotice, setDrawer, reset],
  );

  const handleHoverStation = useCallback(
    (station: StationId | null) => {
      hoverStation(station);
      if (station) {
        useInteractionStore.getState().setHoveredEntity("station", station);
      } else {
        useInteractionStore.getState().clearHoveredEntity();
      }
    },
    [hoverStation],
  );

  const handleInspectPackagingBeacon = useCallback(() => {
    setDrawer(null);
    selectStation("packaging", false);
    useInteractionStore.getState().setSelectedEntity("station", "packaging");
    useInteractionStore.getState().focusCamera("packaging", "film");
    requestCamera({
      kind: "fly-and-navigate",
      station: "packaging",
      onArrive: () => {
        navigate("component", "film");
      },
    });
  }, [setDrawer, selectStation, requestCamera, navigate]);

  const handleInspectPrimaryStation = useCallback(() => {
    const targetMat = resolvePrimaryFocusMaterial(snapshot);
    const targetStation = MATERIAL_TO_STATION[targetMat];
    setDrawer(null);
    selectStation(targetStation, false);
    useInteractionStore.getState().setSelectedEntity("station", targetStation);
    const focusTarget =
      targetStation === "dock"
        ? "loading-dock"
        : targetStation === "racking"
          ? "warehouse"
          : targetStation === "packaging"
            ? "packaging"
            : "assembly";
    useInteractionStore.getState().focusCamera(focusTarget, targetMat);
    let navigated = false;
    const go = () => {
      if (navigated) return;
      navigated = true;
      navigate("component", targetMat);
    };
    requestCamera({
      kind: "fly-and-navigate",
      station: targetStation,
      onArrive: go,
    });
    // Guarantee navigation even if GSAP tween is interrupted or rAF is throttled
    window.setTimeout(go, 360);
  }, [snapshot, setDrawer, selectStation, requestCamera, navigate]);

  const handleSelectStation = useCallback(
    (station: StationId) => {
      if (station === "packaging") {
        handleInspectPackagingBeacon();
        return;
      }
      selectStation(station, true);
      useInteractionStore.getState().setSelectedEntity("station", station);
      const focusTarget =
        station === "dock"
          ? "loading-dock"
          : station === "racking"
            ? "warehouse"
            : "assembly";
      useInteractionStore
        .getState()
        .focusCamera(focusTarget, STATIONS[station].material);
      requestCamera({ kind: "focus", station });
    },
    [handleInspectPackagingBeacon, selectStation, requestCamera],
  );

  const handleSelectEvent = useCallback(
    (ev: ScenarioEvent) => {
      const targetStation = eventToStation(ev);
      if (ev.entityId === "film") {
        handleInspectPackagingBeacon();
        return;
      }
      handleSelectStation(targetStation);
    },
    [handleInspectPackagingBeacon, handleSelectStation],
  );

  const handleSelectComponentMaterial = useCallback(
    (nextMat: Material) => {
      useInteractionStore.getState().setSelectedEntity("material", nextMat);
      navigate("component", nextMat);
    },
    [navigate],
  );

  const handleSelectMapSupplier = useCallback(
    (supplierId: string) => {
      useInteractionStore.getState().setSelectedEntity("supplier", supplierId);
      if (screen === "decisions") {
        useInteractionStore.getState().setSelectedQuote(material, supplierId);
        return;
      }
      if (!showAllDepots) {
        const sup = snapshot.suppliers.find((s) => s.id === supplierId);
        if (sup && sup.material !== material) {
          navigate("supply-map", sup.material);
        }
      }
    },
    [screen, showAllDepots, snapshot.suppliers, material, navigate],
  );

  const handleSetExplode = useCallback((amount: number) => {
    useInteractionStore.getState().setExplodeAmount(amount);
  }, []);

  useEffect(() => {
    if (isArtSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "Escape") {
        setDrawer(null);
        selectStation(null, false);
        useInteractionStore.getState().closeDrawer();
      } else if (
        (screen === "factory" || screen === "component" || screen === "supply-map") &&
        (e.key === "h" || e.key === "H")
      ) {
        requestCamera({ kind: "home" });
        useInteractionStore.getState().resetCamera();
      } else if (
        (screen === "factory" || screen === "component" || screen === "supply-map") &&
        (e.key === "+" || e.key === "=")
      ) {
        requestCamera({ kind: "zoom-in" });
      } else if (
        (screen === "factory" || screen === "component" || screen === "supply-map") &&
        (e.key === "-" || e.key === "_")
      ) {
        requestCamera({ kind: "zoom-out" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isArtSheet, screen, setDrawer, selectStation, requestCamera]);

  if (isArtSheet) {
    return <ContactSheetCanvas />;
  }

  return (
    <div className="forge-shell" data-screen={screen} data-material={material}>
      <TopBar
        screen={screen}
        snapshot={snapshot}
        portConnected={writable}
        remote={remote}
        onNavigate={(next) => {
          setDrawer(null);
          const nextMaterial =
            screen === "factory" && next !== "factory"
              ? resolvePrimaryFocusMaterial(snapshot)
              : material;
          navigate(next, nextMaterial);
        }}
        onToggleStop={handleToggleStop}
        onToggleScenarioMenu={() => toggleDrawer("scenario")}
        onResetPreset={handleResetPreset}
      />

      {webglAvailable ? (
        <main
          className="forge-viewport"
          aria-label={
            screen === "component"
              ? "TORRENT P100 Component Inspection"
              : screen === "supply-map"
                ? "FORGE Regional Supply Map"
                : screen === "decisions"
                  ? "FORGE Supplier Decision Review"
                  : screen === "futures"
                    ? "FORGE Parallel Futures Comparison"
                    : "FORGE 3D Factory Floor"
          }
        >
            {/* Single persistent WebGL canvas shared across Factory (01), Component (02), Supply Map (03), Decisions (04), and Futures (05) */}
            <FactoryCanvas
              mode={screen}
              selectedMaterial={material}
              selectedSupplierId={
                screen === "decisions"
                  ? resolvedDecisionSupplierId
                  : resolvedMapSupplierId
              }
              showAllDepots={showAllDepots}
              showRoutes={interactionLayers.routes}
              showRiskOverlays={interactionLayers.riskOverlays}
              explodeAmount={explodeAmount}
              snapshot={snapshot}
              isAnimating={isAnimating}
              speedMultiplier={activeSpeed}
              anchorsRef={anchorsRef}
              onAnchorsFrame={notifyAnchors}
              mapAnchorsRef={mapAnchorsRef}
              onMapAnchorsUpdate={notifyMapAnchors}
              onSelectStation={handleSelectStation}
              onHoverStation={handleHoverStation}
              onInspectPackaging={handleInspectPackagingBeacon}
              onSelectComponentMaterial={handleSelectComponentMaterial}
              onSelectMapSupplier={handleSelectMapSupplier}
              onSelectMapFactory={() => navigate("factory", material)}
              onWebglLost={() => setWebglAvailable(false)}
            />

            {screen === "factory" && (
              <FactoryHud
                snapshot={snapshot}
                isPaused={isPaused}
                activeSpeed={activeSpeed}
                layersOpen={activeDrawer === "layers"}
                onTogglePause={handleTogglePause}
                onSetSpeed={handleSetSpeed}
                onOpenAudit={handleOpenAudit}
                onInspectStation={handleInspectPrimaryStation}
                onSelectCrisis={(mat, targetScreen) => {
                  setDrawer(null);
                  navigate(targetScreen, mat);
                }}
                onWatchDelivery={() => void handleWatchDelivery()}
                onSelectEvent={handleSelectEvent}
                onToggleLayers={() => toggleDrawer("layers")}
                onZoomIn={() => requestCamera({ kind: "zoom-in" })}
                onZoomOut={() => requestCamera({ kind: "zoom-out" })}
                onResetCamera={() => {
                  requestCamera({ kind: "home" });
                  useInteractionStore.getState().resetCamera();
                }}
              />
            )}

            {screen === "component" && (
              <ComponentHud
                material={material}
                snapshot={snapshot}
                explodeAmount={explodeAmount}
                isPaused={isPaused}
                activeSpeed={activeSpeed}
                layersOpen={activeDrawer === "layers"}
                anchorsRef={anchorsRef}
                registerAnchorUpdater={registerAnchorUpdater}
                onSelectMaterial={handleSelectComponentMaterial}
                onSetExplode={handleSetExplode}
                onReturnFactory={() => navigate("factory", material)}
                onInvestigateShortage={() => navigate("supply-map", material)}
                onReviewDecision={() => navigate("decisions", material)}
                onTogglePause={handleTogglePause}
                onSetSpeed={handleSetSpeed}
                onOpenAudit={handleOpenAudit}
                onToggleLayers={() => toggleDrawer("layers")}
                onZoomIn={() => requestCamera({ kind: "zoom-in" })}
                onZoomOut={() => requestCamera({ kind: "zoom-out" })}
                onResetCamera={() => {
                  requestCamera({ kind: "home" });
                  useInteractionStore.getState().resetCamera();
                }}
              />
            )}

            {screen === "supply-map" && (
              <SupplyMapHud
                material={material}
                snapshot={snapshot}
                selectedSupplierId={resolvedMapSupplierId}
                showAllDepots={showAllDepots}
                isPaused={isPaused}
                activeSpeed={activeSpeed}
                layersOpen={activeDrawer === "layers"}
                mapAnchorsRef={mapAnchorsRef}
                registerMapAnchors={registerMapAnchors}
                onSelectSupplier={handleSelectMapSupplier}
                onToggleAllDepots={(val) =>
                  useInteractionStore.getState().setShowAllDepots(val)
                }
                onSelectFactory={() => navigate("factory", material)}
                onFindAlternatives={() =>
                  navigate("decisions", activeMapSupplier?.material ?? material)
                }
                onTogglePause={handleTogglePause}
                onSetSpeed={handleSetSpeed}
                onOpenAudit={handleOpenAudit}
                onToggleLayers={() => toggleDrawer("layers")}
                onZoomIn={() => requestCamera({ kind: "zoom-in" })}
                onZoomOut={() => requestCamera({ kind: "zoom-out" })}
                onResetCamera={() => {
                  requestCamera({ kind: "home" });
                  useInteractionStore.getState().resetCamera();
                }}
              />
            )}

            {screen === "decisions" && (
              <DecisionsHud
                material={material}
                snapshot={snapshot}
                selectedSupplierId={resolvedDecisionSupplierId}
                portConnected={writable}
                isRemote={remote !== undefined}
                mapAnchorsRef={mapAnchorsRef}
                registerMapAnchors={registerMapAnchors}
                onSelectSupplier={handleSelectMapSupplier}
                onSend={send}
                onExploreFutures={() => navigate("futures", material)}
                onOpenSupplyMap={() => navigate("supply-map", material)}
                onOpenApprovals={() =>
                  useInteractionStore.getState().openDrawer("approvals")
                }
                onWatchDelivery={() => void handleWatchDelivery()}
                onSkipToDay5={() => void handleSkipToDay5()}
              />
            )}

            {screen === "futures" && (
              <FuturesHud
                material={material}
                snapshot={snapshot}
                port={port}
                canMutate={writable}
                onSend={send}
                onNavigate={navigate}
                onNotice={flashNotice}
              />
            )}

            <SituationStrip
              screen={screen}
              material={material}
              snapshot={snapshot}
              onNavigate={(next, mat) => {
                setDrawer(null);
                navigate(next, mat ?? resolvePrimaryFocusMaterial(snapshot));
              }}
              onWatchDelivery={() => void handleWatchDelivery()}
              onOpenScorecard={() => useInteractionStore.getState().openScorecard()}
              onResumeAgent={handleToggleStop}
            />

            <Drawers
              snapshot={snapshot}
              portConnected={writable}
              onFocusStation={handleSelectStation}
              onInspectMaterial={(m) => {
                setDrawer(null);
                navigate("component", m);
              }}
              onResetPreset={handleResetPreset}
            />

            {remote && remote.connection !== "live" && (
              <div
                className="forge-toast"
                role="status"
                aria-live="polite"
                data-testid="remote-stale-banner"
              >
                {remote.connection === "closed"
                  ? "Disconnected from FORGE server. Purchasing disabled; Stop agent remains available."
                  : "Live server connection stale — reconnecting… Purchasing disabled until synced."}
              </div>
            )}

            {previewNotice && (
              <div className="forge-toast" role="status" aria-live="polite">
                {previewNotice}
              </div>
            )}
          </main>
        ) : screen === "futures" ? (
          <FuturesHud
            material={material}
            snapshot={snapshot}
            port={port}
            canMutate={writable}
            nonWebgl
            onSend={send}
            onNavigate={navigate}
            onNotice={flashNotice}
          />
        ) : screen === "decisions" ? (
          <DecisionsHud
            material={material}
            snapshot={snapshot}
            selectedSupplierId={resolvedDecisionSupplierId}
            portConnected={writable}
            isRemote={remote !== undefined}
            onSelectSupplier={handleSelectMapSupplier}
            onSend={send}
            onExploreFutures={() => navigate("futures", material)}
            onOpenSupplyMap={() => navigate("supply-map", material)}
            onOpenApprovals={() =>
              useInteractionStore.getState().openDrawer("approvals")
            }
            nonWebgl
          />
        ) : screen === "supply-map" ? (
          <NonWebGLSupplyMap
            material={material}
            snapshot={snapshot}
            selectedSupplierId={resolvedMapSupplierId}
            showAllDepots={showAllDepots}
            onSelectSupplier={handleSelectMapSupplier}
            onToggleAllDepots={(val) =>
              useInteractionStore.getState().setShowAllDepots(val)
            }
            onFindAlternatives={() => navigate("decisions", material)}
          />
        ) : (
          <main
            className="forge-secondary-shell"
            aria-label="Non-WebGL Factory Inventory"
            data-testid="non-webgl-fallback"
          >
            <Inventory
              snapshot={snapshot}
              onSelect={(m) => navigate("component", m)}
            />
          </main>
        )}

      <MissionBriefing
        snapshot={snapshot}
        isObserver={remote?.role === "observer"}
        onLaunchPreset={handleResetPreset}
      />

      <ShiftScorecard
        snapshot={snapshot}
        isObserver={remote?.role === "observer"}
        onResetPreset={handleResetPreset}
        onSkipToDay5={() => void handleSkipToDay5()}
      />

      <OnboardingTour
        currentScreen={screen}
        focusMaterial={resolvePrimaryFocusMaterial(snapshot)}
        onNavigate={(next, mat) => {
          setDrawer(null);
          navigate(next, mat ?? resolvePrimaryFocusMaterial(snapshot));
        }}
      />
    </div>
  );
}
