import * as THREE from "three";
import type { Material } from "../../../contracts";

export interface DepotPlacement {
  supplierId: string;
  material: Material;
  pos: [number, number, number];
  rotationY: number;
  /** Shared CatmullRom control points from depot dock -> FORGE loading dock */
  waypoints: Array<[number, number, number]>;
  /** True if this route crosses the east-crossing flood bridge */
  usesBridge?: boolean;
  /** Approximate curve parameter t where the bridge sits (for queuing trucks) */
  bridgeT?: number;
}

// Miniature FORGE factory sits at lower-center in the exact same orientation as 01-factory.png & 03-supply-map.png
export const MAP_FACTORY_POS: [number, number, number] = [0.2, 0, 12.6];
export const MAP_FACTORY_DOCK: [number, number, number] = [-5.8, 0.08, 14.2];
export const MAP_BRIDGE_POS: [number, number, number] = [-12.2, 0.1, -1.8];

// Winding river extending far beyond viewport edges so no abrupt water cutoffs ever appear
export const RIVER_WAYPOINTS: Array<[number, number, number]> = [
  [-2.0, 0.0, -46.0],
  [-4.8, 0.0, -34.0],
  [-6.8, 0.0, -24.0],
  [-9.8, 0.0, -16.0],
  [-8.6, 0.0, -9.8],
  [-11.2, 0.0, -4.6],
  [-13.4, 0.0, -0.2],
  [-18.8, 0.0, 2.8],
  [-26.5, 0.0, 4.8],
  [-36.5, 0.0, 7.6],
  [-49.0, 0.0, 11.4],
  [-64.0, 0.0, 15.8],
];

/**
 * Distinct geographic depot locations & curved swept road waypoints for all 15 fictional suppliers.
 * Film geography matches 03-supply-map.png closely:
 * - Flexora: upper-left, crossing flooded bridge to FORGE dock
 * - WrapNest: lower-left, direct teal road to FORGE dock
 * - PolyTrail: upper-center-right, sweeping eastern amber detour curving into FORGE dock
 * All 12 non-film depots are cleanly spread across open valley pockets without colliding with FORGE or the right Risk panel.
 */
export const SUPPLIER_PLACEMENTS: Record<string, DepotPlacement> = {
  // ── FILM (Canonical 03-supply-map.png positions) ───────────────
  flexora: {
    supplierId: "flexora",
    material: "film",
    pos: [-21.4, 0, -11.4],
    rotationY: 0.22,
    usesBridge: true,
    bridgeT: 0.39,
    waypoints: [
      [-19.8, 0.08, -8.8],
      [-18.6, 0.08, -6.2],
      [-15.4, 0.08, -4.1],
      [-12.2, 0.34, -1.8], // Flooded east-crossing bridge deck
      [-8.6, 0.08, 0.8],
      [-8.2, 0.08, 3.6],
      [-14.6, 0.08, 6.2],
      [-14.8, 0.08, 10.6],
      [-10.2, 0.08, 13.6],
      MAP_FACTORY_DOCK,
    ],
  },
  wrapnest: {
    supplierId: "wrapnest",
    material: "film",
    pos: [-22.6, 0, 10.6],
    rotationY: 0.16,
    waypoints: [
      [-20.2, 0.08, 13.2],
      [-17.8, 0.08, 16.0],
      [-13.0, 0.08, 16.8],
      [-8.8, 0.08, 16.0],
      MAP_FACTORY_DOCK,
    ],
  },
  polytrail: {
    supplierId: "polytrail",
    material: "film",
    pos: [5.4, 0, -15.6],
    rotationY: -0.2,
    waypoints: [
      [7.4, 0.08, -12.8],
      [11.2, 0.08, -10.2],
      [15.4, 0.08, -6.8],
      [15.8, 0.08, -2.4],
      [11.4, 0.08, 1.2],
      [9.4, 0.08, 5.2],
      [13.4, 0.08, 9.6],
      [14.2, 0.08, 14.8],
      [9.4, 0.08, 18.6],
      [1.8, 0.08, 19.6],
      [-3.8, 0.08, 17.4],
      MAP_FACTORY_DOCK,
    ],
  },

  // ── BEARING ────────────────────────────────────────────────────
  axismotion: {
    supplierId: "axismotion",
    material: "bearing",
    pos: [-27.0, 0, -2.2],
    rotationY: 0.14,
    waypoints: [
      [-25.2, 0.08, 1.0],
      [-21.2, 0.08, 5.6],
      [-16.4, 0.08, 9.6],
      [-11.2, 0.08, 13.0],
      MAP_FACTORY_DOCK,
    ],
  },
  "rotexa-industrial": {
    supplierId: "rotexa-industrial",
    material: "bearing",
    pos: [12.8, 0, -19.2],
    rotationY: -0.3,
    waypoints: [
      [13.6, 0.08, -18.5],
      [16.8, 0.08, -11.0],
      [16.6, 0.08, -1.8],
      [13.6, 0.08, 9.8],
      [13.8, 0.08, 15.8],
      [5.5, 0.08, 19.8],
      [-3.8, 0.08, 17.5],
      MAP_FACTORY_DOCK,
    ],
  },
  primespindle: {
    supplierId: "primespindle",
    material: "bearing",
    pos: [-3.4, 0, 2.2],
    rotationY: 0.02,
    waypoints: [
      [-3.8, 0.08, 5.4],
      [-7.2, 0.08, 9.2],
      [-7.8, 0.08, 12.6],
      MAP_FACTORY_DOCK,
    ],
  },

  // ── STEEL ──────────────────────────────────────────────────────
  ferropeak: {
    supplierId: "ferropeak",
    material: "steel",
    pos: [-4.8, 0, -19.2],
    rotationY: -0.1,
    waypoints: [
      [-3.6, 0.08, -15.6],
      [0.6, 0.08, -9.6],
      [4.5, 0.08, -3.2],
      [8.2, 0.08, 4.4],
      [12.2, 0.08, 12.6],
      [7.4, 0.08, 18.8],
      [-3.2, 0.08, 17.8],
      MAP_FACTORY_DOCK,
    ],
  },
  alloybridge: {
    supplierId: "alloybridge",
    material: "steel",
    pos: [-26.2, 0, 17.6],
    rotationY: 0.3,
    waypoints: [
      [-23.2, 0.08, 19.6],
      [-17.2, 0.08, 20.6],
      [-10.6, 0.08, 18.6],
      MAP_FACTORY_DOCK,
    ],
  },
  ironvale: {
    supplierId: "ironvale",
    material: "steel",
    pos: [15.8, 0, 20.4],
    rotationY: -0.45,
    waypoints: [
      [12.2, 0.08, 21.8],
      [5.2, 0.08, 21.6],
      [-1.8, 0.08, 19.2],
      MAP_FACTORY_DOCK,
    ],
  },

  // ── GASKET ─────────────────────────────────────────────────────
  sealcraft: {
    supplierId: "sealcraft",
    material: "gasket",
    pos: [-13.4, 0, 20.6],
    rotationY: 0.18,
    waypoints: [
      [-11.2, 0.08, 19.8],
      [-8.6, 0.08, 17.8],
      MAP_FACTORY_DOCK,
    ],
  },
  elastix: {
    supplierId: "elastix",
    material: "gasket",
    pos: [11.6, 0, -5.8],
    rotationY: -0.25,
    waypoints: [
      [12.8, 0.08, -2.0],
      [11.2, 0.08, 5.2],
      [13.4, 0.08, 14.4],
      [5.4, 0.08, 19.2],
      [-3.4, 0.08, 17.6],
      MAP_FACTORY_DOCK,
    ],
  },
  hydroseal: {
    supplierId: "hydroseal",
    material: "gasket",
    pos: [-15.2, 0, 7.6],
    rotationY: 0.24,
    waypoints: [
      [-14.2, 0.08, 10.6],
      [-11.2, 0.08, 13.6],
      MAP_FACTORY_DOCK,
    ],
  },

  // ── PAINT ──────────────────────────────────────────────────────
  chromaforge: {
    supplierId: "chromaforge",
    material: "paint",
    pos: [-0.8, 0, -9.8],
    rotationY: -0.14,
    waypoints: [
      [1.0, 0.08, -6.4],
      [3.8, 0.08, -1.6],
      [6.4, 0.08, 4.6],
      [10.2, 0.08, 12.6],
      [4.5, 0.08, 18.8],
      [-3.4, 0.08, 17.4],
      MAP_FACTORY_DOCK,
    ],
  },
  coatsphere: {
    supplierId: "coatsphere",
    material: "paint",
    pos: [-29.6, 0, -18.2],
    rotationY: 0.32,
    waypoints: [
      [-26.8, 0.08, -14.2],
      [-24.4, 0.08, -7.2],
      [-20.8, 0.08, 0.8],
      [-17.4, 0.08, 8.6],
      [-11.2, 0.08, 13.4],
      MAP_FACTORY_DOCK,
    ],
  },
  durashield: {
    supplierId: "durashield",
    material: "paint",
    pos: [6.2, 0, 3.6],
    rotationY: -0.18,
    waypoints: [
      [7.8, 0.08, 7.2],
      [10.6, 0.08, 13.8],
      [4.6, 0.08, 18.8],
      [-3.2, 0.08, 17.2],
      MAP_FACTORY_DOCK,
    ],
  },
};

/**
 * Generates a swept ribbon BufferGeometry following a 3D CatmullRomCurve3 smoothly with proper UVs.
 * Never uses straight lines; guarantees continuous banking/tangent orientation and clean vertex normals.
 */
export function createSweptRibbonGeometry(
  curve: THREE.CatmullRomCurve3,
  width: number,
  segments = 72,
  yLift = 0.02,
): THREE.BufferGeometry {
  const half = width * 0.5;
  const up = new THREE.Vector3(0, 1, 0);
  const pos: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const totalLen = Math.max(1, curve.getLength());
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const pt = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, pt);
    curve.getTangentAt(t, tangent).normalize();
    side.crossVectors(tangent, up).normalize();

    const lx = pt.x - side.x * half;
    const ly = pt.y + yLift;
    const lz = pt.z - side.z * half;

    const rx = pt.x + side.x * half;
    const ry = pt.y + yLift;
    const rz = pt.z + side.z * half;

    pos.push(lx, ly, lz, rx, ry, rz);

    const vCoord = (t * totalLen) / 5.0;
    uvs.push(0, vCoord, 1, vCoord);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export function createCurveFromWaypoints(
  waypoints: Array<[number, number, number]>,
): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(
    waypoints.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    false,
    "catmullrom",
    0.45,
  );
}
