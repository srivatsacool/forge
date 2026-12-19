import { useMemo } from "react";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface TorrentPumpProps {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  /** 0 = fully assembled (Factory & Futures), 0..1 = exploded along assembly axes (Component View 02) */
  explode?: number;
  /** "factory" = low-draw batched mesh for floor instances; "hero" = detailed smooth beveled CAD geometry for Component View 02 */
  detail?: "factory" | "hero";
  highlightPart?:
    | "paint"
    | "housing"
    | "gasket"
    | "impeller"
    | "bearing"
    | "steel"
    | "motor"
    | "fasteners"
    | null;
  onPartClick?: (part: string) => void;
  castShadow?: boolean;
}

export interface PumpGeomSet {
  baseSteel: THREE.BufferGeometry;
  baseBolts: THREE.BufferGeometry;
  voluteOrange: THREE.BufferGeometry;
  voluteBores: THREE.BufferGeometry;
  voluteBolts: THREE.BufferGeometry;
  gasket: THREE.BufferGeometry;
  impeller: THREE.BufferGeometry;
  shaft: THREE.BufferGeometry;
  bearingRings: THREE.BufferGeometry;
  bearingBalls: THREE.BufferGeometry;
  bearingCage: THREE.BufferGeometry;
  motorBody: THREE.BufferGeometry;
  motorFins: THREE.BufferGeometry;
  motorCover: THREE.BufferGeometry;
}

let cachedFactoryGeoms: PumpGeomSet | null = null;
let cachedHeroGeoms: PumpGeomSet | null = null;

/**
 * Merges sub-geometries while PRESERVING smooth vertex normals computed prior to un-indexing!
 */
function mergeTransformed(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIndexed = parts.map((g) => {
    if (!g.attributes.normal) g.computeVertexNormals();
    const out = g.index ? g.toNonIndexed() : g.clone();
    for (const k of Object.keys(out.attributes)) {
      if (k !== "position" && k !== "normal" && k !== "uv") {
        out.deleteAttribute(k);
      }
    }
    if (!out.attributes.uv) {
      out.setAttribute(
        "uv",
        new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2),
      );
    }
    return out;
  });
  const merged = mergeGeometries(nonIndexed, false);
  parts.forEach((g) => g.dispose());
  nonIndexed.forEach((g) => g.dispose());
  if (!merged) throw new Error("Failed to merge TorrentPump geometry");
  return merged;
}

function createPerforatedFlangeGeometry(
  outerR: number,
  innerR: number,
  boltCircleR: number,
  boltHoleR: number,
  boltCount: number,
  thickness: number,
  bevelSize = 0.012,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI * 2, false);

  const centerHole = new THREE.Path();
  centerHole.absarc(0, 0, innerR, 0, Math.PI * 2, true);
  shape.holes.push(centerHole);

  for (let i = 0; i < boltCount; i++) {
    const a = (i / boltCount) * Math.PI * 2 + Math.PI / boltCount;
    const hole = new THREE.Path();
    hole.absarc(
      Math.cos(a) * boltCircleR,
      Math.sin(a) * boltCircleR,
      boltHoleR,
      0,
      Math.PI * 2,
      true,
    );
    shape.holes.push(hole);
  }

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: bevelSize > 0,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 32,
  });
  geom.translate(0, 0, -thickness / 2);
  geom.computeVertexNormals();
  return geom;
}

export function getFactoryGeometries(): PumpGeomSet {
  if (cachedFactoryGeoms) return cachedFactoryGeoms;

  const baseSteel = mergeTransformed([
    new THREE.BoxGeometry(1.48, 0.12, 0.64),
    new THREE.BoxGeometry(0.26, 0.08, 0.48).translate(-0.44, 0.09, 0),
    new THREE.BoxGeometry(0.42, 0.08, 0.48).translate(0.38, 0.09, 0),
  ]);
  const baseBolts = mergeTransformed(
    [
      [-0.64, 0.01, -0.26],
      [-0.64, 0.01, 0.26],
      [0.64, 0.01, -0.26],
      [0.64, 0.01, 0.26],
    ].map(([x, y, z]) =>
      new THREE.CylinderGeometry(0.03, 0.03, 0.14, 8).translate(x, y, z),
    ),
  );

  const voluteOrange = mergeTransformed([
    new THREE.CylinderGeometry(0.33, 0.34, 0.28, 22).rotateZ(Math.PI / 2),
    new THREE.CylinderGeometry(0.22, 0.28, 0.14, 20)
      .rotateZ(Math.PI / 2)
      .translate(-0.19, 0, 0),
    new THREE.CylinderGeometry(0.24, 0.24, 0.055, 22)
      .rotateZ(Math.PI / 2)
      .translate(-0.27, 0, 0),
    new THREE.CylinderGeometry(0.12, 0.15, 0.32, 16).translate(-0.02, 0.34, 0.02),
    new THREE.CylinderGeometry(0.19, 0.19, 0.055, 20).translate(-0.02, 0.5, 0.02),
    new THREE.BoxGeometry(0.16, 0.15, 0.11).translate(0, -0.28, -0.17),
    new THREE.BoxGeometry(0.16, 0.15, 0.11).translate(0, -0.28, 0.17),
  ]);
  const voluteBores = mergeTransformed([
    new THREE.CylinderGeometry(0.135, 0.135, 0.03, 18)
      .rotateZ(Math.PI / 2)
      .translate(-0.295, 0, 0),
    new THREE.CylinderGeometry(0.095, 0.095, 0.02, 16).translate(-0.02, 0.525, 0.02),
  ]);
  const voluteBolts = mergeTransformed(
    Array.from({ length: 8 }, (_, i) => {
      const a = (i / 8) * Math.PI * 2;
      return new THREE.CylinderGeometry(0.017, 0.017, 0.03, 6)
        .rotateZ(Math.PI / 2)
        .translate(-0.3, Math.sin(a) * 0.19, Math.cos(a) * 0.19);
    }),
  );

  const gasket = new THREE.TorusGeometry(0.255, 0.032, 10, 24).rotateY(Math.PI / 2);
  const impeller = mergeTransformed([
    new THREE.CylinderGeometry(0.08, 0.1, 0.09, 16).rotateZ(Math.PI / 2),
    ...Array.from({ length: 7 }, (_, i) => {
      const a = (i / 7) * Math.PI * 2;
      return new THREE.BoxGeometry(0.075, 0.15, 0.022)
        .rotateX(a + 0.35)
        .translate(0, Math.sin(a) * 0.13, Math.cos(a) * 0.13);
    }),
  ]);
  const shaft = new THREE.CylinderGeometry(0.046, 0.046, 0.64, 16).rotateZ(Math.PI / 2);
  const bearingRings = new THREE.TorusGeometry(0.095, 0.028, 12, 20).rotateY(Math.PI / 2);
  const bearingBalls = new THREE.BufferGeometry();
  const bearingCage = new THREE.BufferGeometry();

  const motorBody = mergeTransformed([
    new THREE.CylinderGeometry(0.25, 0.25, 0.56, 20).rotateZ(Math.PI / 2),
    new THREE.BoxGeometry(0.22, 0.12, 0.2).translate(-0.06, 0.29, 0),
    new THREE.BoxGeometry(0.4, 0.1, 0.09).translate(0, -0.25, -0.16),
    new THREE.BoxGeometry(0.4, 0.1, 0.09).translate(0, -0.25, 0.16),
  ]);
  const motorFins = mergeTransformed(
    Array.from({ length: 16 }, (_, i) => {
      const a = (i / 16) * Math.PI * 2;
      return new THREE.BoxGeometry(0.46, 0.024, 0.02)
        .rotateX(a)
        .translate(0, Math.sin(a) * 0.255, Math.cos(a) * 0.255);
    }),
  );
  const motorCover = new THREE.CylinderGeometry(0.21, 0.25, 0.12, 18)
    .rotateZ(Math.PI / 2)
    .translate(0.31, 0, 0);

  cachedFactoryGeoms = {
    baseSteel,
    baseBolts,
    voluteOrange,
    voluteBores,
    voluteBolts,
    gasket,
    impeller,
    shaft,
    bearingRings,
    bearingBalls,
    bearingCage,
    motorBody,
    motorFins,
    motorCover,
  };
  return cachedFactoryGeoms;
}

/**
 * Smooth-normal CAD hero geometry for Component View 02:
 * silky cast coral-orange volute with real 8-bolt punched flanges, thin 8-bolt gasket,
 * sculpted curved brushed-steel impeller, stepped chrome shaft, twin 12-ball deep-groove bearings,
 * 24-fin ribbed black motor, and machined black steel skid base with flush assembled fit.
 */
function getHeroGeometries(): PumpGeomSet {
  if (cachedHeroGeoms) return cachedHeroGeoms;

  // 1. Machined steel skid base with recessed bay, twin raised pads & anchor ears
  const baseSteel = mergeTransformed([
    new THREE.BoxGeometry(1.76, 0.11, 0.17).translate(0, 0, -0.29),
    new THREE.BoxGeometry(1.76, 0.11, 0.17).translate(0, 0, 0.29),
    new THREE.BoxGeometry(0.46, 0.11, 0.75).translate(-0.65, 0, 0),
    new THREE.BoxGeometry(0.56, 0.11, 0.75).translate(0.6, 0, 0),
    new THREE.BoxGeometry(1.0, 0.045, 0.44).translate(-0.02, -0.025, 0),
    // Precision-machined front (volute) and rear (motor) mounting pedestals
    new THREE.BoxGeometry(0.34, 0.12, 0.56).translate(-0.48, 0.09, 0),
    new THREE.BoxGeometry(0.54, 0.14, 0.56).translate(0.44, 0.1, 0),
    // Side gussets & corner anchor tabs
    new THREE.BoxGeometry(0.08, 0.11, 0.12).translate(-0.28, 0.08, -0.28),
    new THREE.BoxGeometry(0.08, 0.11, 0.12).translate(-0.28, 0.08, 0.28),
    new THREE.BoxGeometry(0.08, 0.11, 0.12).translate(0.18, 0.08, -0.28),
    new THREE.BoxGeometry(0.08, 0.11, 0.12).translate(0.18, 0.08, 0.28),
    new THREE.BoxGeometry(0.18, 0.06, 0.18).translate(-0.82, -0.025, -0.38),
    new THREE.BoxGeometry(0.18, 0.06, 0.18).translate(-0.82, -0.025, 0.38),
    new THREE.BoxGeometry(0.18, 0.06, 0.18).translate(0.82, -0.025, -0.38),
    new THREE.BoxGeometry(0.18, 0.06, 0.18).translate(0.82, -0.025, 0.38),
  ]);

  const baseBolts = mergeTransformed(
    [
      [-0.82, 0.015, -0.38],
      [-0.82, 0.015, 0.38],
      [0.82, 0.015, -0.38],
      [0.82, 0.015, 0.38],
      [-0.48, 0.165, -0.19],
      [-0.48, 0.165, 0.19],
      [0.32, 0.18, -0.19],
      [0.32, 0.18, 0.19],
      [0.56, 0.18, -0.19],
      [0.56, 0.18, 0.19],
    ].map(([x, y, z]) =>
      new THREE.CylinderGeometry(0.025, 0.025, 0.04, 12).translate(x, y, z),
    ),
  );

  // 2. Smooth Cast Coral-Orange Spiral Volute with punched 8-bolt inlet & top discharge flanges
  const inletFlange = createPerforatedFlangeGeometry(0.29, 0.14, 0.222, 0.025, 8, 0.062, 0.013)
    .rotateY(Math.PI / 2)
    .translate(-0.34, 0, 0);
  const topFlange = createPerforatedFlangeGeometry(0.245, 0.112, 0.184, 0.022, 6, 0.056, 0.012)
    .rotateX(Math.PI / 2)
    .translate(0.02, 0.63, 0.02);
  const voluteTorus = new THREE.TorusGeometry(0.255, 0.17, 32, 52).rotateY(Math.PI / 2);
  const voluteDrum = new THREE.CylinderGeometry(0.365, 0.375, 0.24, 48).rotateZ(Math.PI / 2);
  const voluteRearRim = new THREE.TorusGeometry(0.36, 0.036, 18, 48)
    .rotateY(Math.PI / 2)
    .translate(0.11, 0, 0);
  const inletBell = new THREE.CylinderGeometry(0.18, 0.275, 0.21, 44)
    .rotateZ(Math.PI / 2)
    .translate(-0.22, 0, 0);
  const dischargeNeck = new THREE.CylinderGeometry(0.13, 0.172, 0.38, 36).translate(
    0.02,
    0.42,
    0.02,
  );
  // Cast orange feet landing squarely on front base pad when assembled (y = -0.39)
  const footL = new THREE.BoxGeometry(0.25, 0.18, 0.12).translate(-0.02, -0.31, -0.2);
  const footR = new THREE.BoxGeometry(0.25, 0.18, 0.12).translate(-0.02, -0.31, 0.2);
  const footPadL = new THREE.BoxGeometry(0.33, 0.06, 0.18).translate(-0.02, -0.39, -0.2);
  const footPadR = new THREE.BoxGeometry(0.33, 0.06, 0.18).translate(-0.02, -0.39, 0.2);
  const footWeb = new THREE.BoxGeometry(0.18, 0.13, 0.34).translate(-0.02, -0.31, 0);

  const voluteOrange = mergeTransformed([
    voluteTorus,
    voluteDrum,
    voluteRearRim,
    inletBell,
    inletFlange,
    dischargeNeck,
    topFlange,
    footL,
    footR,
    footPadL,
    footPadR,
    footWeb,
  ]);
  const voluteBores = mergeTransformed([
    new THREE.CylinderGeometry(0.138, 0.138, 0.26, 32)
      .rotateZ(Math.PI / 2)
      .translate(-0.27, 0, 0),
    new THREE.CylinderGeometry(0.109, 0.109, 0.18, 28).translate(0.02, 0.56, 0.02),
  ]);
  const voluteBolts = new THREE.BufferGeometry();

  // 3. Thin black rubber gasket with 8 aligned circular bolt holes
  const gasket = createPerforatedFlangeGeometry(0.365, 0.255, 0.31, 0.022, 8, 0.024, 0.004).rotateY(
    Math.PI / 2,
  );

  // 4. Sculpted Bright Stainless Impeller with 8 gracefully curved swept radial vanes
  const impParts: THREE.BufferGeometry[] = [];
  impParts.push(
    new THREE.CylinderGeometry(0.31, 0.325, 0.032, 42)
      .rotateZ(Math.PI / 2)
      .translate(0.072, 0, 0),
  );
  impParts.push(
    new THREE.CylinderGeometry(0.074, 0.112, 0.165, 32)
      .rotateZ(Math.PI / 2)
      .translate(-0.008, 0, 0),
  );
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0.075, -0.011);
  bladeShape.quadraticCurveTo(0.185, 0.045, 0.308, 0.122);
  bladeShape.lineTo(0.296, 0.146);
  bladeShape.quadraticCurveTo(0.168, 0.074, 0.068, 0.013);
  bladeShape.closePath();

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const blade = new THREE.ExtrudeGeometry(bladeShape, {
      depth: 0.125,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.004,
      bevelSegments: 2,
      curveSegments: 14,
    });
    blade.translate(0, 0, -0.06);
    blade.rotateY(Math.PI / 2);
    blade.rotateX(a);
    blade.computeVertexNormals();
    impParts.push(blade);
  }
  const impeller = mergeTransformed(impParts);

  // 5. Stepped precision machined steel drive shaft
  const shaftPts = [
    new THREE.Vector2(0.001, -0.5),
    new THREE.Vector2(0.044, -0.5),
    new THREE.Vector2(0.052, -0.48),
    new THREE.Vector2(0.052, -0.25),
    new THREE.Vector2(0.068, -0.24),
    new THREE.Vector2(0.068, 0.22),
    new THREE.Vector2(0.078, 0.23),
    new THREE.Vector2(0.078, 0.42),
    new THREE.Vector2(0.058, 0.44),
    new THREE.Vector2(0.058, 0.56),
    new THREE.Vector2(0.001, 0.56),
  ];
  const shaft = new THREE.LatheGeometry(shaftPts, 36).rotateZ(-Math.PI / 2);
  shaft.computeVertexNormals();

  // 6 & 7. Detailed Deep-Groove Ball Bearing (smooth chamfered races + 12 gleaming balls + cage)
  const outerRace = createPerforatedFlangeGeometry(0.195, 0.15, 0.172, 0.001, 0, 0.095, 0.008).rotateY(
    Math.PI / 2,
  );
  const innerRace = createPerforatedFlangeGeometry(0.106, 0.068, 0.086, 0.001, 0, 0.095, 0.007).rotateY(
    Math.PI / 2,
  );
  const bearingRings = mergeTransformed([outerRace, innerRace]);

  const bearingBalls = mergeTransformed(
    Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return new THREE.SphereGeometry(0.027, 16, 12).translate(
        0,
        Math.sin(a) * 0.128,
        Math.cos(a) * 0.128,
      );
    }),
  );
  const bearingCage = new THREE.TorusGeometry(0.128, 0.011, 10, 32).rotateY(Math.PI / 2);

  // 8. Detailed Ribbed Graphite-Black Electric Motor
  const frontBell = createPerforatedFlangeGeometry(0.315, 0.162, 0.26, 0.016, 8, 0.082, 0.011)
    .rotateY(Math.PI / 2)
    .translate(-0.34, 0, 0);
  const motorBody = mergeTransformed([
    new THREE.CylinderGeometry(0.288, 0.288, 0.64, 36).rotateZ(Math.PI / 2),
    frontBell,
    new THREE.BoxGeometry(0.28, 0.14, 0.25).translate(-0.08, 0.345, 0),
    new THREE.BoxGeometry(0.305, 0.036, 0.275).translate(-0.08, 0.425, 0),
    new THREE.CylinderGeometry(0.032, 0.032, 0.08, 12)
      .rotateX(Math.PI / 2)
      .translate(-0.08, 0.345, 0.155),
    new THREE.BoxGeometry(0.52, 0.12, 0.1).translate(0, -0.3, -0.19),
    new THREE.BoxGeometry(0.52, 0.12, 0.1).translate(0, -0.3, 0.19),
    new THREE.BoxGeometry(0.56, 0.045, 0.16).translate(0, -0.37, -0.19),
    new THREE.BoxGeometry(0.56, 0.045, 0.16).translate(0, -0.37, 0.19),
  ]);

  const motorFins = mergeTransformed(
    Array.from({ length: 24 }, (_, i) => {
      const a = (i / 24) * Math.PI * 2;
      return new THREE.BoxGeometry(0.54, 0.032, 0.016)
        .rotateX(a)
        .translate(-0.01, Math.sin(a) * 0.3, Math.cos(a) * 0.3);
    }),
  );

  // 9. Rounded rear cooling fan cowl
  const motorCover = mergeTransformed([
    new THREE.CylinderGeometry(0.248, 0.292, 0.19, 36)
      .rotateZ(Math.PI / 2)
      .translate(0.38, 0, 0),
    new THREE.SphereGeometry(0.248, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.48)
      .rotateZ(-Math.PI / 2)
      .translate(0.47, 0, 0),
  ]);

  cachedHeroGeoms = {
    baseSteel,
    baseBolts,
    voluteOrange,
    voluteBores,
    voluteBolts,
    gasket,
    impeller,
    shaft,
    bearingRings,
    bearingBalls,
    bearingCage,
    motorBody,
    motorFins,
    motorCover,
  };
  return cachedHeroGeoms;
}

const SHARED_MATERIALS = {
  darkSteel: new THREE.MeshStandardMaterial({
    color: "#363c48",
    roughness: 0.32,
    metalness: 0.68,
  }),
  motorBlack: new THREE.MeshStandardMaterial({
    color: "#2c313b",
    roughness: 0.3,
    metalness: 0.6,
  }),
  gasketRubber: new THREE.MeshStandardMaterial({
    color: "#22262f",
    roughness: 0.62,
    metalness: 0.15,
  }),
  brushedSteel: new THREE.MeshStandardMaterial({
    color: "#ecf1f8",
    roughness: 0.14,
    metalness: 0.92,
  }),
  bearingChrome: new THREE.MeshStandardMaterial({
    color: "#f4f7fc",
    roughness: 0.09,
    metalness: 0.96,
  }),
  bearingCage: new THREE.MeshStandardMaterial({
    color: "#4a5365",
    roughness: 0.34,
    metalness: 0.78,
  }),
  voluteOrange: new THREE.MeshPhysicalMaterial({
    color: "#f5620a",
    roughness: 0.19,
    metalness: 0.16,
    clearcoat: 0.72,
    clearcoatRoughness: 0.14,
  }),
};

/**
 * Hero TORRENT P100 Centrifugal Water Pump.
 * Preserves exact Playbook hierarchy:
 * root > base, volute, gasket, impeller, shaft, bearingA, bearingB, motor, motorCover.
 */
export function TorrentPump({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
  explode = 0,
  detail = "factory",
  highlightPart = null,
  onPartClick,
  castShadow = true,
}: TorrentPumpProps) {
  const e = THREE.MathUtils.clamp(explode, 0, 1);
  const isHero = detail === "hero";
  const g = useMemo(
    () => (isHero ? getHeroGeometries() : getFactoryGeometries()),
    [isHero],
  );

  // Calibrated rest (e=0) & exploded (e=0..1) poses so assembled fit seats cleanly on base pads
  const basePos: [number, number, number] = [0.0, 0.0 - e * (isHero ? 0.58 : 0.45), 0];
  const volutePos: [number, number, number] = [-0.46 - e * (isHero ? 0.96 : 0.95), 0.54, 0];
  const gasketPos: [number, number, number] = [-0.33 - e * (isHero ? 0.64 : 0.48), 0.54, 0];
  const impellerPos: [number, number, number] = [-0.26 - e * (isHero ? 0.28 : 0.12), 0.54, 0];
  const shaftPos: [number, number, number] = [0.02 + e * (isHero ? 0.14 : 0.14), 0.54, 0];
  const bearingAPos: [number, number, number] = [-0.08 + e * (isHero ? 0.08 : 0.1), 0.54, 0];
  const bearingBPos: [number, number, number] = [0.04 + e * (isHero ? 0.34 : 0.32), 0.54, 0];
  const motorPos: [number, number, number] = [0.42 + e * (isHero ? 0.68 : 0.72), 0.54, 0];

  const emissiveMat = useMemo(() => {
    const mk = (base: THREE.Material, color: string) => {
      const m = base.clone() as THREE.MeshStandardMaterial;
      m.emissive = new THREE.Color(color);
      m.emissiveIntensity = 0.32;
      return m;
    };
    return {
      volute: mk(SHARED_MATERIALS.voluteOrange, "#ff9b26"),
      gasket: mk(SHARED_MATERIALS.gasketRubber, "#ff9b26"),
      steel: mk(SHARED_MATERIALS.darkSteel, "#ff9b26"),
      brushed: mk(SHARED_MATERIALS.brushedSteel, "#ff9b26"),
      bearing: mk(SHARED_MATERIALS.bearingChrome, "#ff9b26"),
      motor: mk(SHARED_MATERIALS.motorBlack, "#ff9b26"),
    };
  }, []);

  return (
    <group name="root" position={position} rotation={rotation} scale={scale}>
      {/* 1. Steel mounting base skid */}
      <group
        name="base"
        position={basePos}
        userData={{ partMaterial: "steel" }}
        onClick={(ev) => {
          if (!onPartClick) return;
          ev.stopPropagation();
          onPartClick("steel");
        }}
      >
        <mesh
          geometry={g.baseSteel}
          userData={{ partMaterial: "steel" }}
          material={
            highlightPart === "steel" ? emissiveMat.steel : SHARED_MATERIALS.darkSteel
          }
          castShadow={castShadow}
          receiveShadow
        />
        <mesh
          geometry={g.baseBolts}
          userData={{ partMaterial: "steel" }}
          material={
            highlightPart === "fasteners"
              ? emissiveMat.brushed
              : SHARED_MATERIALS.brushedSteel
          }
        />
      </group>

      {/* 2. Orange spiral volute housing (Paint selectable surface) */}
      <group
        name="volute"
        position={volutePos}
        userData={{ partMaterial: "paint" }}
        onClick={(ev) => {
          if (!onPartClick) return;
          ev.stopPropagation();
          onPartClick("paint");
        }}
      >
        <mesh
          geometry={g.voluteOrange}
          userData={{ partMaterial: "paint" }}
          material={
            highlightPart === "paint" || highlightPart === "housing"
              ? emissiveMat.volute
              : SHARED_MATERIALS.voluteOrange
          }
          castShadow={castShadow}
          receiveShadow
        />
        <mesh
          geometry={g.voluteBores}
          userData={{ partMaterial: "paint" }}
          material={SHARED_MATERIALS.gasketRubber}
        />
        {!isHero && (
          <mesh
            geometry={g.voluteBolts}
            userData={{ partMaterial: "paint" }}
            material={SHARED_MATERIALS.brushedSteel}
          />
        )}
      </group>

      {/* 3. Thin rubber gasket with 8 aligned bolt holes */}
      <group
        name="gasket"
        position={gasketPos}
        userData={{ partMaterial: "gasket" }}
        onClick={(ev) => {
          if (!onPartClick) return;
          ev.stopPropagation();
          onPartClick("gasket");
        }}
      >
        <mesh
          geometry={g.gasket}
          userData={{ partMaterial: "gasket" }}
          material={
            highlightPart === "gasket"
              ? emissiveMat.gasket
              : SHARED_MATERIALS.gasketRubber
          }
          castShadow={castShadow}
        />
      </group>

      {/* 4. Sculpted stainless impeller */}
      {(isHero || e > 0.01) && (
        <group
          name="impeller"
          position={impellerPos}
          userData={{ partMaterial: "impeller" }}
          onClick={(ev) => {
            if (!onPartClick) return;
            ev.stopPropagation();
            onPartClick("impeller");
          }}
        >
          <mesh
            geometry={g.impeller}
            userData={{ partMaterial: "impeller" }}
            material={
              highlightPart === "impeller"
                ? emissiveMat.brushed
                : SHARED_MATERIALS.brushedSteel
            }
            castShadow={castShadow}
          />
        </group>
      )}

      {/* 5. Stepped precision coaxial drive shaft */}
      <mesh
        name="shaft"
        geometry={g.shaft}
        userData={{ partMaterial: "bearing" }}
        material={SHARED_MATERIALS.brushedSteel}
        position={shaftPos}
        castShadow={castShadow}
      />

      {/* 6 & 7. Twin coaxial deep-groove ball bearings A & B */}
      {(isHero || e > 0.01) && (
        <>
          <group
            name="bearingA"
            position={bearingAPos}
            userData={{ partMaterial: "bearing" }}
            onClick={(ev) => {
              if (!onPartClick) return;
              ev.stopPropagation();
              onPartClick("bearing");
            }}
          >
            <mesh
              geometry={g.bearingRings}
              userData={{ partMaterial: "bearing" }}
              material={
                highlightPart === "bearing"
                  ? emissiveMat.bearing
                  : SHARED_MATERIALS.bearingChrome
              }
              castShadow={castShadow}
            />
            {isHero && (
              <>
                <mesh
                  geometry={g.bearingBalls}
                  userData={{ partMaterial: "bearing" }}
                  material={SHARED_MATERIALS.bearingChrome}
                />
                <mesh
                  geometry={g.bearingCage}
                  userData={{ partMaterial: "bearing" }}
                  material={SHARED_MATERIALS.bearingCage}
                />
              </>
            )}
          </group>
          <group
            name="bearingB"
            position={bearingBPos}
            userData={{ partMaterial: "bearing" }}
            onClick={(ev) => {
              if (!onPartClick) return;
              ev.stopPropagation();
              onPartClick("bearing");
            }}
          >
            <mesh
              geometry={g.bearingRings}
              userData={{ partMaterial: "bearing" }}
              material={
                highlightPart === "bearing"
                  ? emissiveMat.bearing
                  : SHARED_MATERIALS.bearingChrome
              }
              castShadow={castShadow}
            />
            {isHero && (
              <>
                <mesh
                  geometry={g.bearingBalls}
                  userData={{ partMaterial: "bearing" }}
                  material={SHARED_MATERIALS.bearingChrome}
                />
                <mesh
                  geometry={g.bearingCage}
                  userData={{ partMaterial: "bearing" }}
                  material={SHARED_MATERIALS.bearingCage}
                />
              </>
            )}
          </group>
        </>
      )}

      {/* 8 & 9. Horizontal ribbed black electric motor + rear fan cowl */}
      <group
        name="motor"
        position={motorPos}
        userData={{ partMaterial: "motor" }}
        onClick={(ev) => {
          if (!onPartClick) return;
          ev.stopPropagation();
          onPartClick("motor");
        }}
      >
        <mesh
          geometry={g.motorBody}
          userData={{ partMaterial: "motor" }}
          material={
            highlightPart === "motor"
              ? emissiveMat.motor
              : SHARED_MATERIALS.motorBlack
          }
          castShadow={castShadow}
          receiveShadow
        />
        <mesh
          geometry={g.motorFins}
          userData={{ partMaterial: "motor" }}
          material={SHARED_MATERIALS.darkSteel}
        />
        <mesh
          name="motorCover"
          geometry={g.motorCover}
          userData={{ partMaterial: "motor" }}
          material={
            highlightPart === "motor"
              ? emissiveMat.steel
              : SHARED_MATERIALS.darkSteel
          }
          castShadow={castShadow}
        />
      </group>
    </group>
  );
}
