import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  MAP_BRIDGE_POS,
  MAP_FACTORY_POS,
  RIVER_WAYPOINTS,
  SUPPLIER_PLACEMENTS,
  createCurveFromWaypoints,
} from "./supplyMapData";

/** Deterministic PRNG so terrain, hills, trees and props stay identical across renders */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Smooth 2D value noise for organic terrain undulations and color variation */
function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

export function noise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

export function fbm2D(x: number, z: number, octaves = 3): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise2D(x * freq, z * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return value;
}

/** Smoothstep clamped to [0, 1] */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Ensures geometry is non-indexed with position, normal, uv, and vertex color attributes,
 * then merges all parts into one single-draw BufferGeometry. Disposes input parts.
 */
export function mergeParts(
  parts: THREE.BufferGeometry[],
  preserveColors = true,
): THREE.BufferGeometry {
  const normalized = parts.map((g) => {
    const clean = g.index ? g.toNonIndexed() : g.clone();
    if (!clean.getAttribute("normal")) clean.computeVertexNormals();
    const count = clean.getAttribute("position").count;
    if (!clean.getAttribute("uv")) {
      clean.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (preserveColors && !clean.getAttribute("color")) {
      const colors = new Float32Array(count * 3);
      colors.fill(1);
      clean.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    } else if (!preserveColors && clean.getAttribute("color")) {
      clean.deleteAttribute("color");
    }
    return clean;
  });
  const merged = mergeGeometries(normalized, false);
  normalized.forEach((g) => g.dispose());
  parts.forEach((g) => g.dispose());
  if (!merged) throw new Error("Failed to merge static map geometries");
  return merged;
}

/**
 * Paints a geometry's vertex color attribute with a base hex color plus optional
 * vertical AO gradient (darker bottom, warmer/brighter top) and subtle face shading.
 */
export function paintGeometry(
  geom: THREE.BufferGeometry,
  hex: string,
  options?: {
    aoBottom?: number;
    aoTop?: number;
    sunBias?: number;
  },
): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom;
  if (!g.getAttribute("normal")) g.computeVertexNormals();
  g.computeBoundingBox();

  const pos = g.getAttribute("position");
  const norm = g.getAttribute("normal");
  const count = pos.count;
  const bb = g.boundingBox!;
  const minY = bb.min.y;
  const spanY = Math.max(0.001, bb.max.y - minY);

  const base = new THREE.Color(hex);
  const aoBottom = options?.aoBottom ?? 1.0;
  const aoTop = options?.aoTop ?? 1.0;
  const sunBias = options?.sunBias ?? 0.0;
  const sunDir = new THREE.Vector3(-0.62, 0.72, -0.31).normalize();

  const colors = new Float32Array(count * 3);
  const tmpN = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const y = pos.getY(i);
    const ty = THREE.MathUtils.clamp((y - minY) / spanY, 0, 1);
    let shade = THREE.MathUtils.lerp(aoBottom, aoTop, ty);

    if (sunBias !== 0) {
      tmpN.set(norm.getX(i), norm.getY(i), norm.getZ(i)).normalize();
      const ndl = tmpN.dot(sunDir);
      shade *= 1 + ndl * sunBias;
    }

    colors[i * 3] = THREE.MathUtils.clamp(base.r * shade, 0, 1);
    colors[i * 3 + 1] = THREE.MathUtils.clamp(base.g * shade, 0, 1);
    colors[i * 3 + 2] = THREE.MathUtils.clamp(base.b * shade, 0, 1);
  }

  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  if (g !== geom) geom.dispose();
  return g;
}

/** Transforms a geometry with euler rotation and translation in-place. */
function applyXform(
  g: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  if (rx || ry || rz) {
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)));
  }
  g.translate(x, y, z);
  return g;
}

export function boxPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  return applyXform(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
}

export function cylPart(
  rt: number,
  rb: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  return applyXform(new THREE.CylinderGeometry(rt, rb, h, seg), x, y, z, rx, ry, rz);
}

export function conePart(
  r: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.BufferGeometry {
  return applyXform(new THREE.ConeGeometry(r, h, seg), x, y, z, rx, ry, rz);
}

export function dodecPart(
  r: number,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(r, 0);
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

export function icoPart(
  r: number,
  x: number,
  y: number,
  z: number,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(r, 0);
  if (sx !== 1 || sy !== 1 || sz !== 1) g.scale(sx, sy, sz);
  g.translate(x, y, z);
  return g;
}

export function coloredBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  hex: string,
  opts?: {
    rx?: number;
    ry?: number;
    rz?: number;
    aoBottom?: number;
    aoTop?: number;
    sunBias?: number;
  },
): THREE.BufferGeometry {
  const g = boxPart(w, h, d, x, y, z, opts?.rx ?? 0, opts?.ry ?? 0, opts?.rz ?? 0);
  return paintGeometry(g, hex, {
    aoBottom: opts?.aoBottom ?? 0.92,
    aoTop: opts?.aoTop ?? 1.04,
    sunBias: opts?.sunBias ?? 0.08,
  });
}

export function coloredCyl(
  rt: number,
  rb: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  hex: string,
  opts?: {
    rx?: number;
    ry?: number;
    rz?: number;
    aoBottom?: number;
    aoTop?: number;
    sunBias?: number;
  },
): THREE.BufferGeometry {
  const g = cylPart(rt, rb, h, seg, x, y, z, opts?.rx ?? 0, opts?.ry ?? 0, opts?.rz ?? 0);
  return paintGeometry(g, hex, {
    aoBottom: opts?.aoBottom ?? 0.88,
    aoTop: opts?.aoTop ?? 1.05,
    sunBias: opts?.sunBias ?? 0.1,
  });
}

export function coloredCone(
  r: number,
  h: number,
  seg: number,
  x: number,
  y: number,
  z: number,
  hex: string,
  opts?: { aoBottom?: number; aoTop?: number; sunBias?: number },
): THREE.BufferGeometry {
  const g = conePart(r, h, seg, x, y, z);
  return paintGeometry(g, hex, {
    aoBottom: opts?.aoBottom ?? 0.82,
    aoTop: opts?.aoTop ?? 1.08,
    sunBias: opts?.sunBias ?? 0.12,
  });
}

// Precomputed spatial lookup samples so terrain heightfield carving is fast and deterministic
let cachedRiverSamples: Array<[number, number]> | null = null;
let cachedFilmRoadSamples: Array<[number, number]> | null = null;

export function getRiverSamples2D(): Array<[number, number]> {
  if (!cachedRiverSamples) {
    const curve = createCurveFromWaypoints(RIVER_WAYPOINTS);
    cachedRiverSamples = curve.getPoints(96).map((p) => [p.x, p.z]);
  }
  return cachedRiverSamples;
}

export function getFilmRoadSamples2D(): Array<[number, number]> {
  if (!cachedFilmRoadSamples) {
    const pts: Array<[number, number]> = [];
    for (const id of ["flexora", "wrapnest", "polytrail"]) {
      const p = SUPPLIER_PLACEMENTS[id];
      if (!p) continue;
      createCurveFromWaypoints(p.waypoints)
        .getPoints(64)
        .forEach((v) => pts.push([v.x, v.z]));
    }
    cachedFilmRoadSamples = pts;
  }
  return cachedFilmRoadSamples;
}

export function minDistToSamples(
  x: number,
  z: number,
  samples: Array<[number, number]>,
): number {
  let minSq = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const dx = x - samples[i][0];
    const dz = z - samples[i][1];
    const dSq = dx * dx + dz * dz;
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

/** Hill peaks framing the valley — sculpted directly into the terrain heightfield */
export const RIDGE_PEAKS: Array<{
  x: number;
  z: number;
  rx: number;
  rz: number;
  h: number;
  rot?: number;
}> = [
  // Northern/NW mountain backdrop behind Flexora & river headwaters
  { x: -11.5, z: -26.5, rx: 10.5, rz: 8.2, h: 4.9 },
  { x: -25.5, z: -25.0, rx: 11.5, rz: 8.5, h: 5.0 },
  { x: -37.0, z: -16.5, rx: 10.5, rz: 9.0, h: 4.5 },
  { x: -38.5, z: -3.5, rx: 9.8, rz: 8.8, h: 3.8 },
  { x: -2.0, z: -28.0, rx: 10.2, rz: 7.4, h: 4.6 },
  { x: 16.5, z: -27.5, rx: 11.0, rz: 7.8, h: 4.8 },
  // Mid-valley low knolls between river, PolyTrail detour & FORGE
  { x: 2.2, z: -4.2, rx: 5.8, rz: 4.6, h: 2.1 },
  { x: -2.4, z: 2.2, rx: 4.8, rz: 4.0, h: 1.55 },
  { x: -28.5, z: -3.5, rx: 5.5, rz: 4.8, h: 2.0 },
  { x: -18.5, z: 2.4, rx: 4.2, rz: 3.2, h: 1.1 },
  // Eastern rolling hills framing PolyTrail detour & quarry
  { x: 23.5, z: -16.5, rx: 11.2, rz: 9.2, h: 5.1 },
  { x: 26.8, z: -4.0, rx: 11.0, rz: 9.5, h: 4.8 },
  { x: 28.0, z: 8.8, rx: 10.4, rz: 8.5, h: 4.1 },
  { x: 19.6, z: 12.6, rx: 6.2, rz: 5.0, h: 2.25 },
  { x: 35.0, z: 22.0, rx: 12.0, rz: 10.0, h: 4.2 },
  // Southern/SW framing hills
  { x: -36.5, z: 14.0, rx: 9.5, rz: 8.2, h: 3.6 },
  { x: -33.5, z: 27.5, rx: 10.2, rz: 8.2, h: 3.1 },
  { x: -12.5, z: 31.5, rx: 9.8, rz: 7.2, h: 2.5 },
  { x: 5.5, z: 32.5, rx: 10.2, rz: 7.4, h: 2.4 },
  { x: 20.5, z: 31.5, rx: 10.5, rz: 7.8, h: 2.8 },
];

/**
 * Evaluates a continuous flatness mask in [0, 1] where 0 keeps roads, factory,
 * depots and quarry level, and 1 permits full sculpted ridge relief.
 */
export function sampleFlatMask(x: number, z: number): number {
  let mask = 1;

  // Keep FORGE campus apron flat
  const df = Math.hypot((x - MAP_FACTORY_POS[0]) * 0.9, (z - MAP_FACTORY_POS[2]) * 1.15);
  mask = Math.min(mask, smoothstep(7.8, 12.6, df));

  // Keep all three hero film depots flat (and smaller clearance for others)
  for (const id of Object.keys(SUPPLIER_PLACEMENTS)) {
    const p = SUPPLIER_PLACEMENTS[id];
    const r = p.material === "film" ? 5.8 : 3.2;
    const d = Math.hypot(x - p.pos[0], z - p.pos[2]);
    mask = Math.min(mask, smoothstep(r, r + 3.6, d));
  }

  // Keep bridge abutments flat
  const db = Math.hypot(x - MAP_BRIDGE_POS[0], z - MAP_BRIDGE_POS[2]);
  mask = Math.min(mask, smoothstep(4.2, 7.6, db));

  // Keep quarry & upper-right industrial pads level
  const dq = Math.hypot((x - 23.5) * 0.9, (z - 19.0) * 1.1);
  mask = Math.min(mask, smoothstep(5.4, 9.2, dq));
  const dp = Math.hypot((x - 11.5) * 0.95, (z + 25.0) * 1.2);
  mask = Math.min(mask, smoothstep(4.4, 7.5, dp));

  // Keep film roads cleanly recessed/flat so swept ribbons never clip hills
  const dRoad = minDistToSamples(x, z, getFilmRoadSamples2D());
  mask = Math.min(mask, smoothstep(2.05, 4.4, dRoad));

  return mask;
}

/**
 * Computes sculpted valley height at (x, z) with carved river channel and rolling ridge lines.
 * Positive peaks sit above y = 0; river channel dips down to y = -0.82.
 */
export function sampleTerrainHeight(x: number, z: number): number {
  const dRiver = minDistToSamples(x, z, getRiverSamples2D());
  const dBridge = Math.hypot(x - MAP_BRIDGE_POS[0], z - MAP_BRIDGE_POS[2]);

  // Carve smooth riverbed channel along the winding river (always below water plane)
  const channelCut = -0.86 * (1 - smoothstep(1.9, 4.8, dRiver));

  // Outside the river channel, keep roads/depots/factory flat
  const flatMask = sampleFlatMask(x, z);
  const bankFactor = smoothstep(3.4, 6.2, dRiver);

  // Sum ridge peaks with organic ridge shaping
  let hills = 0;
  for (let i = 0; i < RIDGE_PEAKS.length; i++) {
    const pk = RIDGE_PEAKS[i];
    const nx = (x - pk.x) / pk.rx;
    const nz = (z - pk.z) / pk.rz;
    const dSq = nx * nx + nz * nz;
    if (dSq < 1.2) {
      const falloff = Math.max(0, 1 - dSq / 1.2);
      hills += pk.h * falloff * falloff;
    }
  }

  // Medium rolling contour noise so ridges look natural rather than smooth cones
  const nLarge = fbm2D(x * 0.085 + 11.4, z * 0.085 + 4.7, 3);
  const nDetail = fbm2D(x * 0.24 + 2.1, z * 0.24 + 9.3, 2);
  const ridgeLift = hills * (0.72 + nLarge * 0.52) + Math.max(0, nLarge - 0.52) * 1.15;
  const micro = (nDetail - 0.5) * 0.26 * (hills > 0.25 ? 1.2 : 0.35);

  // Subtle rim elevation beyond visible play area so horizon feels deep and framed
  const edgeDist = Math.max(Math.abs(x) - 34, Math.abs(z) - 24, 0);
  const rimLift = Math.min(3.8, edgeDist * 0.14) * (0.75 + nLarge * 0.5);

  const positive = Math.max(0, ridgeLift + micro + rimLift) * flatMask * bankFactor;

  // Keep slight berm clear directly on the bridge crossing
  const bridgeClear = smoothstep(2.2, 4.6, dBridge);
  return channelCut + positive * bridgeClear - 0.055 * (1 - channelCut * -0.5);
}
