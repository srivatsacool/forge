import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export interface ColoredGeometryPart {
  geo: THREE.BufferGeometry;
  color: string;
}

function seededRandom(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * Merges static colored sub-geometries into a single draw call while preserving
 * vertex normals and dropping unused attributes. Input geometries are disposed.
 */
export function mergeColoredParts(
  parts: ColoredGeometryPart[],
): THREE.BufferGeometry {
  const prepared = parts.map(({ geo, color }) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) {
      if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    }
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    return g;
  });
  const merged = mergeGeometries(prepared, false);
  prepared.forEach((g) => g.dispose());
  if (!merged) throw new Error("FactoryDetail geometry merge failed");
  return merged;
}

export const detailBox = (
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: string,
  ry = 0,
  rz = 0,
): ColoredGeometryPart => ({
  geo: new THREE.BoxGeometry(w, h, d).rotateY(ry).rotateZ(rz).translate(x, y, z),
  color,
});

export const detailCyl = (
  rt: number,
  rb: number,
  h: number,
  x: number,
  y: number,
  z: number,
  color: string,
  seg = 10,
  rx = 0,
  rz = 0,
): ColoredGeometryPart => ({
  geo: new THREE.CylinderGeometry(rt, rb, h, seg)
    .rotateX(rx)
    .rotateZ(rz)
    .translate(x, y, z),
  color,
});

/**
 * Slate-teal reflective industrial clerestory glazing with diagonal sky sheen,
 * dark steel perimeter frame, crisp mullions, and subtle top soffit shadow.
 * Eliminates flat "black cutout" factory windows.
 */
export function createWarmWindowTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  // Reflective slate-teal sky gradient
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#4c6a7d");
  grad.addColorStop(0.28, "#7da1b6");
  grad.addColorStop(0.62, "#a9c5d3");
  grad.addColorStop(1, "#6f8d9e");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle diagonal daylight sheen streaks
  ctx.save();
  ctx.fillStyle = "rgba(255, 250, 236, 0.28)";
  ctx.beginPath();
  ctx.moveTo(w * 0.08, h);
  ctx.lineTo(w * 0.28, 0);
  ctx.lineTo(w * 0.42, 0);
  ctx.lineTo(w * 0.22, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = "rgba(255, 252, 245, 0.18)";
  ctx.beginPath();
  ctx.moveTo(w * 0.56, h);
  ctx.lineTo(w * 0.72, 0);
  ctx.lineTo(w * 0.80, 0);
  ctx.lineTo(w * 0.64, h);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Top soffit ambient shadow
  const topShadow = ctx.createLinearGradient(0, 0, 0, 22);
  topShadow.addColorStop(0, "rgba(28, 34, 42, 0.45)");
  topShadow.addColorStop(1, "rgba(28, 34, 42, 0)");
  ctx.fillStyle = topShadow;
  ctx.fillRect(0, 0, w, 22);

  // Crisp steel mullions & transom bar
  ctx.fillStyle = "#e3e6eb";
  ctx.fillRect(0, h * 0.52, w, 5);
  for (let i = 1; i < 4; i += 1) {
    ctx.fillRect((w * i) / 4 - 2.5, 0, 5, h);
  }
  // Thin inner frame shadow edge
  ctx.strokeStyle = "#323a46";
  ctx.lineWidth = 6;
  ctx.strokeRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Weathered warm sunlit charcoal asphalt texture with mineral aggregate speckles,
 * faint tire wear lanes, and subtle surface variation.
 */
export function createWarmAsphaltTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const rnd = seededRandom(7331);

  ctx.fillStyle = "#4b4c50";
  ctx.fillRect(0, 0, size, size);

  // Soft warm dust patches
  for (let i = 0; i < 160; i += 1) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 10 + rnd() * 28;
    ctx.fillStyle =
      rnd() > 0.5
        ? `rgba(110, 108, 104, ${(0.05 + rnd() * 0.06).toFixed(3)})`
        : `rgba(42, 43, 47, ${(0.06 + rnd() * 0.07).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine stone aggregate grain
  for (let i = 0; i < 2200; i += 1) {
    const x = rnd() * size;
    const y = rnd() * size;
    ctx.fillStyle =
      rnd() > 0.45 ? "rgba(180,178,172,0.14)" : "rgba(28,30,34,0.18)";
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Warm sunlit industrial concrete slab texture with trowel variation,
 * mineral speckles, and slab expansion joints.
 */
export function createWarmFactoryFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const rnd = seededRandom(55123);

  ctx.fillStyle = "#c8c3ba";
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 420; i += 1) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 18 + rnd() * 54;
    ctx.fillStyle =
      rnd() > 0.48
        ? `rgba(246, 240, 228, ${(0.05 + rnd() * 0.06).toFixed(3)})`
        : `rgba(116, 108, 98, ${(0.04 + rnd() * 0.05).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 2400; i += 1) {
    ctx.fillStyle =
      rnd() > 0.5 ? "rgba(255,250,240,0.09)" : "rgba(65,58,50,0.08)";
    ctx.fillRect(rnd() * size, rnd() * size, 2, 2);
  }

  // Expansion joint grid
  ctx.strokeStyle = "rgba(86, 80, 72, 0.22)";
  ctx.lineWidth = 2;
  for (let g = 0; g <= size; g += size / 4) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(size, g);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(252, 246, 236, 0.18)";
  ctx.lineWidth = 1;
  for (let g = 2; g < size; g += size / 4) {
    ctx.beginPath();
    ctx.moveTo(g, 0);
    ctx.lineTo(g, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, g);
    ctx.lineTo(size, g);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Architectural precast concrete wall texture with soft vertical daylight gradient
 * and subtle panel seam lines.
 */
export function createWarmWallTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rnd = seededRandom(8842);

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#f2eee6");
  grad.addColorStop(0.65, "#e6e1d7");
  grad.addColorStop(1, "#cecac2");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(92, 86, 78, 0.12)";
  ctx.lineWidth = 2;
  for (let x = 64; x < w; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let i = 0; i < 400; i += 1) {
    ctx.fillStyle =
      rnd() > 0.5 ? "rgba(255,252,244,0.06)" : "rgba(80,75,68,0.04)";
    ctx.fillRect(rnd() * w, rnd() * h, 6 + rnd() * 14, 4 + rnd() * 10);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
