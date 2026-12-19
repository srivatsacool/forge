import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import gsap from "gsap";
import {
  stock,
  type Material,
  type SimulationSnapshot,
} from "../../../contracts";
import { resolveSupplierRouteState } from "../../simulation";
import {
  createBeaconRingTexture,
  createContactShadowTexture,
  createForgeWallSignTexture,
} from "./materials";
import {
  MAP_BRIDGE_POS,
  MAP_FACTORY_POS,
  RIVER_WAYPOINTS,
  SUPPLIER_PLACEMENTS,
  createCurveFromWaypoints,
  createSweptRibbonGeometry,
  type DepotPlacement,
} from "./supplyMapData";
import { SupplyMapRoutes, type ActiveMapRoute } from "./SupplyMapRoutes";
import { seededRandom } from "./SupplyMapDetailUtils";
import {
  createBroadleafTreeGeometry,
  createConiferTreeGeometry,
  createDetailedLandmarksGeometry,
  createFieldPlotTexture,
  createMergedFieldGeometries,
  createSculptedTerrainGeometry,
  createShrubClusterGeometry,
  createTerrainMicroTexture,
  generateRichValleyFoliage,
  getHeroDepotPlacements,
} from "./SupplyMapDetailTerrain";
import {
  createBridgeFloodProps,
  createDetailedBridgeGeometry,
  createFloodCascadeMaterial,
  createFloodWaterMaterial,
  createFoamPoolMaterial,
  createLightningBoltGeometry,
  createRainCurtainTexture,
  createRiverBoulderGeometry,
  createStormCloudGeometry,
  createStormShadowTexture,
  createWaterfallCascadeGeometry,
  generateRiverBankRocks,
} from "./SupplyMapDetailWaterAndStorm";
import {
  createDetailedDepotGeometry,
  createDetailedMiniFactoryGeometries,
} from "./SupplyMapDetailBuildings";

export interface MapAnchorPoint {
  id: string;
  label: string;
  sublabel: string;
  x: number;
  y: number;
  kind: "factory" | "supplier" | "bridge";
  risk?: "low" | "medium" | "high";
  status?: "blocked" | "detour" | "direct" | "dim";
  selected?: boolean;
}

interface SupplyMapSceneProps {
  snapshot: SimulationSnapshot;
  material: Material;
  selectedSupplierId: string | null;
  showAllDepots: boolean;
  showRoutes: boolean;
  showRiskOverlays: boolean;
  decisionsMode?: boolean;
  isAnimating: boolean;
  reducedMotion: boolean;
  onSelectSupplier: (supplierId: string) => void;
  onSelectFactory: () => void;
  mapAnchorsRef: React.MutableRefObject<MapAnchorPoint[]>;
  onMapAnchorsUpdate: () => void;
}

/** Crisp red-and-white diagonal hazard stripe texture for bridge barricades */
function createHazardStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 32;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f4f5f7";
  ctx.fillRect(0, 0, 128, 32);
  ctx.fillStyle = "#dc3535";
  for (let x = -32; x < 160; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 14, 0);
    ctx.lineTo(x + 26, 32);
    ctx.lineTo(x + 12, 32);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Single-draw vertex-colored depot building with interactive hover/click & selection halo */
function SupplierDepotBuilding({
  placement,
  selected,
  risk,
  geom,
  onSelect,
}: {
  placement: DepotPlacement;
  selected: boolean;
  risk: "low" | "medium" | "high";
  geom: THREE.BufferGeometry;
  onSelect: () => void;
}) {
  const ringColor =
    risk === "high" ? "#ff5252" : risk === "medium" ? "#ffb629" : "#44f5d2";

  return (
    <group
      position={placement.pos}
      rotation={[0, placement.rotationY, 0]}
      name={`depot-${placement.supplierId}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onPointerOver={() => {
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        document.body.style.cursor = "default";
      }}
    >
      <mesh geometry={geom} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.68} metalness={0.1} />
      </mesh>
      {selected && (
        <mesh position={[0.2, 0.12, 0.35]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[4.95, 5.42, 40]} />
          <meshBasicMaterial
            color={ringColor}
            transparent
            opacity={0.95}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      )}
    </group>
  );
}

/** Hero miniature FORGE factory preserving exact campus orientation, silhouette, sign & beacon ring */
function MiniatureForgeFactory({
  signTex,
  ringTex,
  onSelect,
}: {
  signTex: THREE.CanvasTexture;
  ringTex: THREE.CanvasTexture;
  onSelect: () => void;
}) {
  const geoms = useMemo(() => createDetailedMiniFactoryGeometries(), []);
  useEffect(() => {
    return () => {
      geoms.body.dispose();
      geoms.glass.dispose();
    };
  }, [geoms]);

  return (
    <group
      position={MAP_FACTORY_POS}
      name="miniature-forge-factory"
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onPointerOver={() => {
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        document.body.style.cursor = "default";
      }}
    >
      <mesh geometry={geoms.body} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.62} metalness={0.12} />
      </mesh>
      <mesh geometry={geoms.glass}>
        <meshStandardMaterial vertexColors roughness={0.18} metalness={0.45} />
      </mesh>
      <mesh position={[-6.28, 3.08, 0.2]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[4.45, 1.12]} />
        <meshBasicMaterial map={signTex} />
      </mesh>
      <mesh position={[3.9, 0.25, 0.85]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[3.35, 3.35]} />
        <meshBasicMaterial map={ringTex} transparent opacity={0.96} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** Winding floodwater river, rock-lined banks, detailed bridge, spillway waterfall & NW storm anvil */
function RiverBridgeAndStorm({
  isFlooded,
  isAnimating,
  reducedMotion,
  hazardTex,
}: {
  isFlooded: boolean;
  isAnimating: boolean;
  reducedMotion: boolean;
  hazardTex: THREE.CanvasTexture;
}) {
  const riverCurve = useMemo(() => createCurveFromWaypoints(RIVER_WAYPOINTS), []);
  const riverGeom = useMemo(
    () => createSweptRibbonGeometry(riverCurve, isFlooded ? 5.6 : 4.9, 92, 0.0),
    [riverCurve, isFlooded],
  );
  const waterMat = useMemo(() => createFloodWaterMaterial(isFlooded), [isFlooded]);
  const cascadeMat = useMemo(() => createFloodCascadeMaterial(), []);
  const poolMat = useMemo(() => createFoamPoolMaterial(), []);
  const cascadeGeom = useMemo(() => createWaterfallCascadeGeometry(4.65, 0.36), []);
  const bridgeGeom = useMemo(() => createDetailedBridgeGeometry(isFlooded), [isFlooded]);
  const floodProps = useMemo(() => createBridgeFloodProps(), []);
  const boulderGeom = useMemo(() => createRiverBoulderGeometry(), []);
  const riverRocks = useMemo(() => generateRiverBankRocks(), []);
  const stormCloudGeom = useMemo(() => createStormCloudGeometry(), []);
  const rainCurtainTex = useMemo(() => createRainCurtainTexture(), []);
  const stormShadowTex = useMemo(() => createStormShadowTexture(), []);
  const lightningGeom = useMemo(() => createLightningBoltGeometry(), []);

  useEffect(() => {
    return () => {
      riverGeom.dispose();
      waterMat.dispose();
      cascadeMat.dispose();
      poolMat.dispose();
      cascadeGeom.dispose();
      bridgeGeom.dispose();
      floodProps.driftwood.dispose();
      floodProps.frames.dispose();
      floodProps.stripeBoards.dispose();
      floodProps.lamps.dispose();
      boulderGeom.dispose();
      stormCloudGeom.dispose();
      rainCurtainTex.dispose();
      stormShadowTex.dispose();
      lightningGeom.dispose();
    };
  }, [
    riverGeom,
    waterMat,
    cascadeMat,
    poolMat,
    cascadeGeom,
    bridgeGeom,
    floodProps,
    boulderGeom,
    stormCloudGeom,
    rainCurtainTex,
    stormShadowTex,
    lightningGeom,
  ]);

  const bouldersRef = useRef<THREE.InstancedMesh>(null);
  const rainRef = useRef<THREE.InstancedMesh>(null);
  const boltRef = useRef<THREE.Mesh>(null);
  const timeRef = useRef(0);
  const boltTimerRef = useRef(0);

  const rainDrops = useMemo(() => {
    const rand = seededRandom(888);
    const arr: Array<{ x: number; y: number; z: number; speed: number }> = [];
    for (let i = 0; i < 160; i++) {
      arr.push({
        x: -29.8 + rand() * 17.5,
        y: 0.6 + rand() * 9.8,
        z: -19.2 + rand() * 15.2,
        speed: 10.5 + rand() * 6.5,
      });
    }
    return arr;
  }, []);
  const rainDummy = useMemo(() => new THREE.Object3D(), []);

  useEffect(() => {
    const d = new THREE.Object3D();
    const c = new THREE.Color();
    riverRocks.forEach((rk, i) => {
      d.position.set(rk.pos[0], rk.pos[1], rk.pos[2]);
      d.rotation.set(rk.rot[0], rk.rot[1], rk.rot[2]);
      d.scale.set(rk.scale[0], rk.scale[1], rk.scale[2]);
      d.updateMatrix();
      bouldersRef.current?.setMatrixAt(i, d.matrix);
      c.set(rk.color);
      bouldersRef.current?.setColorAt(i, c);
    });
    if (bouldersRef.current) {
      bouldersRef.current.instanceMatrix.needsUpdate = true;
      if (bouldersRef.current.instanceColor) bouldersRef.current.instanceColor.needsUpdate = true;
    }
  }, [riverRocks]);

  // Seed initial raindrop positions so paused / reducedMotion captures still look crisp
  useEffect(() => {
    if (!isFlooded || !rainRef.current) return;
    rainDrops.forEach((dr, i) => {
      rainDummy.position.set(dr.x, dr.y, dr.z);
      rainDummy.rotation.set(0, 0, -0.17);
      rainDummy.scale.set(0.04, 1.35, 0.04);
      rainDummy.updateMatrix();
      rainRef.current!.setMatrixAt(i, rainDummy.matrix);
    });
    rainRef.current.instanceMatrix.needsUpdate = true;
  }, [isFlooded, rainDrops, rainDummy]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (isAnimating && !reducedMotion) {
      timeRef.current += dt;
      rainCurtainTex.offset.y -= dt * 0.72;
      rainCurtainTex.offset.x += dt * 0.12;
    }

    waterMat.uniforms.uTime.value = timeRef.current;
    cascadeMat.uniforms.uTime.value = timeRef.current;
    poolMat.uniforms.uTime.value = timeRef.current;

    if (isFlooded && rainRef.current && isAnimating && !reducedMotion) {
      rainDrops.forEach((dr, i) => {
        dr.y -= dr.speed * dt;
        dr.x -= dr.speed * dt * 0.14;
        if (dr.y < 0.25) {
          dr.y = 9.9;
          dr.x = -29.8 + ((i * 7.13) % 17.5);
        }
        rainDummy.position.set(dr.x, dr.y, dr.z);
        rainDummy.rotation.set(0, 0, -0.17);
        rainDummy.scale.set(0.04, 1.35, 0.04);
        rainDummy.updateMatrix();
        rainRef.current!.setMatrixAt(i, rainDummy.matrix);
      });
      rainRef.current.instanceMatrix.needsUpdate = true;
    }

    if (boltRef.current) {
      if (!isFlooded || reducedMotion) {
        boltRef.current.visible = false;
      } else if (!isAnimating) {
        boltRef.current.visible = true;
      } else {
        boltTimerRef.current = (boltTimerRef.current + dt) % 3.1;
        boltRef.current.visible = boltTimerRef.current < 0.28;
      }
    }
  });

  return (
    <group name="river-bridge-storm">
      {/* Animated floodwater river ribbon nestled inside carved terrain channel */}
      <mesh
        geometry={riverGeom}
        material={waterMat}
        position={[0, isFlooded ? 0.07 : -0.07, 0]}
      />

      {/* Instanced rock-lined shoreline boulders (1 draw call) */}
      <instancedMesh
        ref={bouldersRef}
        args={[boulderGeom, undefined, riverRocks.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.86} flatShading />
      </instancedMesh>

      {/* Detailed East-Crossing concrete & steel bridge */}
      <group position={MAP_BRIDGE_POS} rotation={[0, -0.62, 0]}>
        <mesh geometry={bridgeGeom} castShadow receiveShadow>
          <meshStandardMaterial vertexColors roughness={0.72} metalness={0.14} />
        </mesh>

        {isFlooded && (
          <group name="bridge-flood-effects">
            {/* Surging whitewater overtopping sheet across bridge deck */}
            <mesh position={[0.05, 0.32, 0]} rotation={[-Math.PI / 2, 0, 0]} material={cascadeMat}>
              <planeGeometry args={[5.4, 3.1]} />
            </mesh>
            {/* Curved spillway waterfall pouring off downstream bridge edge */}
            <mesh geometry={cascadeGeom} material={cascadeMat} />
            {/* Churning plunge-pool foam ring below spillway */}
            <mesh position={[0.05, 0.08, 2.85]} rotation={[-Math.PI / 2, 0, 0]} material={poolMat}>
              <planeGeometry args={[6.4, 3.6]} />
            </mesh>
            {/* Upstream pier surge wake foam */}
            <mesh position={[0.05, 0.08, -2.15]} rotation={[-Math.PI / 2, 0, 0]} material={poolMat}>
              <planeGeometry args={[5.6, 2.1]} />
            </mesh>
            {/* Tangled flood driftwood logs */}
            <mesh geometry={floodProps.driftwood}>
              <meshStandardMaterial vertexColors roughness={0.9} />
            </mesh>
            {/* Folding barricade steel frames, striped boards & amber hazard beacons */}
            <mesh geometry={floodProps.frames}>
              <meshStandardMaterial vertexColors roughness={0.6} metalness={0.3} />
            </mesh>
            <mesh geometry={floodProps.stripeBoards}>
              <meshStandardMaterial map={hazardTex} roughness={0.45} />
            </mesh>
            <mesh geometry={floodProps.lamps}>
              <meshBasicMaterial vertexColors toneMapped={false} />
            </mesh>
          </group>
        )}
      </group>

      {/* Localized brooding storm anvil, soft rain curtains, instanced rain streaks & lightning */}
      {isFlooded && (
        <group name="localized-storm-system">
          {/* Cool overcast shadow cast across Flexora's depot & yard */}
          <mesh position={[-20.8, 0.025, -11.4]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[28, 22]} />
            <meshBasicMaterial
              map={stormShadowTex}
              transparent
              opacity={0.78}
              depthWrite={false}
            />
          </mesh>
          {/* Single-draw layered vertex-colored storm anvil cloud */}
          <mesh geometry={stormCloudGeom}>
            <meshStandardMaterial vertexColors roughness={0.9} flatShading />
          </mesh>
          {/* Soft diagonal atmospheric rain curtain planes */}
          <mesh position={[-20.8, 5.1, -10.8]} rotation={[0, 0.25, 0]}>
            <planeGeometry args={[18, 9.2]} />
            <meshBasicMaterial
              map={rainCurtainTex}
              transparent
              opacity={0.72}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
          <mesh position={[-19.5, 5.1, -12.6]} rotation={[0, -0.45, 0]}>
            <planeGeometry args={[16, 9.2]} />
            <meshBasicMaterial
              map={rainCurtainTex}
              transparent
              opacity={0.55}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>
          {/* Fine instanced diagonal rain streaks */}
          <instancedMesh
            ref={rainRef}
            args={[undefined, undefined, rainDrops.length]}
            frustumCulled={false}
          >
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial color="#dfeefc" transparent opacity={0.58} depthWrite={false} />
          </instancedMesh>
          {/* Branching glowing lightning bolt */}
          <mesh ref={boltRef} geometry={lightningGeom} position={[-20.8, 6.2, -11.2]}>
            <meshBasicMaterial color="#fff1b8" toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/**
 * Full compressed regional Supply Map 3D world shared by both /supply-map (03)
 * and /decisions (04) inside the single persistent WebGLRenderer.
 */
export function SupplyMapScene({
  snapshot,
  material,
  selectedSupplierId,
  showAllDepots,
  showRoutes,
  showRiskOverlays,
  decisionsMode = false,
  isAnimating,
  reducedMotion,
  onSelectSupplier,
  onSelectFactory,
  mapAnchorsRef,
  onMapAnchorsUpdate,
}: SupplyMapSceneProps) {
  const { camera } = useThree();
  const rootRef = useRef<THREE.Group>(null);

  const terrainMicroTex = useMemo(() => createTerrainMicroTexture(), []);
  const wheatTex = useMemo(
    () => createFieldPlotTexture("#cca94f", "#dec06a", "#9c7e35", "#6a6e34"),
    [],
  );
  const cropTex = useMemo(
    () => createFieldPlotTexture("#5f7d32", "#75943c", "#445d23", "#495d26"),
    [],
  );
  const fallowTex = useMemo(
    () => createFieldPlotTexture("#947c54", "#ab946a", "#6e5a3a", "#5f6932"),
    [],
  );
  const signTex = useMemo(() => createForgeWallSignTexture(), []);
  const ringTex = useMemo(() => createBeaconRingTexture(), []);
  const hazardTex = useMemo(() => createHazardStripeTexture(), []);
  const shadowTex = useMemo(() => createContactShadowTexture(), []);

  const depotGeom = useMemo(() => createDetailedDepotGeometry(), []);
  const fieldGeoms = useMemo(() => createMergedFieldGeometries(), []);
  const landmarksGeom = useMemo(() => createDetailedLandmarksGeometry(), []);
  const broadleafGeom = useMemo(() => createBroadleafTreeGeometry(), []);
  const coniferGeom = useMemo(() => createConiferTreeGeometry(), []);
  const shrubGeom = useMemo(() => createShrubClusterGeometry(), []);

  useEffect(() => {
    return () => {
      terrainMicroTex.dispose();
      wheatTex.dispose();
      cropTex.dispose();
      fallowTex.dispose();
      signTex.dispose();
      ringTex.dispose();
      hazardTex.dispose();
      shadowTex.dispose();
      depotGeom.dispose();
      fieldGeoms.wheat.dispose();
      fieldGeoms.crop.dispose();
      fieldGeoms.fallow.dispose();
      fieldGeoms.details.dispose();
      landmarksGeom.dispose();
      broadleafGeom.dispose();
      coniferGeom.dispose();
      shrubGeom.dispose();
    };
  }, [
    terrainMicroTex,
    wheatTex,
    cropTex,
    fallowTex,
    signTex,
    ringTex,
    hazardTex,
    shadowTex,
    depotGeom,
    fieldGeoms,
    landmarksGeom,
    broadleafGeom,
    coniferGeom,
    shrubGeom,
  ]);

  // Smooth GSAP scale-in only on initial mount into regional map
  useEffect(() => {
    const g = rootRef.current;
    if (!g) return;
    if (reducedMotion) {
      g.scale.set(1, 1, 1);
      return;
    }
    g.scale.set(0.88, 0.88, 0.88);
    const tw = gsap.to(g.scale, {
      x: 1,
      y: 1,
      z: 1,
      duration: 0.62,
      ease: "power2.out",
    });
    return () => {
      tw.kill();
    };
  }, [reducedMotion]);

  // Compute live route statuses from snapshot using simulation's resolveSupplierRouteState
  const { activeRoutes, visibleDepots, bridgeFlooded, anchorDefs } = useMemo(() => {
    const st = stock(snapshot, material);
    const coverMinutes = st.coverage !== null ? st.coverage * 1440 : 2 * 1440;

    const showAll = showAllDepots && !decisionsMode;
    const visibleSuppliers = showAll
      ? snapshot.suppliers
      : snapshot.suppliers.filter((s) => s.material === material);

    let flooded = false;
    const routesList: ActiveMapRoute[] = [];
    const depotsList: Array<{
      placement: DepotPlacement;
      risk: "low" | "medium" | "high";
      status: ActiveMapRoute["status"];
      selected: boolean;
      name: string;
      leadDaysLabel: string;
    }> = [];

    const flexoraSup = snapshot.suppliers.find((s) => s.id === "flexora");
    if (flexoraSup) {
      const flexState = resolveSupplierRouteState(
        flexoraSup,
        snapshot.routes,
        snapshot.evidence,
        snapshot.clock.minute,
      );
      flooded = flexState.blocked;
    }

    for (const sup of visibleSuppliers) {
      const placement = SUPPLIER_PLACEMENTS[sup.id];
      if (!placement) continue;
      const routeState = resolveSupplierRouteState(
        sup,
        snapshot.routes,
        snapshot.evidence,
        snapshot.clock.minute,
      );
      const isSelectedMat = sup.material === material;
      const isSelected = sup.id === selectedSupplierId;

      const leadDays = Math.max(0, Math.round((routeState.leadMinutes / 1440) * 10) / 10);
      const leadDaysLabel =
        routeState.leadMinutes < 1440
          ? `${Math.round(routeState.leadMinutes / 60)}h`
          : `${leadDays} day${leadDays === 1 ? "" : "s"}`;

      let visualStatus: ActiveMapRoute["status"] = "direct";
      if (!isSelectedMat && showAll) {
        visualStatus = routeState.blocked ? "blocked" : "dim";
      } else if (routeState.blocked || routeState.effectiveRisk === "high") {
        visualStatus = "blocked";
      } else if (
        routeState.leadMinutes > coverMinutes ||
        routeState.effectiveRisk === "medium"
      ) {
        visualStatus = "detour";
      } else {
        visualStatus = "direct";
      }

      routesList.push({
        supplierId: sup.id,
        placement,
        status: visualStatus,
        selected: isSelected,
        leadDays,
      });

      depotsList.push({
        placement,
        risk: routeState.effectiveRisk,
        status: visualStatus,
        selected: isSelected,
        name: sup.name,
        leadDaysLabel,
      });
    }

    const anchors: Array<{
      id: string;
      label: string;
      sublabel: string;
      world: [number, number, number];
      kind: "factory" | "supplier" | "bridge";
      risk?: "low" | "medium" | "high";
      status?: "blocked" | "detour" | "direct" | "dim";
      selected?: boolean;
    }> = [
      ...depotsList.map((d) => ({
        id: d.placement.supplierId,
        label: d.name,
        sublabel: d.leadDaysLabel,
        world: [d.placement.pos[0], 4.25, d.placement.pos[2]] as [number, number, number],
        kind: "supplier" as const,
        risk: d.risk,
        status: d.status,
        selected: d.selected,
      })),
    ];

    if (!decisionsMode) {
      anchors.unshift({
        id: "forge-factory",
        label: "FORGE",
        sublabel: "",
        world: [MAP_FACTORY_POS[0], 5.1, MAP_FACTORY_POS[2] - 1.5],
        kind: "factory",
      });

      if (flooded && showRiskOverlays) {
        anchors.push({
          id: "bridge-alert",
          label: "!",
          sublabel: "Bridge flooded",
          world: [MAP_BRIDGE_POS[0], 2.55, MAP_BRIDGE_POS[2]],
          kind: "bridge",
          risk: "high",
        });
      }
    }

    return {
      activeRoutes: routesList,
      visibleDepots: depotsList,
      bridgeFlooded: flooded,
      anchorDefs: anchors,
    };
  }, [snapshot, material, selectedSupplierId, showAllDepots, showRiskOverlays, decisionsMode]);

  // Sculpted regional terrain mesh baked with rich olive/forest/gold/rock/AO/storm vertex colors
  const terrainGeom = useMemo(
    () => createSculptedTerrainGeometry(bridgeFlooded),
    [bridgeFlooded],
  );
  useEffect(() => {
    return () => {
      terrainGeom.dispose();
    };
  }, [terrainGeom]);

  const foliage = useMemo(
    () => generateRichValleyFoliage(getHeroDepotPlacements()),
    [],
  );

  const broadleafRef = useRef<THREE.InstancedMesh>(null);
  const coniferRef = useRef<THREE.InstancedMesh>(null);
  const shrubRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    const fill = (
      mesh: THREE.InstancedMesh | null,
      items: typeof foliage.broadleaf,
      scaleY = 1,
    ) => {
      if (!mesh) return;
      items.forEach((it, i) => {
        dummy.position.set(it.pos[0], it.pos[1], it.pos[2]);
        dummy.rotation.set(0, it.rotY, 0);
        dummy.scale.set(it.scale, it.scale * scaleY, it.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        color.set(it.color);
        mesh.setColorAt(i, color);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };

    fill(broadleafRef.current, foliage.broadleaf, 1.0);
    fill(coniferRef.current, foliage.conifers, 1.08);
    fill(shrubRef.current, foliage.shrubs, 0.92);
  }, [foliage]);

  const projVec = useMemo(() => new THREE.Vector3(), []);
  const prevSigRef = useRef("");

  useFrame(() => {
    const projected: MapAnchorPoint[] = anchorDefs.map((a) => {
      projVec.set(a.world[0], a.world[1], a.world[2]).project(camera);
      return {
        id: a.id,
        label: a.label,
        sublabel: a.sublabel,
        x: Number((((projVec.x + 1) / 2) * 100).toFixed(2)),
        y: Number((((1 - projVec.y) / 2) * 100).toFixed(2)),
        kind: a.kind,
        risk: a.risk,
        status: a.status,
        selected: a.selected,
      };
    });
    const sig = projected
      .map((p) => `${p.id}:${p.x},${p.y},${p.selected ? 1 : 0},${p.sublabel},${p.status ?? ""}`)
      .join("|");
    if (sig !== prevSigRef.current) {
      prevSigRef.current = sig;
      mapAnchorsRef.current = projected;
      onMapAnchorsUpdate();
    }
  });

  return (
    <group ref={rootRef} name="supply-map-world">
      {/* Single-draw sculpted low-poly regional terrain with baked shading, AO & storm tint */}
      <mesh geometry={terrainGeom} receiveShadow>
        <meshStandardMaterial
          map={terrainMicroTex}
          vertexColors
          roughness={0.89}
          flatShading
        />
      </mesh>

      {/* Merged agricultural patchwork plots & grounded hedge/hay bale accents (4 draw calls) */}
      <mesh geometry={fieldGeoms.wheat} receiveShadow>
        <meshStandardMaterial map={wheatTex} roughness={0.88} />
      </mesh>
      <mesh geometry={fieldGeoms.crop} receiveShadow>
        <meshStandardMaterial map={cropTex} roughness={0.88} />
      </mesh>
      <mesh geometry={fieldGeoms.fallow} receiveShadow>
        <meshStandardMaterial map={fallowTex} roughness={0.92} />
      </mesh>
      <mesh geometry={fieldGeoms.details} receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.86} flatShading />
      </mesh>

      {/* Multi-species instanced valley foliage with baked vertical AO (3 draw calls total) */}
      <instancedMesh
        ref={broadleafRef}
        args={[broadleafGeom, undefined, foliage.broadleaf.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.78} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={coniferRef}
        args={[coniferGeom, undefined, foliage.conifers.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.82} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={shrubRef}
        args={[shrubGeom, undefined, foliage.shrubs.length]}
        receiveShadow
      >
        <meshStandardMaterial vertexColors roughness={0.86} flatShading />
      </instancedMesh>

      {/* Single-draw terraced limestone quarry & upper-right industrial plant */}
      <mesh geometry={landmarksGeom} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.78} flatShading />
      </mesh>

      <RiverBridgeAndStorm
        isFlooded={bridgeFlooded}
        isAnimating={isAnimating}
        reducedMotion={reducedMotion}
        hazardTex={hazardTex}
      />

      <SupplyMapRoutes
        routes={activeRoutes}
        showRoutes={showRoutes}
        isAnimating={isAnimating}
        reducedMotion={reducedMotion}
        onSelectSupplier={onSelectSupplier}
      />

      {visibleDepots.map((d) => (
        <SupplierDepotBuilding
          key={d.placement.supplierId}
          placement={d.placement}
          selected={d.selected}
          risk={d.risk}
          geom={depotGeom}
          onSelect={() => onSelectSupplier(d.placement.supplierId)}
        />
      ))}

      <mesh
        position={[MAP_FACTORY_POS[0], 0.012, MAP_FACTORY_POS[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <planeGeometry args={[18.8, 13.4]} />
        <meshBasicMaterial map={shadowTex} transparent opacity={0.44} depthWrite={false} />
      </mesh>

      <MiniatureForgeFactory
        signTex={signTex}
        ringTex={ringTex}
        onSelect={onSelectFactory}
      />
    </group>
  );
}
