import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { PolyforkModel } from "./PolyforkModel";
import { TorrentPump } from "./TorrentPump";
import type { ModelKey } from "../assets/catalog";

interface SheetItem {
  label: string;
  subtitle: string;
  kind: "polyfork" | "pump-assembled" | "pump-exploded";
  model?: ModelKey;
  scale?: number;
}

const SHEET_ITEMS: SheetItem[] = [
  { label: "TORRENT P100 (Assembled)", subtitle: "Procedural Hero", kind: "pump-assembled", scale: 1.55 },
  { label: "TORRENT P100 (Exploded)", subtitle: "Component Axes", kind: "pump-exploded", scale: 1.15 },
  { label: "Roller Conveyor Run", subtitle: "Polyfork · 704 tris", kind: "polyfork", model: "conveyor", scale: 1.15 },
  { label: "Pallet Stretch Wrapper", subtitle: "Polyfork · 844 tris", kind: "polyfork", model: "stretchWrapper", scale: 0.72 },
  { label: "Hand Stretch Film Roll", subtitle: "Polyfork · 792 tris", kind: "polyfork", model: "filmRollHand", scale: 2.3 },
  { label: "Packing Bench", subtitle: "Polyfork · 642 tris", kind: "polyfork", model: "packingBench", scale: 0.85 },
  { label: "Pallet Racking Bay", subtitle: "Polyfork · 712 tris", kind: "polyfork", model: "rackingBay", scale: 0.68 },
  { label: "Timber EUR Pallet", subtitle: "Polyfork · 816 tris", kind: "polyfork", model: "eurPallet", scale: 1.45 },
  { label: "Reach Truck", subtitle: "Polyfork · 1794 tris", kind: "polyfork", model: "reachTruck", scale: 0.56 },
  { label: "Forklift Operator", subtitle: "Polyfork · 4988 tris", kind: "polyfork", model: "operator", scale: 1.05 },
  { label: "Autonomous Mobile Robot", subtitle: "Polyfork · 1870 tris", kind: "polyfork", model: "amr", scale: 1.8 },
  { label: "Loading Dock Face Run", subtitle: "Polyfork · 27 tris", kind: "polyfork", model: "dockFace", scale: 0.52 },
  { label: "Dock Traffic Light", subtitle: "Polyfork · 590 tris", kind: "polyfork", model: "dockLight", scale: 3.4 },
  { label: "Warehouse Roof Bay", subtitle: "Polyfork · 940 tris", kind: "polyfork", model: "roofBay", scale: 0.44 },
  { label: "Yard Terminal Tractor", subtitle: "Polyfork · 2873 tris", kind: "polyfork", model: "yardTractor", scale: 0.44 },
];

/**
 * Contact Sheet Viewer (?artsheet=1) rendering all 13 verified Polyfork GLBs plus
 * assembled & exploded TORRENT P100 hero pump from the app's orthographic 3/4 camera.
 */
export function ContactSheetCanvas() {
  const cols = 5;
  const spacingX = 4.9;
  const spacingZ = 4.9;

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        background: "#18191d",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <header
        style={{
          height: 52,
          padding: "0 20px",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          borderBottom: "1px solid rgba(255,255,255,0.1)",
          background: "#16171b",
          fontSize: 14,
        }}
      >
        <strong>FORGE Asset Contact Sheet · App Orthographic 3/4 Camera (~35°)</strong>
        <span style={{ color: "#9da4b2" }}>
          13 Free Polyfork GLBs (CC BY 4.0) + Hero Procedural TORRENT P100 · $0 Spend
        </span>
      </header>
      <div style={{ flex: 1, position: "relative" }}>
        <Canvas
          orthographic
          shadows
          dpr={1}
          camera={{ position: [-18, 20, 22], zoom: 40, near: -100, far: 200 }}
          gl={{
            antialias: true,
            toneMapping: THREE.ACESFilmicToneMapping,
            toneMappingExposure: 1.05,
          }}
        >
          <color attach="background" args={["#22252d"]} />
          <hemisphereLight args={["#fff4df", "#545864", 1.25]} />
          <directionalLight
            position={[-20, 26, -12]}
            intensity={2.2}
            color="#ffeed0"
            castShadow
          />
          <directionalLight position={[20, 14, 20]} intensity={0.65} color="#dce8ff" />

          <Suspense fallback={null}>
            {SHEET_ITEMS.map((item, idx) => {
              const col = idx % cols;
              const row = Math.floor(idx / cols);
              const x = (col - 2) * spacingX;
              const z = (row - 1) * spacingZ;
              return (
                <group key={item.label} position={[x, 0, z]}>
                  {/* Pedestal plinth */}
                  <mesh position={[0, -0.06, 0]} receiveShadow>
                    <boxGeometry args={[3.9, 0.12, 3.9]} />
                    <meshStandardMaterial color="#313540" roughness={0.85} />
                  </mesh>
                  {item.kind === "pump-assembled" && (
                    <TorrentPump scale={item.scale ?? 1.5} explode={0} />
                  )}
                  {item.kind === "pump-exploded" && (
                    <TorrentPump scale={item.scale ?? 1.1} explode={0.78} />
                  )}
                  {item.kind === "polyfork" && item.model && (
                    <PolyforkModel
                      model={item.model}
                      scale={item.scale ?? 1}
                      animate
                    />
                  )}
                  <Html position={[0, -0.35, 1.85]} center>
                    <div
                      style={{
                        background: "rgba(24,25,29,0.92)",
                        border: "1px solid rgba(255,255,255,0.14)",
                        borderRadius: 6,
                        padding: "3px 8px",
                        textAlign: "center",
                        whiteSpace: "nowrap",
                        fontSize: 11,
                        lineHeight: 1.3,
                      }}
                    >
                      <div style={{ fontWeight: 700, color: "#f7f8fa" }}>
                        {item.label}
                      </div>
                      <div style={{ color: "#9da4b2", fontSize: 10 }}>
                        {item.subtitle}
                      </div>
                    </div>
                  </Html>
                </group>
              );
            })}
          </Suspense>
        </Canvas>
      </div>
    </div>
  );
}
