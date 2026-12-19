import * as THREE from "three";
import { MAP_FACTORY_POS, SUPPLIER_PLACEMENTS, type DepotPlacement } from "./supplyMapData";
import {
  coloredBox,
  coloredCone,
  coloredCyl,
  dodecPart,
  fbm2D,
  getFilmRoadSamples2D,
  getRiverSamples2D,
  icoPart,
  mergeParts,
  minDistToSamples,
  paintGeometry,
  sampleTerrainHeight,
  seededRandom,
  smoothstep,
} from "./SupplyMapDetailUtils";

/**
 * Rich, natural micro-grain meadow canvas texture modulated by baked vertex colors.
 * Keeps surface tactile up close without introducing big unbroken lime splotches.
 */
export function createTerrainMicroTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = "#eceee8";
  ctx.fillRect(0, 0, size, size);

  const rand = seededRandom(901);
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 1 + rand() * 3.8;
    const dark = rand() > 0.45;
    ctx.fillStyle = dark ? "rgba(182, 190, 170, 0.22)" : "rgba(255, 252, 238, 0.18)";
    ctx.fillRect(x, y, r, r * (0.6 + rand() * 0.8));
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Soft furrowed agricultural field texture (golden wheat, olive row crops, or warm soil).
 */
export function createFieldPlotTexture(
  baseHex: string,
  furrowLight: string,
  furrowDark: string,
  borderHex: string,
): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  const rand = seededRandom(baseHex.charCodeAt(1) * 97 + baseHex.charCodeAt(3));
  for (let y = 10; y < size - 10; y += 11) {
    ctx.fillStyle = furrowDark;
    ctx.globalAlpha = 0.52;
    ctx.fillRect(8, y, size - 16, 4);
    ctx.fillStyle = furrowLight;
    ctx.globalAlpha = 0.44;
    ctx.fillRect(8, y + 4, size - 16, 3);
  }

  // Organic subtle mottling so plots look tilled and sun-warmed, never flat CAD stripes
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = i % 2 === 0 ? furrowLight : furrowDark;
    ctx.globalAlpha = 0.14;
    ctx.fillRect(8 + rand() * (size - 20), 8 + rand() * (size - 20), 6 + rand() * 18, 4 + rand() * 6);
  }
  ctx.globalAlpha = 1;

  // Soft earthy field verge border
  ctx.strokeStyle = borderHex;
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, size - 10, size - 10);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Generates a single-draw sculpted regional valley terrain mesh with carved river channel,
 * crisp faceted low-poly ridges, and richly baked vertex colors (elevation + slope + AO + storm tint).
 */
export function createSculptedTerrainGeometry(isFlooded: boolean): THREE.BufferGeometry {
  const width = 124;
  const depth = 102;
  const segX = 72;
  const segZ = 58;

  const basePlane = new THREE.PlaneGeometry(width, depth, segX, segZ);
  basePlane.rotateX(-Math.PI / 2);

  // Subtle organic jitter on interior vertices for crisp low-poly triangulated facets
  const posAttr = basePlane.getAttribute("position");
  const riverSamples = getRiverSamples2D();
  const roadSamples = getFilmRoadSamples2D();
  const cellX = width / segX;
  const cellZ = depth / segZ;

  for (let i = 0; i < posAttr.count; i++) {
    let x = posAttr.getX(i);
    let z = posAttr.getZ(i);
    const dRoad = minDistToSamples(x, z, roadSamples);
    const dRiver = minDistToSamples(x, z, riverSamples);
    if (dRoad > 3.6 && dRiver > 3.0) {
      const jx = (Math.sin(x * 1.7 + z * 2.3) * 0.5) * cellX * 0.34;
      const jz = (Math.cos(x * 2.1 - z * 1.9) * 0.5) * cellZ * 0.34;
      x += jx;
      z += jz;
    }
    const y = sampleTerrainHeight(x, z);
    posAttr.setXYZ(i, x, y, z);
  }

  // Non-indexed so every triangle gets crisp faceted normals & rich per-face color shading
  const terrain = basePlane.toNonIndexed();
  basePlane.dispose();
  terrain.computeVertexNormals();

  const p = terrain.getAttribute("position");
  const n = terrain.getAttribute("normal");
  const colors = new Float32Array(p.count * 3);

  // Natural olive / moss / forest / golden meadow / limestone palette (NO unbroken bright lime!)
  const deepForest = new THREE.Color("#3b5c26");
  const valleyOlive = new THREE.Color("#526f2b");
  const warmMeadow = new THREE.Color("#6b8532");
  const sunlitCrest = new THREE.Color("#88993b");
  const goldenDry = new THREE.Color("#9e9e4a");
  const wetMud = new THREE.Color("#5c5240");
  const gravelBank = new THREE.Color("#8c836f");
  const cliffRock = new THREE.Color("#7f7b6f");
  const stormTint = new THREE.Color("#3d4d57");
  const apronDirt = new THREE.Color("#6c6f5c");

  const sunDir = new THREE.Vector3(-0.62, 0.72, -0.3).normalize();
  const faceColor = new THREE.Color();
  const tmpN = new THREE.Vector3();

  for (let i = 0; i < p.count; i += 3) {
    const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
    const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
    const cz = (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3;

    tmpN.set(n.getX(i), n.getY(i), n.getZ(i)).normalize();
    const slope = 1 - Math.max(0, tmpN.y);
    const ndl = tmpN.dot(sunDir);

    const dRiver = minDistToSamples(cx, cz, riverSamples);
    const dRoad = minDistToSamples(cx, cz, roadSamples);
    const patch = fbm2D(cx * 0.08 + 5.2, cz * 0.08 + 8.1, 3);
    const fine = fbm2D(cx * 0.27 + 1.4, cz * 0.27 + 3.9, 2);

    // Base valley-to-ridge green progression
    if (patch < 0.36) {
      faceColor.copy(deepForest).lerp(valleyOlive, patch / 0.36);
    } else if (patch < 0.68) {
      faceColor.copy(valleyOlive).lerp(warmMeadow, (patch - 0.36) / 0.32);
    } else {
      faceColor.copy(warmMeadow).lerp(sunlitCrest, (patch - 0.68) / 0.32);
    }

    // Sunlit elevated ridges get warmer golden-olive crest highlights
    const elevT = smoothstep(0.6, 4.4, cy);
    faceColor.lerp(sunlitCrest, elevT * 0.36);
    if (elevT > 0.52 && ndl > 0.15) {
      faceColor.lerp(goldenDry, (elevT - 0.52) * 0.45);
    }

    // Steep hillside faces reveal warm limestone/slate rock strata
    const rockT = smoothstep(0.26, 0.56, slope) * smoothstep(0.35, 1.5, cy);
    faceColor.lerp(cliffRock, rockT * 0.72);

    // Quarry pocket in lower-right turns rocky buff-grey
    const dQuarry = Math.hypot((cx - 24.5) * 0.85, (cz - 18.8) * 1.0);
    faceColor.lerp(cliffRock, (1 - smoothstep(4.5, 9.5, dQuarry)) * 0.82);

    // Riverbank channel -> wet dark silt bed + sandy gravel edge
    if (dRiver < 4.9) {
      const bankT = 1 - smoothstep(2.6, 4.9, dRiver);
      const bedT = 1 - smoothstep(1.2, 3.0, dRiver);
      faceColor.lerp(gravelBank, bankT * 0.72);
      faceColor.lerp(wetMud, bedT * 0.85);
    }

    // Subtle earthy AO darkening along roadsides and under hero factory/depots
    const roadEdgeAO = 1 - smoothstep(1.6, 3.6, dRoad);
    if (roadEdgeAO > 0.01) {
      faceColor.lerp(apronDirt, roadEdgeAO * 0.18);
    }

    // Baked hill-base crevice AO + crisp facet micro-variation
    const baseAO =
      cy > 0.05 && cy < 1.2 && slope > 0.12
        ? 0.84 + smoothstep(0.05, 1.2, cy) * 0.16
        : 1.0;
    const facetJitter = 0.91 + fine * 0.16;
    const sunShade = 0.9 + THREE.MathUtils.clamp(ndl * 0.24, -0.14, 0.22);

    // Dramatic localized storm-cell darkening in upper-left around Flexora when flooded
    if (isFlooded) {
      const dStorm = Math.hypot((cx + 21.0) * 0.95, (cz + 11.0) * 1.05);
      const stormMask = 1 - smoothstep(5.5, 17.5, dStorm);
      faceColor.lerp(stormTint, stormMask * 0.44);
    }

    // Distant horizon darkening vignette so focal valley pops brightly
    const dCenter = Math.hypot((cx + 2) * 0.022, (cz - 2) * 0.026);
    const vignette = 1 - smoothstep(0.75, 1.35, dCenter) * 0.18;

    const finalMul = baseAO * facetJitter * sunShade * vignette;
    const r = THREE.MathUtils.clamp(faceColor.r * finalMul, 0, 1);
    const g = THREE.MathUtils.clamp(faceColor.g * finalMul, 0, 1);
    const b = THREE.MathUtils.clamp(faceColor.b * finalMul, 0, 1);

    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = r;
      colors[(i + k) * 3 + 1] = g;
      colors[(i + k) * 3 + 2] = b;
    }
  }

  terrain.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return terrain;
}

export interface FieldPatchDef {
  pos: [number, number, number];
  size: [number, number];
  rotY: number;
  kind: "wheat" | "crop" | "fallow";
}

export const FIELD_PATCHES: FieldPatchDef[] = [
  { pos: [-12.0, 0.005, 10.6], size: [6.2, 4.4], rotY: 0.2, kind: "wheat" },
  { pos: [-23.4, 0.005, 19.8], size: [7.4, 5.2], rotY: 0.3, kind: "wheat" },
  { pos: [-16.2, 0.005, 22.8], size: [6.4, 4.4], rotY: 0.24, kind: "crop" },
  { pos: [15.4, 0.005, -13.0], size: [7.4, 5.0], rotY: -0.18, kind: "wheat" },
  { pos: [17.4, 0.005, 1.6], size: [6.8, 5.2], rotY: -0.14, kind: "crop" },
  { pos: [13.2, 0.005, 12.2], size: [5.4, 4.2], rotY: 0.12, kind: "fallow" },
  { pos: [2.2, 0.005, -23.0], size: [6.4, 4.2], rotY: -0.16, kind: "wheat" },
  { pos: [-27.8, 0.005, 0.4], size: [6.0, 4.4], rotY: 0.26, kind: "crop" },
  { pos: [-30.0, 0.005, 17.8], size: [6.8, 4.8], rotY: 0.34, kind: "crop" },
  { pos: [6.8, 0.005, 23.2], size: [6.6, 4.2], rotY: -0.1, kind: "wheat" },
  { pos: [4.2, 0.005, -7.2], size: [4.8, 3.6], rotY: -0.22, kind: "fallow" },
  { pos: [-19.4, 0.005, -21.2], size: [6.0, 4.0], rotY: 0.18, kind: "wheat" },
];

export function createMergedFieldGeometries() {
  const wheatParts: THREE.BufferGeometry[] = [];
  const cropParts: THREE.BufferGeometry[] = [];
  const fallowParts: THREE.BufferGeometry[] = [];
  const hedgeParts: THREE.BufferGeometry[] = [];
  const riverSamples = getRiverSamples2D();

  const rand = seededRandom(7741);
  for (const f of FIELD_PATCHES) {
    if (minDistToSamples(f.pos[0], f.pos[2], riverSamples) < 4.8) continue;
    const g = new THREE.PlaneGeometry(f.size[0], f.size[1], 1, 1);
    g.rotateX(-Math.PI / 2);
    g.rotateY(f.rotY);
    const fy = Math.max(-0.02, sampleTerrainHeight(f.pos[0], f.pos[2]) + 0.04);
    g.translate(f.pos[0], fy, f.pos[2]);
    if (f.kind === "wheat") wheatParts.push(g);
    else if (f.kind === "crop") cropParts.push(g);
    else fallowParts.push(g);

    // Subtle earthy rim & corner hay bales for grounded miniature farm feel
    const sinR = Math.sin(f.rotY);
    const cosR = Math.cos(f.rotY);
    if (f.kind === "wheat") {
      for (let b = 0; b < 3; b++) {
        const lx = -f.size[0] * 0.32 + b * 0.9 + (rand() - 0.5) * 0.3;
        const lz = -f.size[1] * 0.28 + (rand() - 0.5) * 0.5;
        const wx = f.pos[0] + lx * cosR - lz * sinR;
        const wz = f.pos[2] + lx * sinR + lz * cosR;
        if (minDistToSamples(wx, wz, riverSamples) < 3.8) continue;
        hedgeParts.push(
          coloredCyl(0.24, 0.24, 0.34, 7, wx, fy + 0.16, wz, "#d8b85a", {
            rx: Math.PI / 2,
            ry: f.rotY + b * 0.4,
            aoBottom: 0.78,
            aoTop: 1.06,
          }),
        );
      }
    }
    // Low hedge berm along one long edge
    const edgeOffsetZ = f.size[1] * 0.5 + 0.12;
    const ex = f.pos[0] - edgeOffsetZ * sinR;
    const ez = f.pos[2] + edgeOffsetZ * cosR;
    if (minDistToSamples(ex, ez, riverSamples) >= 4.0) {
      hedgeParts.push(
        coloredBox(f.size[0] * 0.92, 0.32, 0.34, ex, fy + 0.12, ez, "#4c6d27", {
          ry: f.rotY,
          aoBottom: 0.68,
          aoTop: 1.06,
        }),
      );
    }
  }

  return {
    wheat: mergeParts(wheatParts, false),
    crop: mergeParts(cropParts, false),
    fallow: mergeParts(fallowParts, false),
    details: mergeParts(hedgeParts, true),
  };
}

/**
 * Single vertex-colored merged landmark geometry: terraced limestone quarry with
 * tiny excavator + gravel mounds, and upper-right secondary industrial plant with striped stacks.
 */
export function createDetailedLandmarksGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // ── Limestone Quarry (lower-right framing landmark) ─────────
  parts.push(
    coloredBox(11.6, 0.16, 8.8, 23.6, 0.04, 18.6, "#a69e8c", { aoBottom: 0.85, aoTop: 1.0 }),
    // Stepped quarry rock strata tiers
    coloredBox(7.2, 1.35, 3.8, 25.4, 0.68, 15.8, "#948d7e", { ry: -0.18, aoBottom: 0.72, aoTop: 1.04 }),
    coloredBox(5.6, 1.35, 2.8, 26.2, 1.98, 15.2, "#a9a08d", { ry: -0.14, aoBottom: 0.78, aoTop: 1.08 }),
    coloredBox(3.8, 1.15, 2.0, 27.0, 3.15, 14.8, "#b7ae9a", { ry: -0.1, aoBottom: 0.84, aoTop: 1.1 }),
    paintGeometry(dodecPart(1.9, 22.8, 0.52, 16.4, 1.3, 0.62, 1.0), "#9f9787", { aoBottom: 0.7, aoTop: 1.08, sunBias: 0.15 }),
    paintGeometry(dodecPart(1.5, 27.4, 0.5, 19.6, 1.25, 0.56, 1.05), "#8c8475", { aoBottom: 0.72, aoTop: 1.06, sunBias: 0.15 }),
    // Quarry processing building & conveyor ramp
    coloredBox(3.8, 1.75, 2.4, 21.2, 0.92, 19.8, "#cfd4dc", { aoBottom: 0.74, aoTop: 1.04 }),
    coloredBox(3.96, 0.18, 2.56, 21.2, 1.84, 19.8, "#8c94a0"),
    coloredBox(3.6, 0.36, 0.08, 21.2, 1.28, 21.02, "#39414f"),
    coloredBox(0.95, 1.1, 0.08, 20.1, 0.62, 21.02, "#29303b"),
    coloredBox(2.8, 0.28, 0.42, 23.6, 1.25, 18.2, "#636a76", { rz: 0.34, ry: -0.3 }),
    // Twin quarry silos
    coloredCyl(0.56, 0.56, 2.5, 10, 19.1, 1.28, 19.8, "#bcc3cf", { aoBottom: 0.78, aoTop: 1.06 }),
    coloredCone(0.6, 0.44, 10, 19.1, 2.75, 19.8, "#949daa"),
    coloredCyl(0.56, 0.56, 2.5, 10, 20.2, 1.28, 20.7, "#c7ced9", { aoBottom: 0.78, aoTop: 1.06 }),
    coloredCone(0.6, 0.44, 10, 20.2, 2.75, 20.7, "#949daa"),
    // Tiny ochre quarry loader / excavator accent
    coloredBox(1.1, 0.52, 0.72, 24.4, 0.36, 19.4, "#e6a325", { ry: 0.5 }),
    coloredBox(0.18, 1.15, 0.18, 24.9, 0.9, 19.0, "#d18f19", { rz: -0.45, ry: 0.5 }),
  );

  // ── Upper-right Distant Industrial Plant ────────────────────
  const px = 11.4;
  const pz = -24.8;
  parts.push(
    coloredBox(8.6, 0.14, 5.8, px, 0.05, pz, "#8a9099"),
    coloredBox(4.6, 1.85, 2.6, px + 0.5, 0.96, pz, "#dce0e7", { aoBottom: 0.76, aoTop: 1.04 }),
    coloredBox(4.8, 0.16, 2.8, px + 0.5, 1.94, pz, "#798290"),
    coloredBox(4.3, 0.32, 0.08, px + 0.5, 1.28, pz + 1.32, "#354254"),
    coloredBox(2.2, 1.25, 1.8, px + 2.6, 0.66, pz + 0.8, "#cfd4dc", { aoBottom: 0.74, aoTop: 1.03 }),
    // Twin smokestacks with red/white safety bands
    coloredCyl(0.24, 0.36, 4.1, 10, px - 1.5, 2.08, pz - 0.6, "#c7cdd7"),
    coloredCyl(0.25, 0.27, 0.45, 10, px - 1.5, 3.65, pz - 0.6, "#d9503e"),
    coloredCyl(0.22, 0.33, 3.6, 10, px - 0.6, 1.82, pz - 0.6, "#cfd5df"),
    coloredCyl(0.23, 0.25, 0.42, 10, px - 0.6, 3.22, pz - 0.6, "#d9503e"),
    // Storage silos
    coloredCyl(0.55, 0.55, 2.1, 10, px - 2.6, 1.08, pz + 0.7, "#b6becb"),
    coloredCyl(0.55, 0.55, 2.1, 10, px - 2.6, 1.08, pz - 0.5, "#c4cbd6"),
  );

  return mergeParts(parts, true);
}

/**
 * Multi-lobed broadleaf tree template (single draw call via InstancedMesh).
 * Vertex colors store pure vertical/sunlit grayscale AO so instanceColor multiplies cleanly!
 */
export function createBroadleafTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paintGeometry(coloredCyl(0.11, 0.18, 1.0, 5, 0, 0.48, 0, "#ffffff"), "#8c6d50", {
      aoBottom: 0.55,
      aoTop: 0.85,
    }),
    paintGeometry(icoPart(0.84, 0, 1.38, 0, 1.08, 0.9, 1.02), "#dedede", {
      aoBottom: 0.6,
      aoTop: 1.08,
      sunBias: 0.18,
    }),
    paintGeometry(icoPart(0.56, 0.46, 1.24, 0.2, 1.0, 0.84, 0.96), "#d0d0d0", {
      aoBottom: 0.58,
      aoTop: 1.04,
      sunBias: 0.16,
    }),
    paintGeometry(icoPart(0.52, -0.44, 1.32, -0.16, 0.98, 0.88, 0.96), "#efefef", {
      aoBottom: 0.66,
      aoTop: 1.12,
      sunBias: 0.18,
    }),
  ];
  return mergeParts(parts, true);
}

/**
 * Stacked 3-tier conifer / pine tree template (single draw call via InstancedMesh).
 */
export function createConiferTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paintGeometry(coloredCyl(0.1, 0.17, 0.86, 5, 0, 0.42, 0, "#ffffff"), "#7a5e44", {
      aoBottom: 0.52,
      aoTop: 0.78,
    }),
    paintGeometry(coloredCone(0.9, 1.2, 5, 0, 1.18, 0, "#ffffff"), "#c8c8c8", {
      aoBottom: 0.58,
      aoTop: 1.02,
      sunBias: 0.18,
    }),
    paintGeometry(coloredCone(0.7, 1.08, 5, 0, 1.84, 0, "#ffffff"), "#dedede", {
      aoBottom: 0.64,
      aoTop: 1.06,
      sunBias: 0.18,
    }),
    paintGeometry(coloredCone(0.5, 0.94, 5, 0, 2.42, 0, "#ffffff"), "#f5f5f5", {
      aoBottom: 0.72,
      aoTop: 1.12,
      sunBias: 0.2,
    }),
  ];
  return mergeParts(parts, true);
}

/**
 * Low clustered shrub / bush template for riverbanks, roadsides, and woodland edges.
 */
export function createShrubClusterGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    paintGeometry(icoPart(0.46, 0, 0.26, 0, 1.2, 0.74, 1.05), "#e0e0e0", {
      aoBottom: 0.56,
      aoTop: 1.06,
      sunBias: 0.16,
    }),
    paintGeometry(icoPart(0.32, 0.34, 0.19, 0.14, 1.05, 0.72, 1.0), "#cfcfcf", {
      aoBottom: 0.54,
      aoTop: 1.02,
      sunBias: 0.15,
    }),
  ];
  return mergeParts(parts, true);
}

export interface PlantInstance {
  pos: [number, number, number];
  scale: number;
  rotY: number;
  color: string;
}

const BROADLEAF_PALETTE = [
  "#4c7726",
  "#5e8a2d",
  "#739933",
  "#84a33a",
  "#3f6920",
  "#96ab42",
  "#66842c",
];
const CONIFER_PALETTE = ["#2d5224", "#365f2a", "#416c30", "#274720", "#4b7533"];
const SHRUB_PALETTE = ["#4c7528", "#5f852e", "#6d8c34", "#3d6122", "#869939"];

/**
 * Generates ~760 richly clustered broadleaf trees, stacked conifers, and shrubs
 * grounded directly onto the sculpted heightfield while respecting roads, depots,
 * factory, river channel, fields, and quarry.
 */
export function generateRichValleyFoliage(depots: DepotPlacement[]): {
  broadleaf: PlantInstance[];
  conifers: PlantInstance[];
  shrubs: PlantInstance[];
} {
  const rand = seededRandom(2027);
  const riverSamples = getRiverSamples2D();
  const roadSamples = getFilmRoadSamples2D();

  const broadleaf: PlantInstance[] = [];
  const conifers: PlantInstance[] = [];
  const shrubs: PlantInstance[] = [];

  const isClear = (x: number, z: number, roadPad: number, riverPad: number): boolean => {
    if (Math.hypot(x - MAP_FACTORY_POS[0], z - MAP_FACTORY_POS[2]) < 8.6) return false;
    // Quarry & upper-right plant pads
    if (Math.hypot((x - 23.5) * 0.85, (z - 18.8) * 1.0) < 6.4) return false;
    if (Math.hypot((x - 11.4) * 0.9, (z + 24.8) * 1.15) < 5.0) return false;

    for (const d of depots) {
      const r = d.material === "film" ? 5.9 : 3.2;
      if (Math.hypot(x - d.pos[0], z - d.pos[2]) < r) return false;
    }
    if (minDistToSamples(x, z, riverSamples) < riverPad) return false;
    if (minDistToSamples(x, z, roadSamples) < roadPad) return false;

    for (const f of FIELD_PATCHES) {
      const dx = x - f.pos[0];
      const dz = z - f.pos[2];
      const c = Math.cos(-f.rotY);
      const s = Math.sin(-f.rotY);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      if (Math.abs(lx) < f.size[0] * 0.52 && Math.abs(lz) < f.size[1] * 0.52) return false;
    }
    return true;
  };

  for (let attempt = 0; attempt < 2200 && broadleaf.length + conifers.length < 360; attempt++) {
    const x = -40 + rand() * 76;
    const z = -30 + rand() * 60;
    if (!isClear(x, z, 2.35, 3.65)) continue;

    // Natural clumping using fbm density threshold
    const grove = fbm2D(x * 0.14 + 3.2, z * 0.14 + 7.4, 2);
    if (grove < 0.34 && rand() > 0.25) continue;

    const y = sampleTerrainHeight(x, z);
    const stormCool = x < -14 && z < -4;
    const wantConifer = y > 1.2 || (z < -8 && rand() > 0.38) || rand() < 0.36;

    if (wantConifer) {
      const col = stormCool && rand() > 0.35
        ? CONIFER_PALETTE[3]
        : CONIFER_PALETTE[Math.floor(rand() * CONIFER_PALETTE.length)];
      conifers.push({
        pos: [x, y - 0.08, z],
        scale: 0.8 + rand() * 0.72,
        rotY: rand() * Math.PI * 2,
        color: col,
      });
    } else {
      const col = stormCool && rand() > 0.35
        ? BROADLEAF_PALETTE[4]
        : BROADLEAF_PALETTE[Math.floor(rand() * BROADLEAF_PALETTE.length)];
      broadleaf.push({
        pos: [x, y - 0.08, z],
        scale: 0.76 + rand() * 0.68,
        rotY: rand() * Math.PI * 2,
        color: col,
      });
    }
  }

  // Shrubs hugging roadsides, riverbanks, field margins, and hill skirts
  for (let attempt = 0; attempt < 900 && shrubs.length < 150; attempt++) {
    const x = -38 + rand() * 72;
    const z = -28 + rand() * 56;
    if (!isClear(x, z, 1.9, 2.95)) continue;
    const y = sampleTerrainHeight(x, z);
    shrubs.push({
      pos: [x, y - 0.04, z],
      scale: 0.6 + rand() * 0.72,
      rotY: rand() * Math.PI * 2,
      color: SHRUB_PALETTE[Math.floor(rand() * SHRUB_PALETTE.length)],
    });
  }

  return { broadleaf, conifers, shrubs };
}

export function getHeroDepotPlacements(): DepotPlacement[] {
  return Object.values(SUPPLIER_PLACEMENTS);
}
