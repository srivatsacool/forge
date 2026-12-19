import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import * as THREE from "three";
import { AlertTriangle } from "lucide-react";
import {
  bom,
  stock,
  waiting,
  type Material,
  type SimulationSnapshot,
} from "../../../contracts";
import { STATIONS, type StationId } from "../store";
import { MATERIAL_TO_STATION, resolvePrimaryFocusMaterial } from "../scenarios";
import { PolyforkModel } from "./PolyforkModel";
import { TorrentPump } from "./TorrentPump";
import {
  createBeaconRingTexture,
  createContactShadowTexture,
} from "./materials";

interface FactoryMechanicsProps {
  snapshot: SimulationSnapshot;
  isAnimating: boolean;
  speedMultiplier: number;
  reducedMotion: boolean;
  showLabels: boolean;
  selectedStation: StationId | null;
  onSelectStation: (station: StationId) => void;
  onHoverStation?: (station: StationId | null) => void;
  onInspectPackaging: () => void;
}

const ASSEMBLY_MATERIALS: Material[] = [
  "bearing",
  "steel",
  "gasket",
  "paint",
  "motor",
  "impeller",
  "housing",
  "fasteners",
];

function hasAssemblyInputs(snapshot: SimulationSnapshot): boolean {
  return ASSEMBLY_MATERIALS.every((m) => {
    const avail = stock(snapshot, m).available;
    return avail !== null && avail >= bom[m].perPump;
  });
}

function hasPackingFilm(snapshot: SimulationSnapshot): boolean {
  const avail = stock(snapshot, "film").available;
  return avail !== null && avail >= bom.film.perPump;
}

/**
 * Six-axis orange articulated assembly robot arm with elevated stance & extended elbow clearly above conveyor.
 */
function AssemblyRobotArm({
  position,
  rotationY = 0,
  phaseOffset = 0,
  active,
  speedMultiplier,
  onClick,
}: {
  position: [number, number, number];
  rotationY?: number;
  phaseOffset?: number;
  active: boolean;
  speedMultiplier: number;
  onClick: () => void;
}) {
  const turretRef = useRef<THREE.Group>(null);
  const shoulderRef = useRef<THREE.Group>(null);
  const elbowRef = useRef<THREE.Group>(null);
  const wristRef = useRef<THREE.Group>(null);
  const tRef = useRef(phaseOffset);

  useFrame((_, delta) => {
    if (active) {
      tRef.current += Math.min(delta, 0.05) * (0.9 + speedMultiplier * 0.14);
    }
    const t = tRef.current;
    // Elevated, extended-elbow silhouette clearly arching above the conveyor line
    if (turretRef.current) {
      turretRef.current.rotation.y = Math.sin(t * 0.85) * 0.24;
    }
    if (shoulderRef.current) {
      shoulderRef.current.rotation.z = -0.18 + Math.sin(t * 1.35) * 0.12;
    }
    if (elbowRef.current) {
      elbowRef.current.rotation.z = -0.58 - Math.sin(t * 1.35) * 0.16;
    }
    if (wristRef.current) {
      wristRef.current.rotation.z = -0.68 + Math.cos(t * 1.35) * 0.12;
    }
  });

  return (
    <group
      name="assembly-robot-arm"
      position={position}
      rotation={[0, rotationY, 0]}
      scale={1.24}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {/* Heavy pedestal plate + riser column */}
      <mesh position={[0, 0.12, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.45, 0.24, 1.45]} />
        <meshStandardMaterial color="#343842" roughness={0.5} metalness={0.5} />
      </mesh>
      <mesh position={[0, 0.62, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.44, 0.52, 0.82, 14]} />
        <meshStandardMaterial color="#2a2e36" roughness={0.45} metalness={0.6} />
      </mesh>

      {/* Rotating Turret */}
      <group ref={turretRef} position={[0, 1.04, 0]}>
        <mesh position={[0, 0.3, 0]} castShadow>
          <cylinderGeometry args={[0.4, 0.44, 0.58, 14]} />
          <meshStandardMaterial color="#f57816" roughness={0.28} metalness={0.22} />
        </mesh>
        <mesh position={[0.12, 0.52, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.28, 0.28, 0.64, 14]} />
          <meshStandardMaterial color="#252830" roughness={0.4} metalness={0.55} />
        </mesh>

        {/* Lower Arm Boom */}
        <group ref={shoulderRef} position={[0.12, 0.52, 0]}>
          <mesh position={[0, 1.15, 0]} castShadow>
            <boxGeometry args={[0.38, 2.25, 0.34]} />
            <meshStandardMaterial color="#f57816" roughness={0.28} metalness={0.22} />
          </mesh>
          <mesh position={[0, 2.24, 0]} rotation={[Math.PI / 2, 0, 0]} castShadow>
            <cylinderGeometry args={[0.25, 0.25, 0.56, 14]} />
            <meshStandardMaterial color="#252830" roughness={0.4} metalness={0.55} />
          </mesh>

          {/* Extended Upper Forearm */}
          <group ref={elbowRef} position={[0, 2.24, 0]}>
            <mesh position={[1.05, 0, 0]} castShadow>
              <boxGeometry args={[2.1, 0.29, 0.29]} />
              <meshStandardMaterial color="#f57816" roughness={0.28} metalness={0.22} />
            </mesh>
            {/* Wrist + Gripper */}
            <group ref={wristRef} position={[2.1, 0, 0]}>
              <mesh castShadow>
                <cylinderGeometry args={[0.16, 0.17, 0.34, 12]} />
                <meshStandardMaterial color="#2b2f38" roughness={0.4} metalness={0.6} />
              </mesh>
              <mesh position={[0.14, -0.26, 0]} castShadow>
                <boxGeometry args={[0.3, 0.14, 0.42]} />
                <meshStandardMaterial color="#cfd6e0" roughness={0.24} metalness={0.85} />
              </mesh>
              <mesh position={[0.14, -0.45, -0.15]} castShadow>
                <boxGeometry args={[0.08, 0.3, 0.06]} />
                <meshStandardMaterial color="#252830" roughness={0.45} metalness={0.6} />
              </mesh>
              <mesh position={[0.14, -0.45, 0.15]} castShadow>
                <boxGeometry args={[0.08, 0.3, 0.06]} />
                <meshStandardMaterial color="#252830" roughness={0.45} metalness={0.6} />
              </mesh>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}

/**
 * Detailed orange rigid cargo box truck parked flush at front-left Loading Dock Bay 1.
 */
function OrangeBoxTruck({
  position,
  rotationY = 0,
  onClick,
}: {
  position: [number, number, number];
  rotationY?: number;
  onClick: () => void;
}) {
  return (
    <group
      name="orange-box-truck"
      position={position}
      rotation={[0, rotationY, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {/* Chassis frame + side fuel tank */}
      <mesh position={[0, 0.65, 0]} castShadow receiveShadow>
        <boxGeometry args={[6.4, 0.34, 2.25]} />
        <meshStandardMaterial color="#252830" roughness={0.6} metalness={0.4} />
      </mesh>
      <mesh position={[-0.8, 0.62, 1.15]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.24, 0.24, 1.05, 10]} />
        <meshStandardMaterial color="#adb5c2" roughness={0.32} metalness={0.78} />
      </mesh>
      {/* Vivid orange cargo box with dark steel roof trim */}
      <mesh position={[1.05, 2.18, 0]} castShadow receiveShadow>
        <boxGeometry args={[4.6, 2.74, 2.4]} />
        <meshStandardMaterial color="#f26b14" roughness={0.34} metalness={0.14} />
      </mesh>
      <mesh position={[1.05, 3.58, 0]}>
        <boxGeometry args={[4.64, 0.1, 2.44]} />
        <meshStandardMaterial color="#d8dde6" roughness={0.45} metalness={0.3} />
      </mesh>
      {/* Truck Cab with roof fairing & side mirrors */}
      <mesh position={[-2.18, 1.74, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.76, 2.02, 2.2]} />
        <meshStandardMaterial color="#f57219" roughness={0.32} metalness={0.16} />
      </mesh>
      <mesh position={[-2.02, 2.94, 0]} rotation={[0, 0, -0.25]} castShadow>
        <boxGeometry args={[1.3, 0.45, 2.08]} />
        <meshStandardMaterial color="#f57219" roughness={0.34} />
      </mesh>
      <mesh position={[-3.07, 2.06, 0]}>
        <boxGeometry args={[0.08, 0.82, 1.9]} />
        <meshStandardMaterial color="#384a5c" roughness={0.16} metalness={0.55} />
      </mesh>
      {[-1.11, 1.11].map((wz) => (
        <mesh key={wz} position={[-2.32, 2.05, wz]}>
          <boxGeometry args={[0.92, 0.7, 0.06]} />
          <meshStandardMaterial color="#384a5c" roughness={0.16} metalness={0.55} />
        </mesh>
      ))}
      {/* Front bumper, grille & headlights */}
      <mesh position={[-3.1, 0.85, 0]}>
        <boxGeometry args={[0.18, 0.34, 2.24]} />
        <meshStandardMaterial color="#2b2f38" roughness={0.5} metalness={0.5} />
      </mesh>
      <mesh position={[-3.08, 1.32, 0]}>
        <boxGeometry args={[0.08, 0.44, 1.4]} />
        <meshStandardMaterial color="#282c34" roughness={0.5} metalness={0.5} />
      </mesh>
      <mesh position={[-3.08, 1.06, -0.78]}>
        <boxGeometry args={[0.09, 0.18, 0.28]} />
        <meshStandardMaterial color="#fff0b8" emissive="#ffd166" emissiveIntensity={0.5} />
      </mesh>
      <mesh position={[-3.08, 1.06, 0.78]}>
        <boxGeometry args={[0.09, 0.18, 0.28]} />
        <meshStandardMaterial color="#fff0b8" emissive="#ffd166" emissiveIntensity={0.5} />
      </mesh>
      {/* Wheels */}
      {[
        [-2.1, 0.46, -1.14],
        [-2.1, 0.46, 1.14],
        [1.8, 0.46, -1.14],
        [1.8, 0.46, 1.14],
      ].map(([wx, wy, wz], idx) => (
        <mesh
          key={idx}
          position={[wx, wy, wz]}
          rotation={[Math.PI / 2, 0, 0]}
          castShadow
        >
          <cylinderGeometry args={[0.46, 0.46, 0.34, 14]} />
          <meshStandardMaterial color="#212328" roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Yellow counterbalance forklift with amber roof strobe, seated operator, and shrink-wrapped pallet load.
 */
function YellowForklift({
  basePos,
  active,
  speedMultiplier,
  onClick,
}: {
  basePos: [number, number, number];
  active: boolean;
  speedMultiplier: number;
  onClick: () => void;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const wheelsRef = useRef<THREE.Mesh[]>([]);
  const tRef = useRef(0);

  useFrame((_, delta) => {
    if (!groupRef.current) return;
    if (active) {
      tRef.current += Math.min(delta, 0.05) * (0.45 + speedMultiplier * 0.08);
    }
    const offsetX = Math.sin(tRef.current) * 1.35;
    const prevX = groupRef.current.position.x;
    groupRef.current.position.x = basePos[0] + offsetX;
    const dx = groupRef.current.position.x - prevX;
    wheelsRef.current.forEach((w) => {
      if (w) w.rotation.y -= dx * 2.8;
    });
  });

  return (
    <group
      ref={groupRef}
      name="yellow-forklift"
      position={basePos}
      rotation={[0, -0.35, 0]}
      scale={1.08}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {/* Yellow body + rear counterweight */}
      <mesh position={[0.42, 0.62, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.68, 0.84, 1.18]} />
        <meshStandardMaterial color="#f5b81d" roughness={0.34} metalness={0.18} />
      </mesh>
      <mesh position={[1.24, 0.62, 0]}>
        <boxGeometry args={[0.14, 0.64, 1.14]} />
        <meshStandardMaterial color="#252830" roughness={0.55} />
      </mesh>
      {/* ROPS safety cage + amber beacon */}
      {[
        [-0.22, 1.48, -0.5],
        [-0.22, 1.48, 0.5],
        [0.98, 1.48, -0.5],
        [0.98, 1.48, 0.5],
      ].map(([px, py, pz], i) => (
        <mesh key={i} position={[px, py, pz]} castShadow>
          <boxGeometry args={[0.09, 1.05, 0.09]} />
          <meshStandardMaterial color="#23262e" roughness={0.5} />
        </mesh>
      ))}
      <mesh position={[0.38, 2.0, 0]} castShadow>
        <boxGeometry args={[1.32, 0.09, 1.1]} />
        <meshStandardMaterial color="#23262e" roughness={0.5} />
      </mesh>
      <mesh position={[0.88, 2.15, 0]}>
        <cylinderGeometry args={[0.09, 0.1, 0.2, 10]} />
        <meshStandardMaterial color="#ffb629" emissive="#ffb629" emissiveIntensity={1.2} />
      </mesh>
      {/* Seated operator */}
      <mesh position={[0.45, 1.28, 0]} castShadow>
        <boxGeometry args={[0.38, 0.54, 0.42]} />
        <meshStandardMaterial color="#f26b14" roughness={0.65} />
      </mesh>
      <mesh position={[0.42, 1.72, 0]} castShadow>
        <sphereGeometry args={[0.18, 10, 8]} />
        <meshStandardMaterial color="#f6c428" roughness={0.4} />
      </mesh>
      {/* Vertical lifting mast + forks */}
      {[-0.36, 0.36].map((mz) => (
        <mesh key={mz} position={[-0.52, 1.38, mz]} castShadow>
          <boxGeometry args={[0.13, 2.24, 0.13]} />
          <meshStandardMaterial color="#272b33" roughness={0.45} metalness={0.6} />
        </mesh>
      ))}
      {[-0.28, 0.28].map((fz) => (
        <mesh key={fz} position={[-1.12, 0.26, fz]} castShadow>
          <boxGeometry args={[1.25, 0.07, 0.14]} />
          <meshStandardMaterial color="#3c424d" roughness={0.45} metalness={0.7} />
        </mesh>
      ))}
      {/* Loaded timber pallet + stacked cardboard cartons */}
      <group position={[-1.18, 0.34, 0]}>
        <mesh position={[0, 0.07, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.28, 0.14, 1.28]} />
          <meshStandardMaterial color="#c49a6c" roughness={0.85} />
        </mesh>
        <mesh position={[0, 0.74, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.16, 1.18, 1.16]} />
          <meshStandardMaterial color="#d2ae85" roughness={0.78} />
        </mesh>
      </group>
      {/* Rotating wheels */}
      {[
        [-0.25, 0.28, -0.6],
        [-0.25, 0.28, 0.6],
        [0.98, 0.24, -0.58],
        [0.98, 0.24, 0.58],
      ].map(([wx, wy, wz], idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            if (el) wheelsRef.current[idx] = el;
          }}
          position={[wx, wy, wz]}
          rotation={[Math.PI / 2, 0, 0]}
          castShadow
        >
          <cylinderGeometry args={[wy, wy, 0.22, 12]} />
          <meshStandardMaterial color="#202227" roughness={0.85} />
        </mesh>
      ))}
    </group>
  );
}

const WORKER_PLACEMENTS: Array<{ pos: [number, number, number]; rotY: number }> = [
  { pos: [-13.0, 0.04, -6.6], rotY: -2.5 },
  { pos: [-1.4, 0.04, -6.8], rotY: 2.8 },
  { pos: [-2.2, 0.04, 4.6], rotY: 0.8 },
  { pos: [13.4, 0.04, 2.4], rotY: -1.9 },
];

/**
 * Instanced warehouse crew (4 workers rendered in 4 draw calls total!).
 */
function InstancedWorkers() {
  const legsRef = useRef<THREE.InstancedMesh>(null);
  const vestsRef = useRef<THREE.InstancedMesh>(null);
  const headsRef = useRef<THREE.InstancedMesh>(null);
  const hatsRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    WORKER_PLACEMENTS.forEach((w, i) => {
      dummy.rotation.set(0, w.rotY, 0);
      dummy.scale.set(1, 1, 1);

      dummy.position.set(w.pos[0], w.pos[1] + 0.42, w.pos[2]);
      dummy.updateMatrix();
      legsRef.current?.setMatrixAt(i, dummy.matrix);

      dummy.position.set(w.pos[0], w.pos[1] + 1.12, w.pos[2]);
      dummy.updateMatrix();
      vestsRef.current?.setMatrixAt(i, dummy.matrix);

      dummy.position.set(w.pos[0], w.pos[1] + 1.56, w.pos[2]);
      dummy.updateMatrix();
      headsRef.current?.setMatrixAt(i, dummy.matrix);

      dummy.position.set(w.pos[0], w.pos[1] + 1.66, w.pos[2]);
      dummy.updateMatrix();
      hatsRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (legsRef.current) legsRef.current.instanceMatrix.needsUpdate = true;
    if (vestsRef.current) vestsRef.current.instanceMatrix.needsUpdate = true;
    if (headsRef.current) headsRef.current.instanceMatrix.needsUpdate = true;
    if (hatsRef.current) hatsRef.current.instanceMatrix.needsUpdate = true;
  }, []);

  return (
    <group name="warehouse-crew">
      <instancedMesh ref={legsRef} args={[undefined, undefined, WORKER_PLACEMENTS.length]} castShadow>
        <boxGeometry args={[0.36, 0.84, 0.2]} />
        <meshStandardMaterial color="#253652" roughness={0.8} />
      </instancedMesh>
      <instancedMesh ref={vestsRef} args={[undefined, undefined, WORKER_PLACEMENTS.length]} castShadow>
        <boxGeometry args={[0.44, 0.58, 0.25]} />
        <meshStandardMaterial color="#f57416" roughness={0.62} />
      </instancedMesh>
      <instancedMesh ref={headsRef} args={[undefined, undefined, WORKER_PLACEMENTS.length]}>
        <sphereGeometry args={[0.16, 10, 8]} />
        <meshStandardMaterial color="#dfae86" roughness={0.72} />
      </instancedMesh>
      <instancedMesh ref={hatsRef} args={[undefined, undefined, WORKER_PLACEMENTS.length]}>
        <sphereGeometry args={[0.19, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58]} />
        <meshStandardMaterial color="#f8c82a" roughness={0.35} />
      </instancedMesh>
    </group>
  );
}

const RACK_POSITIONS: Array<[number, number, number]> = [
  [-9.2, 0.04, -10.4],
  [-3.2, 0.04, -10.4],
  [3.2, 0.04, -10.4],
  [9.6, 0.04, -10.4],
  [7.2, 0.04, 8.2],
  [11.1, 0.04, 8.2],
];

const RACK_CARGO_SLOTS: Array<{
  p: [number, number, number];
  s: [number, number, number];
  c: string;
}> = [
  { p: [-1.15, 0.72, 0], s: [0.95, 0.72, 0.92], c: "#4e5664" },
  { p: [-0.05, 0.72, 0], s: [0.95, 0.72, 0.92], c: "#454d5a" },
  { p: [1.08, 0.76, 0], s: [0.98, 0.82, 0.92], c: "#c9a072" },
  { p: [-1.12, 1.98, 0], s: [1.02, 0.82, 0.94], c: "#cca579" },
  { p: [0.02, 2.02, 0], s: [1.04, 0.9, 0.94], c: "#be9467" },
  { p: [1.14, 1.94, 0], s: [0.96, 0.76, 0.94], c: "#d2ad82" },
  { p: [-1.05, 3.22, 0], s: [1.05, 0.8, 0.92], c: "#c79e70" },
  { p: [0.1, 3.28, 0], s: [1.0, 0.92, 0.92], c: "#d4af85" },
  { p: [1.15, 3.16, 0], s: [0.92, 0.68, 0.9], c: "#545d6d" },
];

/**
 * Instanced warehouse pallet racking system (all 6 bays + diagonal bracing in 5 draw calls total!).
 */
function InstancedPalletRacks({ onClick }: { onClick: () => void }) {
  const uprightsRef = useRef<THREE.InstancedMesh>(null);
  const beamsRef = useRef<THREE.InstancedMesh>(null);
  const decksRef = useRef<THREE.InstancedMesh>(null);
  const cargoRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let uIdx = 0;
    let bIdx = 0;
    let dIdx = 0;
    let cIdx = 0;

    const palette = [
      "#d5af80", // warm light cardboard
      "#c49865", // medium kraft box
      "#b58654", // dark kraft carton
      "#365078", // navy-blue industrial tote
      "#475366", // slate-grey bin
      "#2f3744", // charcoal parts crate
      "#e2c498", // pale shipping carton
    ];
    for (let b = 0; b < RACK_POSITIONS.length; b += 1) {
      const [rx, ry, rz] = RACK_POSITIONS[b];
      for (const [ux, uy, uz] of [
        [-1.85, 2.0, -0.62],
        [-1.85, 2.0, 0.62],
        [1.85, 2.0, -0.62],
        [1.85, 2.0, 0.62],
      ]) {
        dummy.position.set(rx + ux, ry + uy, rz + uz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(0.13, 4.05, 0.13);
        dummy.updateMatrix();
        uprightsRef.current?.setMatrixAt(uIdx++, dummy.matrix);
      }

      for (const ly of [0.25, 1.48, 2.74]) {
        for (const bz of [-0.62, 0.62]) {
          dummy.position.set(rx, ry + ly, rz + bz);
          dummy.scale.set(3.72, 0.15, 0.1);
          dummy.updateMatrix();
          beamsRef.current?.setMatrixAt(bIdx++, dummy.matrix);
        }
        dummy.position.set(rx, ry + ly + 0.04, rz);
        dummy.scale.set(3.58, 0.06, 1.18);
        dummy.updateMatrix();
        decksRef.current?.setMatrixAt(dIdx++, dummy.matrix);
      }

      for (let s = 0; s < RACK_CARGO_SLOTS.length; s += 1) {
        const slot = RACK_CARGO_SLOTS[s];
        const hSeed = ((b * 17 + s * 31) % 100) / 100;
        const cSeed = (b * 5 + s * 3 + (s >= 6 ? 1 : 0)) % palette.length;
        // Leave occasional slot slightly shorter/shifted for organic warehouse look
        const hMul = 0.72 + hSeed * 0.44;
        const wMul = 0.84 + (((b * 13 + s * 7) % 10) / 10) * 0.24;
        const xJitter = ((((b * 7 + s * 11) % 9) - 4) / 4) * 0.09;
        const sh = slot.s[1] * hMul;
        const baseY = s < 3 ? 0.34 : s < 6 ? 1.57 : 2.83;
        dummy.position.set(rx + slot.p[0] + xJitter, ry + baseY + sh / 2, rz + slot.p[2]);
        dummy.scale.set(slot.s[0] * wMul, sh, slot.s[2] * (0.86 + hSeed * 0.18));
        dummy.updateMatrix();
        cargoRef.current?.setMatrixAt(cIdx, dummy.matrix);
        color.set(palette[cSeed]);
        cargoRef.current?.setColorAt(cIdx, color);
        cIdx += 1;
      }
    }

    if (uprightsRef.current) uprightsRef.current.instanceMatrix.needsUpdate = true;
    if (beamsRef.current) beamsRef.current.instanceMatrix.needsUpdate = true;
    if (decksRef.current) decksRef.current.instanceMatrix.needsUpdate = true;
    if (cargoRef.current) {
      cargoRef.current.instanceMatrix.needsUpdate = true;
      if (cargoRef.current.instanceColor) cargoRef.current.instanceColor.needsUpdate = true;
    }
  }, []);

  return (
    <group
      name="instanced-pallet-racks"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <instancedMesh
        ref={uprightsRef}
        args={[undefined, undefined, RACK_POSITIONS.length * 4]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#1f3860" roughness={0.5} metalness={0.45} />
      </instancedMesh>
      <instancedMesh
        ref={beamsRef}
        args={[undefined, undefined, RACK_POSITIONS.length * 6]}
        castShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#f3741c" roughness={0.42} />
      </instancedMesh>
      <instancedMesh
        ref={decksRef}
        args={[undefined, undefined, RACK_POSITIONS.length * 3]}
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial color="#a68158" roughness={0.85} />
      </instancedMesh>
      <instancedMesh
        ref={cargoRef}
        args={[undefined, undefined, RACK_POSITIONS.length * RACK_CARGO_SLOTS.length]}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.8} />
      </instancedMesh>
    </group>
  );
}

/**
 * Instanced soft grounded contact shadows under floor machinery, racks, vehicles & workers (1 draw call!).
 */
function FloorContactShadows() {
  const shadowTex = useMemo(() => createContactShadowTexture(), []);
  const meshRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => () => shadowTex.dispose(), [shadowTex]);

  const placements = useMemo<Array<[number, number, number, number]>>(
    () => [
      // [x, z, scaleX, scaleZ]
      [-9.2, -10.4, 4.4, 2.0],
      [-3.2, -10.4, 4.4, 2.0],
      [3.2, -10.4, 4.4, 2.0],
      [9.6, -10.4, 4.4, 2.0],
      [7.2, 8.2, 4.4, 2.0],
      [11.1, 8.2, 4.4, 2.0],
      [-22.6, -2.4, 7.6, 3.4], // box truck
      [2.2, 6.2, 3.8, 2.2], // forklift
      [-8.4, -4.1, 2.3, 2.3], // robot 1
      [1.2, -4.1, 2.3, 2.3], // robot 2
      [-13.0, -6.6, 1.2, 1.2], // workers
      [-1.4, -6.8, 1.2, 1.2],
      [-2.2, 4.6, 1.2, 1.2],
      [13.4, 2.4, 1.2, 1.2],
    ],
    [],
  );

  useEffect(() => {
    const dummy = new THREE.Object3D();
    placements.forEach(([x, z, sx, sz], i) => {
      dummy.position.set(x, 0.052, z);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(sx, sz, 1);
      dummy.updateMatrix();
      meshRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (meshRef.current) meshRef.current.instanceMatrix.needsUpdate = true;
  }, [placements]);

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, placements.length]}>
      <planeGeometry args={[1, 1]} />
      <meshBasicMaterial
        map={shadowTex}
        transparent
        opacity={0.7}
        depthWrite={false}
      />
    </instancedMesh>
  );
}

/**
 * Large pearl-white wound industrial packaging film rolls on timber pallets.
 */
function FilmRollStaging({
  filmMm,
  onClick,
}: {
  filmMm: number | null;
  onClick: () => void;
}) {
  const visibleRolls =
    filmMm === null
      ? 2
      : filmMm <= 0
        ? 0
        : Math.max(1, Math.min(4, Math.ceil(filmMm / 40000)));

  const rollSlots: Array<[number, number, number]> = [
    [14.2, 0.78, -4.8],
    [16.0, 0.78, -3.7],
    [14.4, 0.78, -1.7],
    [16.1, 0.78, -0.6],
  ];

  return (
    <group
      name="film-roll-staging"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <PolyforkModel
        model="eurPallet"
        position={[15.1, 0.04, -4.2]}
        scale={[2.4, 1.3, 1.5]}
      />
      <PolyforkModel
        model="eurPallet"
        position={[15.2, 0.04, -1.1]}
        scale={[2.4, 1.3, 1.5]}
      />
      {rollSlots.slice(0, visibleRolls).map((pos, idx) => (
        <group key={`roll-${idx}`} position={pos} rotation={[0, 0.42, Math.PI / 2]}>
          <mesh castShadow receiveShadow>
            <cylinderGeometry args={[0.66, 0.66, 1.32, 20]} />
            <meshStandardMaterial color="#eff1f4" roughness={0.22} metalness={0.05} />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.22, 0.22, 1.36, 12]} />
            <meshStandardMaterial color="#8f6d4c" roughness={0.85} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/**
 * Packaging station cell positioned cleanly at x=+10.4 (~71% viewport X) with silver arch,
 * Polyfork stretch wrapper, lit amber beacon ring, stack lamp & clickable world-anchored badge.
 */
function PackagingCell({
  packingActive,
  filmAvailable,
  hasAlert,
  reducedMotion,
  showLabels,
  onInspectPackaging,
}: {
  packingActive: boolean;
  filmAvailable: boolean;
  hasAlert: boolean;
  reducedMotion: boolean;
  showLabels: boolean;
  onInspectPackaging: () => void;
}) {
  const ringTex = useMemo(() => createBeaconRingTexture(), []);
  const ringRef = useRef<THREE.Mesh>(null);
  const spindleRef = useRef<THREE.Mesh>(null);

  useEffect(() => () => ringTex.dispose(), [ringTex]);

  const beaconColor = !filmAvailable
    ? "#ef5252"
    : hasAlert
      ? "#ffb629"
      : "#52e7cb";

  useFrame((state, delta) => {
    const t = state.clock.elapsedTime;
    if (ringRef.current && !reducedMotion) {
      const pulse = 1 + Math.sin(t * 2.8) * 0.055;
      ringRef.current.scale.set(pulse, pulse, 1);
    }
    if (spindleRef.current && packingActive && filmAvailable) {
      spindleRef.current.rotation.z += Math.min(delta, 0.05) * 2.4;
    }
  });

  return (
    <group
      name="packaging-station"
      position={[10.4, 0.04, -0.6]}
      onClick={(e) => {
        e.stopPropagation();
        onInspectPackaging();
      }}
    >
      {/* Glowing amber floor beacon halo */}
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]}>
        <planeGeometry args={[5.5, 5.5]} />
        <meshBasicMaterial
          map={ringTex}
          color={beaconColor}
          transparent
          opacity={hasAlert ? 0.96 : 0.62}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.036, 0]}>
        <ringGeometry args={[2.04, 2.2, 42]} />
        <meshBasicMaterial
          color={beaconColor}
          transparent
          opacity={hasAlert ? 0.94 : 0.5}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Open aluminum wrapping arch gantry */}
      {[
        [-1.35, 1.55, -1.15],
        [-1.35, 1.55, 1.15],
        [1.35, 1.55, -1.15],
        [1.35, 1.55, 1.15],
      ].map(([x, y, z], i) => (
        <mesh key={`post-${i}`} position={[x, y, z]} castShadow receiveShadow>
          <boxGeometry args={[0.14, 3.1, 0.14]} />
          <meshStandardMaterial color="#cfd5df" roughness={0.32} metalness={0.72} />
        </mesh>
      ))}
      <mesh position={[0, 3.08, -1.15]} castShadow>
        <boxGeometry args={[2.84, 0.14, 0.14]} />
        <meshStandardMaterial color="#cfd5df" roughness={0.32} metalness={0.72} />
      </mesh>
      <mesh position={[0, 3.08, 1.15]} castShadow>
        <boxGeometry args={[2.84, 0.14, 0.14]} />
        <meshStandardMaterial color="#cfd5df" roughness={0.32} metalness={0.72} />
      </mesh>
      <mesh position={[-1.35, 3.08, 0]} castShadow>
        <boxGeometry args={[0.14, 0.14, 2.4]} />
        <meshStandardMaterial color="#cfd5df" roughness={0.32} metalness={0.72} />
      </mesh>
      <mesh position={[1.35, 3.08, 0]} castShadow>
        <boxGeometry args={[0.14, 0.14, 2.4]} />
        <meshStandardMaterial color="#cfd5df" roughness={0.32} metalness={0.72} />
      </mesh>
      {/* Top white film feed spindle */}
      <mesh
        ref={spindleRef}
        position={[0, 3.42, 0]}
        rotation={[Math.PI / 2, 0, 0]}
        castShadow
      >
        <cylinderGeometry args={[0.34, 0.34, 1.45, 18]} />
        <meshStandardMaterial color="#f2f4f7" roughness={0.22} />
      </mesh>
      <mesh position={[0.1, 0.82, 1.18]} castShadow receiveShadow>
        <boxGeometry args={[1.1, 1.56, 0.42]} />
        <meshStandardMaterial color="#d4d8df" roughness={0.45} metalness={0.3} />
      </mesh>
      <mesh position={[0.1, 1.25, 1.42]}>
        <cylinderGeometry args={[0.09, 0.09, 0.08, 10]} />
        <meshStandardMaterial color="#ff7900" roughness={0.3} />
      </mesh>

      {/* Polyfork Pallet Stretch Wrapper integrated inside cell */}
      <PolyforkModel
        model="stretchWrapper"
        position={[0.35, 0, -0.1]}
        rotation={[0, -Math.PI / 2, 0]}
        scale={0.85}
        animate={packingActive && filmAvailable}
        animationSpeed={1}
      />

      {/* Lit status stack beacon lamp atop gantry */}
      <group position={[1.35, 3.55, -1.15]}>
        <mesh>
          <cylinderGeometry args={[0.06, 0.06, 0.85, 8]} />
          <meshStandardMaterial color="#2a2e36" metalness={0.6} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.56, 0]}>
          <cylinderGeometry args={[0.18, 0.18, 0.34, 14]} />
          <meshStandardMaterial
            color={beaconColor}
            emissive={beaconColor}
            emissiveIntensity={2.1}
            roughness={0.18}
          />
        </mesh>
      </group>

      {/* Luminous yellow angled leader line pointing up to the Packaging badge */}
      {showLabels && (
        <group>
          <mesh position={[-0.7, 0.55, 1.2]}>
            <sphereGeometry args={[0.16, 10, 10]} />
            <meshBasicMaterial color={beaconColor} />
          </mesh>
          <mesh position={[0.15, 3.25, 0.55]} rotation={[0.1, 0, -0.28]}>
            <cylinderGeometry args={[0.048, 0.048, 5.7, 8]} />
            <meshBasicMaterial color={beaconColor} />
          </mesh>
          <Html
            position={[1.05, 6.1, 0.25]}
            center
            zIndexRange={[15, 0]}
            style={{ pointerEvents: "auto" }}
          >
            <button
              type="button"
              className="forge-beacon-btn"
              data-testid="packaging-beacon"
              aria-label="Inspect Packaging station — Packaging film low"
              onClick={(ev) => {
                ev.stopPropagation();
                onInspectPackaging();
              }}
            >
              <AlertTriangle size={18} className="forge-beacon-icon" />
              <span>Packaging</span>
            </button>
          </Html>
        </group>
      )}
    </group>
  );
}

/**
 * Full living factory interior & vehicles combining Polyfork GLBs and precision procedural assemblies.
 * Strictly halts assembly and packaging motion from live snapshot shortages and renders WIP buildup.
 */
export function FactoryMechanics({
  snapshot,
  isAnimating,
  speedMultiplier,
  reducedMotion,
  showLabels,
  selectedStation,
  onSelectStation,
  onHoverStation,
  onInspectPackaging,
}: FactoryMechanicsProps) {
  const filmStock = stock(snapshot, "film");
  const filmMm = filmStock.available;
  const wipCount = waiting(snapshot);
  const hasFilmAlert =
    filmStock.available === null ||
    (filmStock.shortage !== null && filmStock.shortage > 0);

  // Stop assembly arms if any assembly input is short/unverified; stop packing if film is exhausted
  const assemblyCanRun = hasAssemblyInputs(snapshot);
  const packingCanRun = hasPackingFilm(snapshot);
  const assemblyRunning = isAnimating && !reducedMotion && assemblyCanRun;
  const packingRunning = isAnimating && !reducedMotion && packingCanRun;
  const lineRunning = assemblyRunning && packingRunning;

  const focusMaterial = resolvePrimaryFocusMaterial(snapshot);
  const focusStation = MATERIAL_TO_STATION[focusMaterial];
  const isPackagingPrimary = focusStation === "packaging";

  // 3 spread-out hero TORRENT P100 pumps in opening state; expands up to 10 queued pumps as WIP builds
  const visiblePumpCount = Math.min(10, Math.max(3, 3 + wipCount));
  const overflowWip = Math.max(0, wipCount - 7);
  const pumpGroupRefs = useRef<Array<THREE.Group | null>>([]);
  const rollersInstancedRef = useRef<THREE.InstancedMesh>(null);
  const stanchionsInstancedRef = useRef<THREE.InstancedMesh>(null);
  const rollerAngleRef = useRef(0);
  const rollerDummy = useMemo(() => new THREE.Object3D(), []);
  const beltPhaseRef = useRef(0);
  const beltVelocityRef = useRef(0);
  const slatsInstancedRef = useRef<THREE.InstancedMesh>(null);
  const slatCount = 14;

  const amrRef = useRef<THREE.Group>(null);
  const amrPhaseRef = useRef(0);

  const rollerXs = useMemo(
    () => Array.from({ length: 28 }, (_, i) => -10.2 + i * 0.68),
    [],
  );

  useEffect(() => {
    const inst = rollersInstancedRef.current;
    if (inst) {
      rollerXs.forEach((rx, idx) => {
        rollerDummy.position.set(rx, 0.95, 0);
        rollerDummy.rotation.set(Math.PI / 2, 0, 0);
        rollerDummy.scale.set(1, 1, 1);
        rollerDummy.updateMatrix();
        inst.setMatrixAt(idx, rollerDummy.matrix);
      });
      inst.instanceMatrix.needsUpdate = true;
    }

    const slats = slatsInstancedRef.current;
    if (slats) {
      for (let i = 0; i < slatCount; i++) {
        const u = i / slatCount;
        const sx = -10.1 + u * 18.4;
        rollerDummy.position.set(sx, 0.99, 0);
        rollerDummy.rotation.set(0, 0, 0);
        rollerDummy.scale.set(0.14, 0.025, 1.38);
        rollerDummy.updateMatrix();
        slats.setMatrixAt(i, rollerDummy.matrix);
      }
      slats.instanceMatrix.needsUpdate = true;
    }

    const legs = stanchionsInstancedRef.current;
    if (legs) {
      let lIdx = 0;
      for (const lx of [-10.0, -6.2, -2.4, 1.4, 5.2, 8.4]) {
        for (const lz of [-0.78, 0.78]) {
          rollerDummy.position.set(lx, 0.44, lz);
          rollerDummy.rotation.set(0, 0, 0);
          rollerDummy.scale.set(0.14, 0.88, 0.14);
          rollerDummy.updateMatrix();
          legs.setMatrixAt(lIdx++, rollerDummy.matrix);
        }
      }
      legs.instanceMatrix.needsUpdate = true;
    }
  }, [rollerXs, rollerDummy]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const conveyorSpan = 16.4;
    const rollerRadius = 0.075;
    const targetVelocity =
      lineRunning && wipCount === 0
        ? 1.15 * Math.sqrt(speedMultiplier)
        : 0;

    // Smooth industrial motor inertia ramp (accelerates & decelerates cleanly without snapping)
    const accelRate = targetVelocity > beltVelocityRef.current ? 4.2 : 6.0;
    beltVelocityRef.current +=
      (targetVelocity - beltVelocityRef.current) * Math.min(1, dt * accelRate);
    if (Math.abs(beltVelocityRef.current) < 0.002 && targetVelocity === 0) {
      beltVelocityRef.current = 0;
    }

    const v = beltVelocityRef.current;
    if (v > 0) {
      beltPhaseRef.current = (beltPhaseRef.current + (v * dt) / conveyorSpan) % 1;
      // Exact no-slip rolling angular velocity: omega = v / r around cylinder's own axle (local Y after Rx(PI/2))
      rollerAngleRef.current -= (v / rollerRadius) * dt;
    }

    // Position pumps smoothly along the conveyor (continuous West -> East flow when running; neat WIP queue when blocked)
    if (wipCount === 0 && visiblePumpCount <= 3) {
      for (let i = 0; i < visiblePumpCount; i++) {
        const g = pumpGroupRefs.current[i];
        if (!g) continue;
        // Offset initial positions (-7.4, -0.9, +5.6) smoothly wrapped across [-9.0, +7.4]
        const baseU = (i + 0.1) / visiblePumpCount;
        const u = (baseU + beltPhaseRef.current) % 1;
        const x = -9.0 + u * conveyorSpan;
        // Smooth entry/exit scale fade at west load-in and east packaging wrapper
        const edgeFade =
          u < 0.06
            ? 0.2 + (u / 0.06) * 0.8
            : u > 0.94
              ? 0.2 + ((1 - u) / 0.06) * 0.8
              : 1;
        g.position.x = x;
        g.scale.setScalar(edgeFade);
      }
    } else {
      const queueSpan = Math.min(15.6, Math.max(4.0, (visiblePumpCount - 1) * 1.72));
      const queueEndX = 7.2;
      const queueStartX = queueEndX - queueSpan;
      const stepX =
        visiblePumpCount <= 1 ? 0 : queueSpan / (visiblePumpCount - 1);
      for (let i = 0; i < visiblePumpCount; i++) {
        const g = pumpGroupRefs.current[i];
        if (!g) continue;
        g.position.x = queueStartX + i * stepX;
        g.scale.setScalar(1);
      }
    }

    // Spin instanced conveyor rollers cleanly IN PLACE around their own axle (local Y after Rx(PI/2))
    if (v > 0 && rollersInstancedRef.current) {
      rollerXs.forEach((rx, idx) => {
        rollerDummy.position.set(rx, 0.95, 0);
        rollerDummy.rotation.set(Math.PI / 2, rollerAngleRef.current, 0);
        rollerDummy.scale.set(1, 1, 1);
        rollerDummy.updateMatrix();
        rollersInstancedRef.current!.setMatrixAt(idx, rollerDummy.matrix);
      });
      rollersInstancedRef.current.instanceMatrix.needsUpdate = true;
    }

    // Glide subtle belt-tracker slats continuously from West -> East in lockstep with pumps & rollers
    if (v > 0 && slatsInstancedRef.current) {
      const slatSpan = 18.4;
      const slatOffset = (beltPhaseRef.current * (conveyorSpan / slatSpan)) % 1;
      for (let i = 0; i < slatCount; i++) {
        const u = (i / slatCount + slatOffset) % 1;
        const sx = -10.1 + u * slatSpan;
        rollerDummy.position.set(sx, 0.99, 0);
        rollerDummy.rotation.set(0, 0, 0);
        rollerDummy.scale.set(0.14, 0.025, 1.38);
        rollerDummy.updateMatrix();
        slatsInstancedRef.current.setMatrixAt(i, rollerDummy.matrix);
      }
      slatsInstancedRef.current.instanceMatrix.needsUpdate = true;
    }

    if (amrRef.current && isAnimating && !reducedMotion) {
      amrPhaseRef.current += dt * 0.35;
      amrRef.current.position.x = -5.5 + Math.sin(amrPhaseRef.current) * 4.5;
    }
  });

  return (
    <group name="factory-mechanics">
      {/* ── MAIN ROLLER CONVEYOR LINE (x: -10.8 .. +8.8, z = -0.6) ── */}
      <group
        name="main-conveyor"
        position={[0, 0.04, -0.6]}
        onPointerOver={() => onHoverStation?.("conveyor")}
        onPointerOut={() => onHoverStation?.(null)}
        onClick={(e) => {
          e.stopPropagation();
          onSelectStation("conveyor");
        }}
      >
        <PolyforkModel
          model="conveyor"
          position={[-0.9, 0, 0]}
          scale={[9.4, 1.0, 2.25]}
          animate={false}
        />
        {[-0.84, 0.84].map((rz) => (
          <mesh key={rz} position={[-0.9, 0.92, rz]} castShadow receiveShadow>
            <boxGeometry args={[19.6, 0.22, 0.14]} />
            <meshStandardMaterial color="#adb4c0" roughness={0.34} metalness={0.74} />
          </mesh>
        ))}
        <instancedMesh
          ref={rollersInstancedRef}
          args={[undefined, undefined, rollerXs.length]}
        >
          <cylinderGeometry args={[0.075, 0.075, 1.56, 8]} />
          <meshStandardMaterial color="#cfd6e2" roughness={0.28} metalness={0.82} />
        </instancedMesh>
        {/* Synchronized moving conveyor tracker bars gliding smoothly inside the rails */}
        <instancedMesh
          ref={slatsInstancedRef}
          args={[undefined, undefined, slatCount]}
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#475569" roughness={0.42} metalness={0.55} />
        </instancedMesh>
        <instancedMesh
          ref={stanchionsInstancedRef}
          args={[undefined, undefined, 12]}
          castShadow
        >
          <boxGeometry args={[1, 1, 1]} />
          <meshStandardMaterial color="#e6b622" roughness={0.45} />
        </instancedMesh>

        {/* West-end PLC Control Cabinet & yellow safety guardrail */}
        <mesh position={[-11.8, 1.18, -0.25]} castShadow receiveShadow>
          <boxGeometry args={[1.38, 2.36, 1.12]} />
          <meshStandardMaterial color="#d7dae0" roughness={0.5} metalness={0.2} />
        </mesh>
        <mesh position={[-11.8, 1.5, 0.34]}>
          <boxGeometry args={[0.74, 0.5, 0.06]} />
          <meshStandardMaterial color="#273242" roughness={0.3} />
        </mesh>
        <mesh position={[-10.8, 0.95, 1.25]} castShadow>
          <boxGeometry args={[1.5, 0.08, 0.08]} />
          <meshStandardMaterial color="#eab922" roughness={0.45} />
        </mesh>

        {/* ── HERO TORRENT P100 ORANGE PUMPS (+20% scale, spread cleanly!) ── */}
        {Array.from({ length: visiblePumpCount }, (_, idx) => (
          <group
            key={`pump-${idx}`}
            ref={(el) => {
              pumpGroupRefs.current[idx] = el;
            }}
            position={[-7.4 + idx * 6.5, 1.04, 0]}
          >
            <TorrentPump
              scale={2.42}
              onPartClick={() => onSelectStation("conveyor")}
            />
          </group>
        ))}

        {/* WIP Queue counter chip whenever assembled units await packaging */}
        {wipCount > 0 && showLabels && (
          <Html position={[3.8, 3.2, 0]} center>
            <span className="forge-zone-chip" data-testid="wip-counter-badge">
              {wipCount} WIP waiting{overflowWip > 0 ? ` (+${overflowWip} overflow)` : ""}
            </span>
          </Html>
        )}
      </group>

      {/* ── DUAL ELEVATED 6-AXIS ORANGE ROBOTIC ARMS (clearly above conveyor) ─ */}
      <AssemblyRobotArm
        position={[-8.6, 0.04, -4.1]}
        rotationY={-Math.PI / 2}
        phaseOffset={0.4}
        active={assemblyRunning}
        speedMultiplier={speedMultiplier}
        onClick={() => onSelectStation("assembly")}
      />
      <AssemblyRobotArm
        position={[1.0, 0.04, -4.1]}
        rotationY={-Math.PI / 2}
        phaseOffset={2.2}
        active={assemblyRunning}
        speedMultiplier={speedMultiplier}
        onClick={() => onSelectStation("assembly")}
      />

      {/* ── PACKAGING STATION & AMBER BEACON (~71% viewport X) ───── */}
      <PackagingCell
        packingActive={packingRunning}
        filmAvailable={packingCanRun}
        hasAlert={hasFilmAlert}
        reducedMotion={reducedMotion}
        showLabels={showLabels && (isPackagingPrimary || hasFilmAlert)}
        onInspectPackaging={onInspectPackaging}
      />

      {/* Dynamic scenario alert pin when focus station isn't Packaging (e.g. bearing, steel, gasket, paint) */}
      {showLabels && !isPackagingPrimary && (
        <group
          position={[
            STATIONS[focusStation].worldPos[0],
            STATIONS[focusStation].worldPos[1],
            STATIONS[focusStation].worldPos[2],
          ]}
        >
          <mesh position={[0, 2.2, 0]}>
            <cylinderGeometry args={[0.045, 0.045, 3.8, 8]} />
            <meshBasicMaterial color={focusMaterial === "gasket" ? "#52e7cb" : "#ffb629"} />
          </mesh>
          <mesh position={[0, 0.3, 0]}>
            <sphereGeometry args={[0.18, 10, 10]} />
            <meshBasicMaterial color={focusMaterial === "gasket" ? "#52e7cb" : "#ffb629"} />
          </mesh>
          <Html
            position={[0, 4.4, 0]}
            center
            zIndexRange={[16, 0]}
            style={{ pointerEvents: "auto" }}
          >
            <button
              type="button"
              className="forge-beacon-btn"
              data-testid="scenario-station-beacon"
              aria-label={`Inspect ${STATIONS[focusStation].label} for ${bom[focusMaterial].name}`}
              title={`Open ${bom[focusMaterial].name} component inspection`}
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectStation(focusStation);
              }}
            >
              <AlertTriangle
                size={18}
                className="forge-beacon-icon"
                style={{
                  color: focusMaterial === "gasket" ? "#52e7cb" : "#ffb629",
                }}
              />
              <span>{bom[focusMaterial].name}</span>
            </button>
          </Html>
        </group>
      )}

      {/* ── INDUSTRIAL PACKAGING FILM ROLLS ON PALLETS ───────────── */}
      <FilmRollStaging
        filmMm={filmMm}
        onClick={() => onSelectStation("film-storage")}
      />

      {/* ── INSTANCED PALLET RACKING + POLYFORK EAST STAGING BAY ─── */}
      <InstancedPalletRacks onClick={() => onSelectStation("racking")} />
      <group position={[15.1, 0.04, -10.2]}>
        <PolyforkModel model="rackingBay" scale={[1.15, 1.55, 1.05]} />
        <mesh position={[-0.7, 0.65, 0]} castShadow>
          <boxGeometry args={[0.95, 0.8, 0.85]} />
          <meshStandardMaterial color="#c9a072" roughness={0.82} />
        </mesh>
        <mesh position={[0.65, 1.95, 0]} castShadow>
          <boxGeometry args={[1.0, 0.85, 0.85]} />
          <meshStandardMaterial color="#be9467" roughness={0.82} />
        </mesh>
      </group>

      {/* ── QUALITY WORKBENCH (Polyfork packing-bench) ───────────── */}
      <group
        position={[-14.2, 0.04, -8.2]}
        onClick={(e) => {
          e.stopPropagation();
          onSelectStation("workbench");
        }}
      >
        <PolyforkModel model="packingBench" rotation={[0, 0.05, 0]} scale={1.35} />
        <mesh position={[0.9, 1.68, -0.3]}>
          <sphereGeometry args={[0.14, 10, 10]} />
          <meshStandardMaterial
            color="#ffb629"
            emissive="#ffb629"
            emissiveIntensity={1.6}
          />
        </mesh>
      </group>

      <mesh position={[6.5, 1.25, -10.9]} castShadow receiveShadow>
        <boxGeometry args={[1.5, 2.5, 0.9]} />
        <meshStandardMaterial color="#cfd3da" roughness={0.55} />
      </mesh>
      <mesh position={[-6.2, 0.8, -10.8]} castShadow receiveShadow>
        <boxGeometry args={[1.1, 1.6, 0.8]} />
        <meshStandardMaterial color="#c9ced6" roughness={0.55} />
      </mesh>

      {/* ── LOADING DOCK HARDWARE (Polyfork dock face + traffic light) ─ */}
      <PolyforkModel
        model="dockFace"
        position={[-17.8, 0.04, -2.4]}
        rotation={[0, Math.PI / 2, 0]}
        scale={1.0}
      />
      <PolyforkModel
        model="dockLight"
        position={[-18.6, 3.2, 1.4]}
        rotation={[0, -Math.PI / 2, 0]}
        scale={2.2}
      />
      <mesh position={[-18.75, 3.55, 1.4]}>
        <sphereGeometry args={[0.15, 10, 10]} />
        <meshStandardMaterial
          color={snapshot.run.stopped ? "#ef5252" : "#52e7cb"}
          emissive={snapshot.run.stopped ? "#ef5252" : "#52e7cb"}
          emissiveIntensity={1.8}
        />
      </mesh>

      {/* ── VEHICLES & FLOOR CREW ────────────────────────────────── */}
      <OrangeBoxTruck
        position={[-22.6, 0.02, -2.4]}
        onClick={() => onSelectStation("dock")}
      />
      <YellowForklift
        basePos={[2.2, 0.04, 6.2]}
        active={isAnimating && !reducedMotion}
        speedMultiplier={speedMultiplier}
        onClick={() => onSelectStation("forklift")}
      />
      <PolyforkModel
        model="reachTruck"
        position={[-14.6, 0.04, 5.4]}
        rotation={[0, Math.PI / 2, 0]}
        scale={0.85}
      />
      <group ref={amrRef} position={[-5.5, 0.04, -6.4]}>
        <PolyforkModel model="amr" scale={1.25} />
      </group>

      <InstancedWorkers />

      {/* Grounded Contact Shadows */}
      <FloorContactShadows />

      {selectedStation && selectedStation !== "packaging" && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[
            STATIONS[selectedStation].worldPos[0],
            0.09,
            STATIONS[selectedStation].worldPos[2],
          ]}
        >
          <ringGeometry args={[1.6, 1.9, 32]} />
          <meshBasicMaterial
            color="#52e7cb"
            transparent
            opacity={0.85}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  );
}
