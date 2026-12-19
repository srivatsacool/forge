import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import {
  createContactShadowTexture,
  createForgeWallSignTexture,
  createGrassTexture,
  createHazardStripeTexture,
} from "./materials";
import {
  createWarmAsphaltTexture,
  createWarmFactoryFloorTexture,
  createWarmWallTexture,
  createWarmWindowTexture,
  detailBox,
  detailCyl,
  mergeColoredParts,
  type ColoredGeometryPart,
} from "./FactoryDetail";

interface FactoryArchitectureProps {
  showRoof: boolean;
  showAisles: boolean;
  onSelectDock?: () => void;
}

interface TreePlacement {
  pos: [number, number, number];
  scale: number;
  tallness: number;
  colorIdx: number;
  rotY: number;
}

const TREE_PLACEMENTS: TreePlacement[] = [
  // Dense back-left perimeter grove (eliminates stark empty green field at top-left!)
  { pos: [-34.5, 0, -24.5], scale: 1.85, tallness: 1.12, colorIdx: 2, rotY: 0.3 },
  { pos: [-30.0, 0, -26.8], scale: 1.72, tallness: 1.04, colorIdx: 1, rotY: 1.2 },
  { pos: [-25.0, 0, -28.0], scale: 1.95, tallness: 1.15, colorIdx: 0, rotY: 2.1 },
  { pos: [-19.4, 0, -29.2], scale: 1.65, tallness: 1.0, colorIdx: 3, rotY: 0.8 },
  { pos: [-13.2, 0, -29.5], scale: 1.82, tallness: 1.08, colorIdx: 2, rotY: 1.9 },
  { pos: [-36.2, 0, -18.5], scale: 1.6, tallness: 1.06, colorIdx: 0, rotY: 2.6 },
  { pos: [-31.8, 0, -20.2], scale: 1.48, tallness: 0.96, colorIdx: 3, rotY: 0.6 },
  { pos: [-29.2, 0, -14.2], scale: 1.55, tallness: 1.08, colorIdx: 0, rotY: 0.4 },
  { pos: [-25.5, 0, -18.0], scale: 1.85, tallness: 1.15, colorIdx: 1, rotY: 1.1 },
  { pos: [-20.8, 0, -21.8], scale: 1.5, tallness: 0.95, colorIdx: 2, rotY: 2.3 },
  { pos: [-15.2, 0, -23.6], scale: 1.72, tallness: 1.12, colorIdx: 3, rotY: 0.9 },
  { pos: [-8.8, 0, -25.2], scale: 1.62, tallness: 1.0, colorIdx: 1, rotY: 1.7 },
  { pos: [-30.4, 0, -7.8], scale: 1.42, tallness: 1.1, colorIdx: 2, rotY: 2.8 },
  { pos: [-26.4, 0, -5.8], scale: 1.18, tallness: 0.9, colorIdx: 1, rotY: 0.2 },
  { pos: [-35.8, 0, -10.4], scale: 1.7, tallness: 1.08, colorIdx: 1, rotY: 1.4 },
  // Back-right treeline framing diagonal highway
  { pos: [-3.0, 0, -27.2], scale: 1.68, tallness: 1.04, colorIdx: 0, rotY: 0.7 },
  { pos: [1.2, 0, -24.5], scale: 1.75, tallness: 1.05, colorIdx: 2, rotY: 0.5 },
  { pos: [7.8, 0, -25.0], scale: 1.65, tallness: 1.18, colorIdx: 0, rotY: 1.4 },
  { pos: [14.2, 0, -23.2], scale: 1.9, tallness: 1.08, colorIdx: 1, rotY: 2.1 },
  { pos: [20.4, 0, -19.8], scale: 1.82, tallness: 1.15, colorIdx: 3, rotY: 0.7 },
  { pos: [24.2, 0, -14.2], scale: 1.6, tallness: 0.96, colorIdx: 2, rotY: 1.9 },
  { pos: [27.0, 0, -7.4], scale: 1.55, tallness: 1.05, colorIdx: 1, rotY: 2.6 },
  { pos: [24.6, 0, -0.8], scale: 1.48, tallness: 0.95, colorIdx: 0, rotY: 0.9 },
  { pos: [28.6, 0, -18.6], scale: 1.75, tallness: 1.06, colorIdx: 0, rotY: 1.1 },
  // Front-right lawn island
  { pos: [17.4, 0, 17.6], scale: 1.72, tallness: 1.1, colorIdx: 0, rotY: 0.8 },
  { pos: [21.8, 0, 14.0], scale: 1.92, tallness: 1.16, colorIdx: 1, rotY: 1.5 },
  { pos: [25.6, 0, 9.8], scale: 1.68, tallness: 1.0, colorIdx: 2, rotY: 2.4 },
  { pos: [23.8, 0, 19.8], scale: 1.48, tallness: 0.92, colorIdx: 3, rotY: 0.3 },
  { pos: [13.2, 0, 21.0], scale: 1.52, tallness: 1.04, colorIdx: 1, rotY: 1.8 },
  // Front-left bottom edge trees
  { pos: [-16.6, 0, 22.8], scale: 1.68, tallness: 1.06, colorIdx: 1, rotY: 0.6 },
  { pos: [-11.4, 0, 24.4], scale: 1.45, tallness: 0.95, colorIdx: 0, rotY: 2.0 },
  { pos: [-28.0, 0, 14.4], scale: 1.5, tallness: 1.12, colorIdx: 2, rotY: 1.2 },
  { pos: [-32.4, 0, 5.2], scale: 1.64, tallness: 1.02, colorIdx: 3, rotY: 0.9 },
];

const BUSH_PLACEMENTS: Array<{ pos: [number, number, number]; scale: number; colorIdx: number }> = [
  // Upper-left meadow shrubs
  { pos: [-28.0, 0.14, -22.2], scale: 0.95, colorIdx: 0 },
  { pos: [-23.4, 0.14, -24.4], scale: 0.85, colorIdx: 2 },
  { pos: [-17.8, 0.14, -25.8], scale: 0.92, colorIdx: 1 },
  { pos: [-12.0, 0.14, -24.8], scale: 0.78, colorIdx: 3 },
  { pos: [-32.2, 0.14, -14.8], scale: 0.86, colorIdx: 2 },
  { pos: [-27.6, 0.14, -11.2], scale: 0.74, colorIdx: 0 },
  { pos: [-6.4, 0.14, -23.6], scale: 0.8, colorIdx: 1 },
  // Planter island shrubs beside dock & front sidewalk
  { pos: [-21.6, 0.22, -6.4], scale: 0.95, colorIdx: 0 },
  { pos: [-20.4, 0.22, -4.6], scale: 0.72, colorIdx: 2 },
  { pos: [-21.1, 0.22, -7.8], scale: 0.64, colorIdx: 1 },
  { pos: [-11.2, 0.22, 15.1], scale: 0.92, colorIdx: 0 },
  { pos: [-9.2, 0.22, 15.8], scale: 0.76, colorIdx: 1 },
  { pos: [-7.0, 0.22, 15.2], scale: 0.68, colorIdx: 2 },
  { pos: [-4.8, 0.22, 16.0], scale: 0.98, colorIdx: 0 },
  { pos: [-2.6, 0.22, 15.4], scale: 0.82, colorIdx: 3 },
  { pos: [-0.4, 0.22, 15.9], scale: 0.66, colorIdx: 1 },
  // Front-right lawn island shrubs
  { pos: [14.6, 0.22, 16.2], scale: 0.84, colorIdx: 0 },
  { pos: [16.4, 0.22, 19.0], scale: 0.72, colorIdx: 1 },
  { pos: [19.4, 0.22, 14.4], scale: 0.88, colorIdx: 2 },
  { pos: [22.5, 0.22, 17.0], scale: 0.66, colorIdx: 3 },
];

const TREE_GREENS = ["#79a028", "#97ba3c", "#5b7c1e", "#84aa32"];

/**
 * Instanced multi-canopy low-poly faceted trees, bushes & grounded contact shadows (4 draw calls total).
 */
function FacetedLandscape({ shadowTex }: { shadowTex: THREE.CanvasTexture }) {
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const canopyRef = useRef<THREE.InstancedMesh>(null);
  const bushRef = useRef<THREE.InstancedMesh>(null);
  const treeShadowRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    TREE_PLACEMENTS.forEach((t, i) => {
      dummy.position.set(t.pos[0], t.scale * t.tallness * 0.95, t.pos[2]);
      dummy.rotation.set(0, t.rotY, 0);
      dummy.scale.set(t.scale * 0.27, t.scale * t.tallness * 1.9, t.scale * 0.27);
      dummy.updateMatrix();
      trunkRef.current?.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.pos[0], t.scale * t.tallness * 2.38, t.pos[2]);
      dummy.rotation.set(0.15, t.rotY, 0.1);
      dummy.scale.set(t.scale * 1.48, t.scale * 1.38, t.scale * 1.44);
      dummy.updateMatrix();
      canopyRef.current?.setMatrixAt(i * 2, dummy.matrix);
      color.set(TREE_GREENS[t.colorIdx % TREE_GREENS.length]);
      canopyRef.current?.setColorAt(i * 2, color);

      dummy.position.set(
        t.pos[0] + Math.cos(t.rotY) * 0.32 * t.scale,
        t.scale * t.tallness * 3.18,
        t.pos[2] + Math.sin(t.rotY) * 0.28 * t.scale,
      );
      dummy.rotation.set(-0.2, t.rotY + 1.1, 0.18);
      dummy.scale.set(t.scale * 0.98, t.scale * 1.05, t.scale * 0.96);
      dummy.updateMatrix();
      canopyRef.current?.setMatrixAt(i * 2 + 1, dummy.matrix);
      color.set(TREE_GREENS[(t.colorIdx + 1) % TREE_GREENS.length]);
      canopyRef.current?.setColorAt(i * 2 + 1, color);

      dummy.position.set(t.pos[0] + 0.35, -0.105, t.pos[2] + 0.35);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(t.scale * 3.25, t.scale * 3.25, 1);
      dummy.updateMatrix();
      treeShadowRef.current?.setMatrixAt(i, dummy.matrix);
    });

    if (trunkRef.current) trunkRef.current.instanceMatrix.needsUpdate = true;
    if (canopyRef.current) {
      canopyRef.current.instanceMatrix.needsUpdate = true;
      if (canopyRef.current.instanceColor) canopyRef.current.instanceColor.needsUpdate = true;
    }
    if (treeShadowRef.current) treeShadowRef.current.instanceMatrix.needsUpdate = true;

    BUSH_PLACEMENTS.forEach((b, i) => {
      dummy.position.set(b.pos[0], b.pos[1] + b.scale * 0.36, b.pos[2]);
      dummy.rotation.set(0.2, i * 0.9, 0.1);
      dummy.scale.set(b.scale * 1.18, b.scale * 0.68, b.scale * 1.04);
      dummy.updateMatrix();
      bushRef.current?.setMatrixAt(i, dummy.matrix);
      color.set(TREE_GREENS[b.colorIdx % TREE_GREENS.length]);
      bushRef.current?.setColorAt(i, color);
    });
    if (bushRef.current) {
      bushRef.current.instanceMatrix.needsUpdate = true;
      if (bushRef.current.instanceColor) bushRef.current.instanceColor.needsUpdate = true;
    }
  }, []);

  return (
    <group name="landscape-trees">
      <instancedMesh
        ref={trunkRef}
        args={[undefined, undefined, TREE_PLACEMENTS.length]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[0.42, 0.68, 1, 6]} />
        <meshStandardMaterial color="#5c4028" roughness={0.92} />
      </instancedMesh>
      <instancedMesh
        ref={canopyRef}
        args={[undefined, undefined, TREE_PLACEMENTS.length * 2]}
        castShadow
        receiveShadow
      >
        <icosahedronGeometry args={[1, 0]} />
        <meshStandardMaterial roughness={0.76} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={bushRef}
        args={[undefined, undefined, BUSH_PLACEMENTS.length]}
        castShadow
        receiveShadow
      >
        <dodecahedronGeometry args={[1, 0]} />
        <meshStandardMaterial roughness={0.82} flatShading />
      </instancedMesh>
      <instancedMesh
        ref={treeShadowRef}
        args={[undefined, undefined, TREE_PLACEMENTS.length]}
      >
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial
          map={shadowTex}
          transparent
          opacity={0.72}
          depthWrite={false}
        />
      </instancedMesh>
    </group>
  );
}

/**
 * Textured reflective clerestory & facade windows (eliminates black cutout windows!).
 * All 11 windows rendered in just 1 instanced draw call using our mullioned sky-sheen CanvasTexture.
 */
function TexturedFactoryWindows({ windowTex }: { windowTex: THREE.CanvasTexture }) {
  const glassRef = useRef<THREE.InstancedMesh>(null);

  useEffect(() => {
    const dummy = new THREE.Object3D();
    const windows: Array<{ pos: [number, number, number]; scale: [number, number, number] }> = [
      ...[-12, -6, 0, 6, 12].map((wx) => ({
        pos: [wx, 6.1, -11.86] as [number, number, number],
        scale: [4.7, 1.24, 0.14] as [number, number, number],
      })),
      { pos: [-18.48, 4.15, -8.5], scale: [0.14, 1.22, 5.7] },
      { pos: [-18.48, 2.75, 9.8], scale: [0.14, 1.28, 3.8] },
      { pos: [17.86, 6.1, -8.4], scale: [0.14, 1.24, 4.3] },
      { pos: [17.86, 6.1, -3.0], scale: [0.14, 1.24, 4.3] },
      { pos: [17.86, 2.75, 5.8], scale: [0.14, 1.66, 5.1] },
      { pos: [15.0, 2.75, 12.46], scale: [4.3, 1.8, 0.14] },
    ];
    windows.forEach((w, i) => {
      dummy.position.set(...w.pos);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(...w.scale);
      dummy.updateMatrix();
      glassRef.current?.setMatrixAt(i, dummy.matrix);
    });
    if (glassRef.current) glassRef.current.instanceMatrix.needsUpdate = true;
  }, []);

  return (
    <instancedMesh ref={glassRef} args={[undefined, undefined, 11]}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial
        map={windowTex}
        roughness={0.22}
        metalness={0.28}
      />
    </instancedMesh>
  );
}

/**
 * Build batched static architecture geometries (collapses ~65 draw calls into 4 draw calls!).
 */
function buildStaticShellBatch() {
  const parts: ColoredGeometryPart[] = [];

  // North back wall + orange fascia + conduit + cable tray + pilasters + exhaust fans
  parts.push(detailBox(37.0, 0.62, 0.72, 0, 8.35, -12.15, "#ff7900"));
  parts.push(detailCyl(0.11, 0.11, 35.6, 0, 7.42, -11.72, "#8f97a3", 10, 0, Math.PI / 2));
  parts.push(detailBox(35.6, 0.12, 0.24, 0, 7.12, -11.76, "#6c7480"));
  // North dado baseboard
  parts.push(detailBox(36.2, 0.9, 0.14, 0, 0.45, -11.88, "#a6a49f"));
  for (const px of [-15, -9, -3, 3, 9, 15]) {
    parts.push(detailBox(0.52, 8.1, 0.44, px, 4.1, -11.78, "#dedbd4"));
  }
  for (const pz of [-9, -3, 3]) {
    parts.push(detailBox(0.44, pz > 0 ? 4.7 : 8.1, 0.52, 17.78, 4.1, pz, "#dedbd4"));
  }
  // 4 Exhaust fans + blades on north wall
  for (const fx of [-11.8, -3.2, 4.4, 11.4]) {
    parts.push(detailCyl(0.62, 0.62, 0.22, fx, 4.95, -11.82, "#454c57", 14, Math.PI / 2));
    parts.push(detailCyl(0.48, 0.48, 0.12, fx, 4.95, -11.74, "#252932", 14, Math.PI / 2));
    parts.push(detailBox(0.76, 0.09, 0.14, fx, 4.95, -11.71, "#6f7785"));
    parts.push(detailBox(0.09, 0.76, 0.14, fx, 4.95, -11.71, "#6f7785"));
  }
  // Sunlit stone window sills
  for (const wx of [-12, -6, 0, 6, 12]) {
    parts.push(detailBox(4.92, 0.14, 0.34, wx, 5.44, -11.82, "#f2eee6"));
  }

  // East wall fascia, dado, conduit, electrical switchbox
  parts.push(detailBox(0.74, 0.56, 13.0, 18.2, 8.35, -5.8, "#ff7900"));
  parts.push(detailBox(0.72, 0.36, 12.2, 18.2, 4.92, 6.2, "#ff7900"));
  parts.push(detailCyl(0.11, 0.11, 12.2, 17.72, 7.42, -5.8, "#8f97a3", 10, Math.PI / 2));
  parts.push(detailBox(0.45, 1.5, 1.1, 17.68, 2.1, -6.2, "#cfd4dc"));
  parts.push(detailBox(0.14, 0.9, 23.6, 17.88, 0.45, 0, "#a6a49f"));

  // South cutaway corner orange fascia + low cutaway curb
  parts.push(detailBox(7.0, 0.36, 0.7, 15.0, 4.92, 12.2, "#ff7900"));
  parts.push(detailBox(29.8, 0.32, 0.34, -3.4, 0.16, 12.1, "#d8d4cb"));
  parts.push(detailBox(30.0, 0.08, 0.4, -3.4, 0.33, 12.1, "#ede9e0"));

  // West exterior orange fascia trim
  parts.push(detailBox(0.76, 0.56, 20.6, -18.2, 8.35, -2.2, "#ff7900"));
  parts.push(detailBox(0.74, 0.42, 5.6, -18.2, 5.3, 9.6, "#ff7900"));
  parts.push(detailBox(0.72, 3.2, 0.35, -18.2, 6.8, 7.95, "#ff7900"));

  // Loading dock Bays 1 & 2 shelters, roll-up doors, steel levelers, canopies & open Bay 2 cartons
  for (const [idx, dz] of ([-2.4, 4.4] as const).entries()) {
    parts.push(detailBox(0.5, 4.0, 4.4, -18.15, 2.0, dz, "#23262d"));
    parts.push(detailBox(0.24, 1.85, 4.15, -18.3, 3.1, dz, "#7c8390"));
    parts.push(detailBox(0.26, 4.05, 0.24, -18.52, 2.05, dz - 2.22, "#262930"));
    parts.push(detailBox(0.26, 4.05, 0.24, -18.52, 2.05, dz + 2.22, "#262930"));
    parts.push(detailBox(0.78, 0.1, 3.45, -18.6, 0.06, dz, "#5c626e"));
    parts.push(detailBox(1.48, 0.24, 5.12, -19.05, 4.32, dz, "#ff7900", 0, 0.24));
    parts.push(detailBox(0.26, 0.12, 1.4, -18.9, 4.05, dz, "#ffe59e"));
    if (idx === 1) {
      parts.push(detailBox(0.92, 1.0, 0.92, -18.02, 0.55, dz - 0.7, "#c9a072"));
      parts.push(detailBox(0.92, 1.24, 0.96, -18.02, 0.55, dz + 0.45, "#bf9466"));
    }
  }

  // Raised concrete curbs framing roads, loading dock apron & landscaped islands
  parts.push(detailBox(13.8, 0.26, 4.6, -5.4, 0.04, 15.6, "#dad6ce"));
  parts.push(detailBox(14.6, 0.26, 10.0, 20.5, 0.05, 17.8, "#dad6ce"));
  parts.push(detailBox(4.6, 0.24, 6.4, -20.5, 0.04, -5.6, "#dad6ce"));
  // Outer continuous road curbs along south street & west dock yard edge
  parts.push(detailBox(98, 0.16, 0.36, 4, -0.02, 21.85, "#ccc7be"));
  parts.push(detailBox(0.36, 0.16, 48, -30.9, -0.02, 3.5, "#ccc7be"));
  parts.push(detailBox(48, 0.14, 0.32, 23.5 - 1.5, -0.02, -22.5 - 3.0, "#ccc7be", -0.45));
  parts.push(detailBox(48, 0.14, 0.32, 23.5 + 1.5, -0.02, -22.5 + 3.0, "#ccc7be", -0.45));

  // Road markings & crosswalk stripes + directional arrow
  for (let i = 0; i < 7; i += 1) {
    parts.push(detailBox(0.48, 0.02, 2.7, 4.2 + i * 0.92, -0.072, 16.4, "#f0f2f6"));
  }
  for (const rx of [-12, -5, 13.5, 19.5, 25.5]) {
    parts.push(detailBox(3.1, 0.02, 0.24, rx, -0.072, 17.8, "#f0f2f6"));
  }
  for (const lz of [-4.8, 1.4, 8.2]) {
    parts.push(detailBox(7.2, 0.02, 0.16, -22.9, -0.072, lz, "#f0f2f6"));
  }
  for (const hx of [-16, -8, 0, 8, 16]) {
    const a = -0.45;
    parts.push(
      detailBox(
        3.4,
        0.02,
        0.26,
        23.5 + hx * Math.cos(a),
        -0.072,
        -22.5 - hx * Math.sin(a),
        "#f0f2f6",
        -a,
      ),
    );
  }
  parts.push(detailBox(2.2, 0.02, 0.34, -22.6, -0.07, 5.2, "#eceef2"));
  parts.push({
    geo: new THREE.ConeGeometry(0.55, 0.85, 3)
      .rotateX(-Math.PI / 2)
      .rotateY(-Math.PI / 2)
      .translate(-21.2, -0.07, 5.2),
    color: "#eceef2",
  });

  return mergeColoredParts(parts);
}

function buildSafetyAislesGeometry(): THREE.BufferGeometry {
  return mergeColoredParts([
    detailBox(31.5, 0.012, 0.18, -0.5, 0.048, -5.2, "#ebb924"),
    detailBox(31.5, 0.012, 0.18, -0.5, 0.048, 2.5, "#ebb924"),
    detailBox(29.5, 0.012, 0.18, -1.5, 0.048, 9.2, "#ebb924"),
    detailBox(0.18, 0.012, 14.4, -12.2, 0.048, 2.0, "#ebb924"),
    detailBox(0.18, 0.012, 6.6, 6.2, 0.048, 5.8, "#ebb924"),
  ]);
}

function buildSawtoothRidgesGeometry(sawtoothBays: number[]): THREE.BufferGeometry {
  const parts: ColoredGeometryPart[] = [];
  for (const bx of sawtoothBays) {
    for (const rz of [-8.4, -6.4, -4.4, -2.4, -0.6]) {
      parts.push(
        detailBox(5.55, 0.07, 0.11, bx + 0.16, 8.2 + 1.69, -12.0 + rz, "#cfd3dc", 0, -0.6),
      );
    }
  }
  return mergeColoredParts(parts);
}

/**
 * 36m x 24m FORGE sawtooth cutaway factory shell, enriched landscaped perimeter,
 * textured weathered asphalt roads with raised curbs, warm sunlit concrete floor,
 * sky-reflective mullioned windows, and aggressively batched draw calls.
 */
export function FactoryArchitecture({
  showRoof,
  showAisles,
  onSelectDock,
}: FactoryArchitectureProps) {
  const floorTex = useMemo(() => createWarmFactoryFloorTexture(), []);
  const wallTex = useMemo(() => createWarmWallTexture(), []);
  const windowTex = useMemo(() => createWarmWindowTexture(), []);
  const asphaltTex = useMemo(() => createWarmAsphaltTexture(), []);
  const signTex = useMemo(() => createForgeWallSignTexture(), []);
  const grassTex = useMemo(() => createGrassTexture(), []);
  const hazardTex = useMemo(() => createHazardStripeTexture(), []);
  const shadowTex = useMemo(() => createContactShadowTexture(), []);

  const sawtoothBays = useMemo(
    () => Array.from({ length: 6 }, (_, i) => -9.2 + i * 5.05),
    [],
  );

  const staticBatchGeo = useMemo(() => buildStaticShellBatch(), []);
  const aislesGeo = useMemo(() => buildSafetyAislesGeometry(), []);
  const ridgesGeo = useMemo(() => buildSawtoothRidgesGeometry(sawtoothBays), [sawtoothBays]);

  const sawtoothGeom = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.lineTo(4.98, 0);
    shape.lineTo(0.32, 3.35);
    shape.lineTo(0, 3.35);
    shape.closePath();
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: 9.8,
      bevelEnabled: false,
    });
    geom.translate(-2.49, 0, -9.8);
    geom.computeVertexNormals();
    return geom;
  }, []);

  useEffect(() => {
    return () => {
      floorTex.dispose();
      wallTex.dispose();
      windowTex.dispose();
      asphaltTex.dispose();
      signTex.dispose();
      grassTex.dispose();
      hazardTex.dispose();
      shadowTex.dispose();
      staticBatchGeo.dispose();
      aislesGeo.dispose();
      ridgesGeo.dispose();
      sawtoothGeom.dispose();
    };
  }, [
    floorTex,
    wallTex,
    windowTex,
    asphaltTex,
    signTex,
    grassTex,
    hazardTex,
    shadowTex,
    staticBatchGeo,
    aislesGeo,
    ridgesGeo,
    sawtoothGeom,
  ]);

  return (
    <group name="factory-architecture">
      {/* ── Exterior Ground Terrain (warm sunlit meadow) ─────────── */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.14, 0]} receiveShadow>
        <planeGeometry args={[180, 180]} />
        <meshStandardMaterial map={grassTex} roughness={0.94} />
      </mesh>

      {/* ── Textured Asphalt Perimeter Roads & Freight Apron ─────── */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[4, -0.09, 17.8]} receiveShadow>
        <planeGeometry args={[98, 8.0]} />
        <meshStandardMaterial map={asphaltTex} roughness={0.88} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-24.4, -0.09, 3.5]} receiveShadow>
        <planeGeometry args={[12.8, 48]} />
        <meshStandardMaterial map={asphaltTex} roughness={0.88} />
      </mesh>
      <mesh
        rotation={[-Math.PI / 2, 0, -0.45]}
        position={[23.5, -0.095, -22.5]}
        receiveShadow
      >
        <planeGeometry args={[48, 6.4]} />
        <meshStandardMaterial map={asphaltTex} roughness={0.9} />
      </mesh>
      {/* Upper-left perimeter access spur curving behind north-west dock corner */}
      <mesh rotation={[-Math.PI / 2, 0, 0.42]} position={[-27.5, -0.095, -21.5]} receiveShadow>
        <planeGeometry args={[28, 5.2]} />
        <meshStandardMaterial map={asphaltTex} roughness={0.9} />
      </mesh>

      {/* Grass planter island tops */}
      <mesh position={[-5.4, 0.18, 15.6]} receiveShadow>
        <boxGeometry args={[12.8, 0.06, 3.6]} />
        <meshStandardMaterial map={grassTex} roughness={0.92} />
      </mesh>
      <mesh position={[20.5, 0.19, 17.8]} receiveShadow>
        <boxGeometry args={[13.6, 0.06, 9.0]} />
        <meshStandardMaterial map={grassTex} roughness={0.92} />
      </mesh>
      <mesh position={[-20.5, 0.17, -5.6]} receiveShadow>
        <boxGeometry args={[3.7, 0.05, 5.4]} />
        <meshStandardMaterial map={grassTex} roughness={0.92} />
      </mesh>

      {/* ── Warm Sunlit Interior Concrete Floor Slab (36m x 24m) ─── */}
      <mesh position={[0, -0.04, 0]} receiveShadow>
        <boxGeometry args={[36.4, 0.16, 24.4]} />
        <meshStandardMaterial map={floorTex} roughness={0.72} metalness={0.04} />
      </mesh>

      {/* Batched Yellow Safety Floor Aisle Markings */}
      {showAisles && (
        <group name="safety-floor-markings">
          <mesh geometry={aislesGeo} receiveShadow>
            <meshStandardMaterial vertexColors roughness={0.62} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[-17.2, 0.05, -2.4]}>
            <planeGeometry args={[4.6, 0.42]} />
            <meshStandardMaterial map={hazardTex} roughness={0.65} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]} position={[-17.2, 0.05, 4.4]}>
            <planeGeometry args={[4.6, 0.42]} />
            <meshStandardMaterial map={hazardTex} roughness={0.65} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[10.4, 0.05, 2.1]}>
            <planeGeometry args={[4.2, 0.34]} />
            <meshStandardMaterial map={hazardTex} roughness={0.65} />
          </mesh>
        </group>
      )}

      {/* ── Precast Textured Main Walls (Shared Wall Material) ───── */}
      <mesh position={[0, 4.1, -12.2]} castShadow receiveShadow>
        <boxGeometry args={[36.8, 8.2, 0.55]} />
        <meshStandardMaterial map={wallTex} roughness={0.8} />
      </mesh>
      <mesh position={[18.2, 4.1, -5.8]} castShadow receiveShadow>
        <boxGeometry args={[0.55, 8.2, 12.8]} />
        <meshStandardMaterial map={wallTex} roughness={0.8} />
      </mesh>
      <mesh position={[18.2, 2.4, 6.2]} castShadow receiveShadow>
        <boxGeometry args={[0.55, 4.8, 12.0]} />
        <meshStandardMaterial map={wallTex} roughness={0.8} />
      </mesh>
      <mesh position={[15.0, 2.4, 12.2]} castShadow receiveShadow>
        <boxGeometry args={[6.8, 4.8, 0.52]} />
        <meshStandardMaterial map={wallTex} roughness={0.8} />
      </mesh>

      {/* Clickable West Exterior Wall & Dock Bays */}
      <group
        name="west-wall"
        onClick={(e) => {
          if (!onSelectDock) return;
          e.stopPropagation();
          onSelectDock();
        }}
      >
        <mesh position={[-18.2, 6.2, -2.2]} castShadow receiveShadow>
          <boxGeometry args={[0.55, 4.0, 20.4]} />
          <meshStandardMaterial map={wallTex} roughness={0.8} />
        </mesh>
        <mesh position={[-18.2, 2.1, -8.8]} castShadow receiveShadow>
          <boxGeometry args={[0.55, 4.2, 7.2]} />
          <meshStandardMaterial map={wallTex} roughness={0.8} />
        </mesh>
        <mesh position={[-18.2, 2.1, 1.2]} castShadow receiveShadow>
          <boxGeometry args={[0.55, 4.2, 1.8]} />
          <meshStandardMaterial map={wallTex} roughness={0.8} />
        </mesh>
        <mesh position={[-18.2, 2.6, 9.6]} castShadow receiveShadow>
          <boxGeometry args={[0.55, 5.2, 5.4]} />
          <meshStandardMaterial map={wallTex} roughness={0.8} />
        </mesh>
        {/* Crisp /// FORGE Architectural Exterior Sign */}
        <mesh position={[-18.51, 6.65, -7.2]} rotation={[0, -Math.PI / 2, 0]}>
          <planeGeometry args={[7.4, 1.85]} />
          <meshStandardMaterial map={signTex} transparent roughness={0.45} depthWrite={false} />
        </mesh>
        {/* Dock jamb hazard bollards */}
        {[-4.82, 0.02, 1.98, 6.82].map((bz) => (
          <mesh key={bz} position={[-18.8, 0.56, bz]} castShadow>
            <cylinderGeometry args={[0.13, 0.14, 1.12, 10]} />
            <meshStandardMaterial map={hazardTex} roughness={0.5} />
          </mesh>
        ))}
      </group>

      {/* East wall safety hazard bumper stripe */}
      <mesh position={[17.86, 0.42, -3.5]} rotation={[0, -Math.PI / 2, 0]}>
        <planeGeometry args={[11.2, 0.28]} />
        <meshStandardMaterial map={hazardTex} roughness={0.6} />
      </mesh>

      {/* Batched static architecture shell (fascias, dock shelters, curbs, markings, conduits, fans, pilasters) */}
      <mesh geometry={staticBatchGeo} castShadow receiveShadow>
        <meshStandardMaterial vertexColors roughness={0.68} />
      </mesh>

      {/* ── Sawtooth Roof (6 bays seated cleanly behind north wall) ─ */}
      {showRoof && (
        <group name="sawtooth-roof" position={[0, 8.2, -12.0]}>
          <mesh position={[-15.0, -0.05, -4.9]} castShadow receiveShadow>
            <boxGeometry args={[7.2, 0.42, 9.8]} />
            <meshStandardMaterial color="#c9ccd3" roughness={0.78} />
          </mesh>
          <mesh position={[0, -4.1, -9.85]} castShadow receiveShadow>
            <boxGeometry args={[36.8, 8.2, 0.5]} />
            <meshStandardMaterial map={wallTex} roughness={0.82} />
          </mesh>
          <mesh position={[-18.2, -4.1, -4.9]} castShadow receiveShadow>
            <boxGeometry args={[0.55, 8.2, 10.0]} />
            <meshStandardMaterial map={wallTex} roughness={0.78} />
          </mesh>
          <mesh position={[-18.2, 0.15, -4.9]} castShadow>
            <boxGeometry args={[0.74, 0.56, 10.2]} />
            <meshStandardMaterial color="#ff7900" roughness={0.4} />
          </mesh>
          <mesh position={[18.2, -4.1, -4.9]} castShadow receiveShadow>
            <boxGeometry args={[0.55, 8.2, 10.0]} />
            <meshStandardMaterial map={wallTex} roughness={0.82} />
          </mesh>
          <mesh position={[18.2, 0.15, -4.9]} castShadow>
            <boxGeometry args={[0.74, 0.56, 10.2]} />
            <meshStandardMaterial color="#ff7900" roughness={0.4} />
          </mesh>

          {sawtoothBays.map((bx, idx) => (
            <group key={`sawtooth-${idx}`} position={[bx, 0, 0]}>
              <mesh geometry={sawtoothGeom} castShadow receiveShadow>
                <meshStandardMaterial color="#eeefe9" roughness={0.6} />
              </mesh>
              <mesh position={[-2.35, 1.65, -4.9]}>
                <boxGeometry args={[0.14, 2.75, 9.35]} />
                <meshStandardMaterial map={windowTex} roughness={0.2} metalness={0.3} />
              </mesh>
            </group>
          ))}

          <mesh geometry={ridgesGeo} position={[0, -8.2, 12.0]}>
            <meshStandardMaterial vertexColors roughness={0.58} />
          </mesh>
        </group>
      )}

      <TexturedFactoryWindows windowTex={windowTex} />
      <FacetedLandscape shadowTex={shadowTex} />
    </group>
  );
}
