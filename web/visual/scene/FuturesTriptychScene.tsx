import { useEffect, useMemo, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { branchViewAt, type BeaconStatus } from "../futuresModel";
import { useVisualStore } from "../store";
import { futuresBridge } from "./futuresBridge";
import { getFactoryGeometries } from "./TorrentPump";

/**
 * Parallel Futures triptych.
 *
 * One THREE.Scene, one WebGLRenderer, one <canvas>. Every frame the scene is
 * re-posed for branch A, B and C in turn and drawn into that branch's DOM
 * window with gl.setViewport + gl.setScissor. All geometry, materials and
 * procedural textures are shared; only dynamic nodes (WIP pumps, beacons,
 * truck, forklift, wrapper, assembly arm, film rolls) are re-posed between passes.
 */

const BG = "#18191d";
const PUMP_SCALE = 1.42;
const QUEUE_HEAD_X = 7.8;
const PUMP_PITCH = 1.24;
const MAX_QUEUE = 14;
const CONVEYOR_Y = 1.1;
const BEACON_HEX: Record<BeaconStatus, string> = {
  green: "#2ee887",
  amber: "#ffb924",
  red: "#f43f3f",
};

// ───────────────────────── geometry helpers ─────────────────────────

interface ColoredPart {
  geo: THREE.BufferGeometry;
  color: string;
}

function cleanGeo(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g.clone();
  if (!out.attributes.normal) out.computeVertexNormals();
  for (const k of Object.keys(out.attributes)) {
    if (k !== "position" && k !== "normal") out.deleteAttribute(k);
  }
  return out;
}

function mergeColored(parts: ColoredPart[]): THREE.BufferGeometry {
  const prepared = parts.map(({ geo, color }) => {
    const g = cleanGeo(geo);
    geo.dispose();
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
  if (!merged) throw new Error("Futures bay geometry merge failed");
  return merged;
}

const box = (
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: string,
  ry = 0,
): ColoredPart => ({
  geo: new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y, z),
  color,
});

const cyl = (
  rt: number,
  rb: number,
  h: number,
  x: number,
  y: number,
  z: number,
  color: string,
  seg = 10,
  rotX = 0,
  rotZ = 0,
): ColoredPart => ({
  geo: new THREE.CylinderGeometry(rt, rb, h, seg)
    .rotateX(rotX)
    .rotateZ(rotZ)
    .translate(x, y, z),
  color,
});

function seeded(seedValue: number) {
  let s = seedValue;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

// ───────────────────────── procedural textures ─────────────────────────

function createConcreteFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const rnd = seeded(90210);

  // Warm sunlit industrial concrete base
  ctx.fillStyle = "#9c9992";
  ctx.fillRect(0, 0, size, size);

  // Subtle trowel mottled clouds for warm variation
  for (let i = 0; i < 420; i += 1) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 18 + rnd() * 52;
    const bright = rnd() > 0.5;
    ctx.fillStyle = bright
      ? `rgba(225, 218, 204, ${(0.03 + rnd() * 0.045).toFixed(3)})`
      : `rgba(82, 79, 74, ${(0.03 + rnd() * 0.05).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine mineral grain speckles
  for (let i = 0; i < 2400; i += 1) {
    const x = rnd() * size;
    const y = rnd() * size;
    const light = rnd() > 0.45;
    ctx.fillStyle = light ? "rgba(255,250,240,0.08)" : "rgba(45,42,38,0.08)";
    ctx.fillRect(x, y, 2, 2);
  }

  // Concrete slab expansion joints (4x4 grid)
  ctx.strokeStyle = "rgba(68, 65, 60, 0.24)";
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

  // Faint lighter bevel highlight next to joints
  ctx.strokeStyle = "rgba(245, 240, 232, 0.14)";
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
  tex.repeat.set(5, 4);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createWallTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  const rnd = seeded(4411);

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#ece8df");
  grad.addColorStop(0.55, "#dcd7cd");
  grad.addColorStop(0.84, "#c6c4be");
  grad.addColorStop(1, "#a7a6a1");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Faint vertical precast concrete seams
  ctx.strokeStyle = "rgba(70, 68, 64, 0.14)";
  ctx.lineWidth = 2;
  for (let x = 64; x < w; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  // Subtle surface variation
  for (let i = 0; i < 600; i += 1) {
    ctx.fillStyle =
      rnd() > 0.5 ? "rgba(255,252,245,0.06)" : "rgba(65,62,56,0.05)";
    ctx.fillRect(rnd() * w, rnd() * h, 4 + rnd() * 12, 3 + rnd() * 8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createContactShadowTex(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;
  const grad = ctx.createRadialGradient(c, c, size * 0.08, c, c, c);
  grad.addColorStop(0, "rgba(32, 27, 22, 0.48)");
  grad.addColorStop(0.52, "rgba(32, 27, 22, 0.24)");
  grad.addColorStop(0.82, "rgba(32, 27, 22, 0.07)");
  grad.addColorStop(1, "rgba(32, 27, 22, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function radialTexture(kind: "glow" | "ring"): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;
  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  if (kind === "glow") {
    grad.addColorStop(0, "rgba(255,255,255,1)");
    grad.addColorStop(0.28, "rgba(255,255,255,0.52)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
  } else {
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(0.58, "rgba(255,255,255,0.04)");
    grad.addColorStop(0.77, "rgba(255,255,255,0.9)");
    grad.addColorStop(0.87, "rgba(255,255,255,0.38)");
    grad.addColorStop(1, "rgba(255,255,255,0)");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ───────────────────────── architectural & prop builders ─────────────────────────

function rackParts(
  cx: number,
  cz: number,
  width: number,
  rotY: number,
  rnd: () => number,
): ColoredPart[] {
  const parts: ColoredPart[] = [];
  const h = 4.45;
  const depth = 1.35;
  const local: ColoredPart[] = [];
  for (const sx of [-width / 2, 0, width / 2]) {
    for (const sz of [-depth / 2, depth / 2]) {
      local.push(box(0.14, h, 0.14, sx, h / 2, sz, "#1b2b6b"));
      local.push(box(0.24, 0.08, 0.24, sx, 0.04, sz, "#262b34"));
    }
    // Diagonal bracing between uprights
    local.push(box(0.06, 0.06, depth, sx, 1.1, 0, "#243782"));
    local.push(box(0.06, 0.06, depth, sx, 2.35, 0, "#243782"));
    local.push(box(0.06, 0.06, depth, sx, 3.55, 0, "#243782"));
  }
  for (const y of [0.52, 1.72, 2.92, 4.12]) {
    for (const sz of [-depth / 2, depth / 2]) {
      local.push(box(width + 0.08, 0.15, 0.1, 0, y, sz, "#ff7900"));
    }
    // Wire decking bar
    local.push(box(width - 0.1, 0.05, depth - 0.16, 0, y - 0.04, 0, "#4e5563"));
  }
  const cartonPalette = [
    "#d4a870",
    "#c19058",
    "#e0bd88",
    "#b0804b",
    "#7c828d",
    "#5d6470",
  ];
  for (const y of [0.58, 1.78, 2.98]) {
    for (const sx of [-width / 4, width / 4]) {
      // Timber pallet slat under cartons
      local.push(box(width * 0.42, 0.1, 1.08, sx, y + 0.05, 0, "#b88d59"));
      const count = 2;
      for (let k = 0; k < count; k += 1) {
        const bw = 0.72 + rnd() * 0.28;
        const bh = 0.62 + rnd() * 0.38;
        const bd = 0.72 + rnd() * 0.22;
        const color = cartonPalette[Math.floor(rnd() * cartonPalette.length)];
        const px = sx + (k - 0.5) * 0.86;
        local.push(box(bw, bh, bd, px, y + 0.1 + bh / 2, 0, color));
        // Shipping tape stripe on cardboard cartons
        if (!color.startsWith("#7") && !color.startsWith("#5")) {
          local.push(
            box(bw + 0.01, 0.07, 0.14, px, y + 0.1 + bh - 0.08, 0, "#ead0a8"),
          );
        }
      }
    }
  }
  const m = new THREE.Matrix4()
    .makeTranslation(cx, 0, cz)
    .multiply(new THREE.Matrix4().makeRotationY(rotY));
  for (const p of local) {
    p.geo.applyMatrix4(m);
    parts.push(p);
  }
  return parts;
}

function workerParts(
  x: number,
  z: number,
  ry: number,
  withClipboard = false,
): ColoredPart[] {
  const local: ColoredPart[] = [
    // Boots
    box(0.14, 0.1, 0.26, -0.1, 0.05, 0.04, "#23252c"),
    box(0.14, 0.1, 0.26, 0.1, 0.05, 0.04, "#23252c"),
    // Dark navy trousers
    box(0.16, 0.74, 0.19, -0.09, 0.45, 0, "#1f2b47"),
    box(0.16, 0.74, 0.19, 0.09, 0.45, 0, "#1f2b47"),
    // Orange high-vis vest torso + reflective silver stripes
    box(0.46, 0.66, 0.3, 0, 1.13, 0, "#ff760c"),
    box(0.48, 0.07, 0.32, 0, 0.99, 0, "#dfe6ef"),
    box(0.48, 0.06, 0.32, 0, 1.19, 0, "#dfe6ef"),
    // Blue shirt collar / arms
    box(0.13, 0.52, 0.13, -0.3, 1.13, 0.02, "#294170"),
    box(0.13, 0.52, 0.13, 0.3, 1.13, withClipboard ? 0.14 : 0.02, "#294170"),
    // Head + yellow hard hat with brim
    {
      geo: new THREE.SphereGeometry(0.16, 9, 7).translate(0, 1.66, 0),
      color: "#deb089",
    },
    {
      geo: new THREE.SphereGeometry(
        0.195,
        9,
        5,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.55,
      ).translate(0, 1.71, 0),
      color: "#ffd12e",
    },
    cyl(0.24, 0.24, 0.035, 0, 1.7, 0.02, "#ffd12e", 10),
  ];
  if (withClipboard) {
    local.push(box(0.22, 0.03, 0.28, 0.18, 1.07, 0.28, "#3e3a34"));
    local.push(box(0.18, 0.035, 0.22, 0.18, 1.08, 0.28, "#f7f8fa"));
  }
  const m = new THREE.Matrix4()
    .makeTranslation(x, 0, z)
    .multiply(new THREE.Matrix4().makeRotationY(ry));
  local.forEach((p) => p.geo.applyMatrix4(m));
  return local;
}

function buildEnvShellGeometry(): THREE.BufferGeometry {
  const rnd = seeded(20260518);
  const parts: ColoredPart[] = [];

  // Safety aisle floor stripes & zebra crosswalk (sits on textured concrete slab)
  parts.push(box(58, 0.02, 0.19, 1, 0.011, 2.8, "#efc733"));
  parts.push(box(58, 0.02, 0.19, 1, 0.011, -2.7, "#efc733"));
  parts.push(box(58, 0.02, 0.19, 1, 0.011, 7.6, "#efc733"));
  parts.push(box(0.19, 0.02, 34, -12.6, 0.011, 1, "#efc733"));
  parts.push(box(0.19, 0.02, 34, 12.2, 0.011, 1, "#efc733"));
  // Crisp white zebra crosswalk
  for (let i = 0; i < 6; i += 1) {
    parts.push(box(0.42, 0.02, 2.1, -6.2 + i * 0.85, 0.012, 8.85, "#f0f2f5"));
  }

  // Clean sawtooth skylight roof bays peeking behind upper back wall (zero protruding cones)
  for (let i = 0; i < 7; i += 1) {
    const sx = -15.2 + i * 5.2;
    const roofBay = new THREE.BoxGeometry(4.9, 0.22, 5.2)
      .rotateZ(0.32)
      .translate(sx, 8.2, -13.6);
    parts.push({ geo: roofBay, color: "#eeebe4" });
    const gableStrip = new THREE.BoxGeometry(0.18, 1.55, 5.0)
      .translate(sx - 2.3, 8.35, -13.6);
    parts.push({ geo: gableStrip, color: "#c9d4d8" });
  }

  // Back wall trim, dado, recessed steel-mullioned clerestory windows, fans, pilasters
  parts.push(box(52, 1.35, 0.72, 2, 0.675, -10.98, "#94989f"));
  parts.push(box(52, 0.14, 0.78, 2, 1.36, -10.95, "#6b7078"));
  parts.push(box(52, 0.56, 0.76, 2, 7.25, -10.94, "#ff7900"));
  parts.push(box(52, 0.18, 0.82, 2, 7.62, -10.92, "#e8e4dc"));
  // Overhead galvanized steel conduit pipe
  parts.push(cyl(0.08, 0.08, 48, 2, 6.45, -10.52, "#8f96a2", 8, 0, Math.PI / 2));

  for (let i = 0; i < 7; i += 1) {
    const wx = -14.2 + i * 5.2;
    // Recessed window surround + dark glazing + mullions + sunlit sill
    parts.push(box(3.55, 1.48, 0.24, wx, 5.15, -10.64, "#747a84"));
    parts.push(box(3.32, 1.26, 0.14, wx, 5.15, -10.6, "#4d6d75"));
    parts.push(box(3.34, 0.07, 0.2, wx, 5.15, -10.55, "#dde2e8"));
    for (const mx of [-1.1, 0, 1.1]) {
      parts.push(box(0.07, 1.26, 0.2, wx + mx, 5.15, -10.55, "#dde2e8"));
    }
    parts.push(box(3.64, 0.12, 0.34, wx, 4.4, -10.56, "#f0ece4"));
    // Circular exhaust fan housing + dark blades
    if (i < 6) {
      const fx = wx + 2.6;
      parts.push(cyl(0.5, 0.5, 0.24, fx, 5.25, -10.55, "#464d58", 12, Math.PI / 2));
      parts.push(cyl(0.38, 0.38, 0.27, fx, 5.25, -10.52, "#2a2f38", 12, Math.PI / 2));
      parts.push(box(0.68, 0.08, 0.28, fx, 5.25, -10.48, "#6a7280"));
      parts.push(box(0.08, 0.68, 0.28, fx, 5.25, -10.48, "#6a7280"));
    }
  }
  for (let i = 0; i < 9; i += 1) {
    parts.push(box(0.52, 7.6, 0.44, -16.8 + i * 5.2, 3.8, -10.58, "#c2bfb8"));
  }
  // Wall electrical junction box between racks
  parts.push(box(1.15, 1.55, 0.45, 3.4, 2.3, -10.42, "#9ca2ad"));
  parts.push(box(0.95, 1.35, 0.06, 3.4, 2.3, -10.18, "#bcc2cc"));
  parts.push(box(0.18, 0.12, 0.08, 3.1, 2.75, -10.15, "#ff7900"));

  // Right (east) wall dado, orange fascia, windows, pilasters
  parts.push(box(0.72, 1.35, 40, 17.38, 0.675, 1, "#94989f"));
  parts.push(box(0.76, 0.56, 40, 17.34, 7.25, 1, "#ff7900"));
  for (let i = 0; i < 5; i += 1) {
    const wz = -7 + i * 5.2;
    parts.push(box(0.24, 1.48, 3.55, 17.04, 5.15, wz, "#747a84"));
    parts.push(box(0.14, 1.26, 3.32, 17.0, 5.15, wz, "#4d6d75"));
    parts.push(box(0.2, 0.07, 3.34, 16.95, 5.15, wz, "#dde2e8"));
  }

  // Racking: back wall, east wall, AND near foreground right rack (matches 05-futures.png depth!)
  for (const x of [-13.2, -8.5, -3.8, 0.9]) {
    parts.push(...rackParts(x, -9.2, 4.15, 0, rnd));
  }
  parts.push(...rackParts(6.4, -9.2, 4.15, 0, rnd));
  parts.push(...rackParts(15.4, 3.6, 4.15, Math.PI / 2, rnd));
  // Near foreground right rack framing the lower-right corner
  parts.push(...rackParts(13.2, 8.6, 3.85, Math.PI / 2, rnd));

  // Conveyor frame + safety yellow guardrail + stanchions
  for (const z of [-0.88, 0.88]) {
    parts.push(box(20.8, 0.24, 0.16, 0.1, 0.98, z, "#9ea7b4"));
  }
  parts.push(box(20.8, 0.26, 1.24, 0.1, 0.58, 0, "#313744"));
  for (let x = -9.4; x <= 9.8; x += 3.8) {
    for (const z of [-0.8, 0.8]) {
      parts.push(box(0.16, 0.92, 0.16, x, 0.46, z, "#ebb71e"));
      parts.push(box(0.28, 0.06, 0.28, x, 0.03, z, "#2a2f38"));
    }
  }
  parts.push(box(20.8, 0.1, 0.1, 0.1, 1.32, 1.38, "#f0bf26"));
  for (let x = -9.4; x <= 9.8; x += 3.8) {
    parts.push(box(0.1, 0.56, 0.1, x, 1.06, 1.38, "#f0bf26"));
  }

  // West control cabinet + recessed screen + beacon pole
  parts.push(box(1.5, 2.55, 1.15, -11.5, 1.275, -0.35, "#dfe2e7"));
  parts.push(box(1.54, 0.18, 1.18, -11.5, 0.09, -0.35, "#424854"));
  parts.push(box(0.86, 0.54, 0.06, -11.5, 1.62, 0.24, "#202b3a"));
  parts.push(box(0.68, 0.36, 0.07, -11.5, 1.62, 0.25, "#3b7685"));
  parts.push(box(0.16, 0.16, 0.05, -11.82, 1.06, 0.23, "#52e7cb"));
  parts.push(box(0.16, 0.16, 0.05, -11.56, 1.06, 0.23, "#ff7900"));
  parts.push(cyl(0.055, 0.055, 2.15, -11.5, 3.6, 0.18, "#262b33", 8));
  parts.push(cyl(0.19, 0.21, 0.14, -11.5, 4.46, 0.18, "#2a2f38", 12));

  // Stretch-wrapper cell gantry
  for (const x of [-1.45, 1.45]) {
    for (const z of [-1.25, 1.25]) {
      parts.push(box(0.16, 3.3, 0.16, 10.6 + x, 1.65, z, "#c9d0da"));
    }
  }
  for (const z of [-1.25, 1.25]) {
    parts.push(box(3.06, 0.16, 0.16, 10.6, 3.3, z, "#c9d0da"));
  }
  for (const x of [-1.45, 1.45]) {
    parts.push(box(0.16, 0.16, 2.66, 10.6 + x, 3.3, 0, "#c9d0da"));
  }
  parts.push(box(1.15, 1.65, 0.44, 10.7, 0.825, 1.36, "#d4d8df"));
  parts.push(box(0.62, 0.42, 0.06, 10.7, 1.28, 1.6, "#253040"));
  parts.push(box(0.16, 0.16, 0.08, 10.7, 0.85, 1.6, "#ff7900"));
  parts.push(cyl(1.42, 1.42, 0.12, 10.6, 0.1, 0, "#4e5562", 22));
  parts.push(cyl(0.055, 0.055, 1.15, 12.05, 3.85, -1.25, "#262b33", 8));
  parts.push(cyl(0.19, 0.21, 0.14, 12.05, 4.48, -1.25, "#2a2f38", 12));

  // Film roll staging pallet (east)
  parts.push(box(2.9, 0.16, 1.6, 13.8, 0.08, -3.0, "#b88d59"));

  // Floor crew with varied poses & foreman clipboard
  parts.push(...workerParts(-9.1, 3.6, 0.75, true));
  parts.push(...workerParts(7.3, 3.4, 3.15, false));
  parts.push(...workerParts(-5.8, -2.5, 0.35, false));
  parts.push(...workerParts(12.2, 6.2, 3.8, true));

  // Warm clustered shrubs outside the lower-left bay corner
  parts.push({
    geo: new THREE.SphereGeometry(1.15, 9, 7).translate(-11.2, 0.65, 8.6),
    color: "#5f882a",
  });
  parts.push({
    geo: new THREE.SphereGeometry(0.86, 9, 7).translate(-9.9, 0.5, 9.2),
    color: "#7aa032",
  });
  parts.push({
    geo: new THREE.SphereGeometry(0.75, 9, 7).translate(-12.2, 0.45, 7.6),
    color: "#4d7020",
  });

  return mergeColored(parts);
}

function buildTruckGeometry(): THREE.BufferGeometry {
  const wheel = (x: number, y: number, z: number) => [
    cyl(0.47, 0.47, 0.34, x, y, z, "#1f2228", 14, Math.PI / 2),
    cyl(0.24, 0.24, 0.37, x, y, z, "#b8c0cc", 12, Math.PI / 2),
  ];
  const parts: ColoredPart[] = [
    // Chassis + underframe
    box(6.5, 0.34, 2.25, 0, 0.64, 0, "#242830"),
    // Cargo box + vertical panel ribs + silver roof trim
    box(4.65, 2.78, 2.42, 1.02, 2.2, 0, "#f26b14"),
    box(4.68, 0.12, 2.46, 1.02, 3.62, 0, "#dde2eb"),
    box(4.68, 0.12, 2.46, 1.02, 0.88, 0, "#c8560d"),
    // Rib seams on cargo sides
    ...[-0.6, 0.4, 1.4, 2.4].map((rx) =>
      box(0.06, 2.55, 2.46, rx, 2.22, 0, "#dc5e0f"),
    ),
    // Detailed cab + roof fairing + tinted windows + mirrors + grille + lights
    box(1.82, 2.08, 2.22, -2.22, 1.78, 0, "#f57219"),
    box(1.36, 0.5, 2.1, -2.05, 3.0, 0, "#f57219"),
    box(0.08, 0.86, 1.92, -3.14, 2.1, 0, "#293b4d"),
    box(0.96, 0.72, 0.08, -2.35, 2.1, -1.11, "#293b4d"),
    box(0.96, 0.72, 0.08, -2.35, 2.1, 1.11, "#293b4d"),
    box(0.14, 0.42, 0.08, -2.85, 2.0, -1.22, "#252930"),
    box(0.14, 0.42, 0.08, -2.85, 2.0, 1.22, "#252930"),
    // Grille + bumper + headlights
    box(0.1, 0.55, 1.32, -3.15, 1.25, 0, "#272b33"),
    box(0.22, 0.36, 2.28, -3.14, 0.82, 0, "#2d323c"),
    box(0.1, 0.2, 0.32, -3.15, 1.06, -0.78, "#fff2bc"),
    box(0.1, 0.2, 0.32, -3.15, 1.06, 0.78, "#fff2bc"),
    ...wheel(-2.12, 0.47, -1.14),
    ...wheel(-2.12, 0.47, 1.14),
    ...wheel(1.85, 0.47, -1.14),
    ...wheel(1.85, 0.47, 1.14),
  ];
  return mergeColored(parts);
}

function buildForkliftGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [
    box(1.74, 0.86, 1.2, 0.42, 0.62, 0, "#f5b81d"),
    box(0.22, 0.68, 1.18, 1.28, 0.62, 0, "#252830"),
    box(1.36, 0.1, 1.14, 0.38, 2.04, 0, "#23262e"),
    cyl(0.09, 0.11, 0.22, 0.88, 2.18, 0, "#ffb629", 10),
    // Seated operator
    box(0.4, 0.56, 0.44, 0.45, 1.28, 0, "#ff760c"),
    box(0.42, 0.06, 0.46, 0.45, 1.22, 0, "#dfe6ef"),
    {
      geo: new THREE.SphereGeometry(0.17, 9, 7).translate(0.43, 1.72, 0),
      color: "#deb089",
    },
    {
      geo: new THREE.SphereGeometry(
        0.2,
        9,
        5,
        0,
        Math.PI * 2,
        0,
        Math.PI * 0.55,
      ).translate(0.43, 1.76, 0),
      color: "#ffd12e",
    },
    box(0.52, 0.2, 0.72, 0.45, 0.98, 0, "#2b2f38"),
  ];
  for (const [x, z] of [
    [-0.22, -0.52],
    [-0.22, 0.52],
    [0.98, -0.52],
    [0.98, 0.52],
  ]) {
    parts.push(box(0.09, 1.1, 0.09, x, 1.5, z, "#23262e"));
  }
  for (const z of [-0.36, 0.36]) {
    parts.push(box(0.13, 2.3, 0.13, -0.52, 1.4, z, "#272b33"));
  }
  for (const z of [-0.28, 0.28]) {
    parts.push(box(1.3, 0.07, 0.14, -1.16, 0.25, z, "#454c59"));
  }
  for (const [x, z] of [
    [-0.26, -0.62],
    [-0.26, 0.62],
    [1.02, -0.62],
    [1.02, 0.62],
  ]) {
    parts.push(cyl(0.28, 0.28, 0.24, x, 0.28, z, "#1d1f24", 12, Math.PI / 2));
    parts.push(cyl(0.14, 0.14, 0.27, x, 0.28, z, "#8e96a4", 10, Math.PI / 2));
  }
  return mergeColored(parts);
}

function buildWrappedPalletGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [
    box(1.32, 0.14, 1.32, 0, 0.07, 0, "#b88d59"),
    box(1.18, 1.24, 1.18, 0, 0.76, 0, "#dcbb90"),
  ];
  // White stretch-film bands wrapping stacked boxes
  for (const y of [0.34, 0.64, 0.94, 1.22]) {
    parts.push(box(1.23, 0.09, 1.23, 0, y, 0, "#f5f7fa"));
  }
  return mergeColored(parts);
}

function buildArmGeometries() {
  const base = mergeColored([
    box(1.56, 0.36, 1.56, 0, 0.18, 0, "#434955"),
    cyl(0.52, 0.6, 0.72, 0, 0.66, 0, "#ff7900", 14),
  ]);
  const upper = mergeColored([
    cyl(0.32, 0.32, 0.72, 0, 0, 0, "#ff7900", 12, 0, Math.PI / 2),
    box(0.46, 2.35, 0.5, 0, 1.175, 0, "#ff7900"),
    box(0.18, 1.3, 0.54, 0, 1.2, 0, "#292e36"),
  ]);
  const fore = mergeColored([
    cyl(0.28, 0.28, 0.62, 0, 0, 0, "#292e36", 12, 0, Math.PI / 2),
    box(0.38, 0.4, 2.02, 0, 0.05, 1.01, "#ff8b22"),
    box(0.62, 0.16, 0.52, 0, 0.0, 2.12, "#292e36"),
    box(0.1, 0.5, 0.1, -0.2, -0.3, 2.12, "#292e36"),
    box(0.1, 0.5, 0.1, 0.2, -0.3, 2.12, "#292e36"),
  ]);
  return { base, upper, fore };
}

function buildPumpGeometry(): THREE.BufferGeometry {
  const g = getFactoryGeometries();
  const at = (src: THREE.BufferGeometry, x: number, y: number, z: number) =>
    src.clone().translate(x, y, z);
  return mergeColored([
    { geo: g.baseSteel.clone(), color: "#323845" },
    { geo: at(g.voluteOrange, -0.46, 0.54, 0), color: "#f6620a" },
    { geo: at(g.voluteBores, -0.46, 0.54, 0), color: "#20242c" },
    { geo: at(g.gasket, -0.33, 0.54, 0), color: "#1f232b" },
    { geo: at(g.motorBody, 0.42, 0.54, 0), color: "#2c323d" },
    { geo: at(g.motorFins, 0.42, 0.54, 0), color: "#4c5464" },
    { geo: at(g.motorCover, 0.42, 0.54, 0), color: "#3a404c" },
  ]);
}

// ───────────────────────── scene object ─────────────────────────

interface Rig {
  root: THREE.Group;
  pumps: THREE.InstancedMesh;
  truck: THREE.Mesh;
  truckShadow: THREE.Mesh;
  forklift: THREE.Group;
  forkLoad: THREE.Mesh;
  wrapGroup: THREE.Group;
  crate: THREE.Mesh;
  filmSleeve: THREE.Mesh;
  wrapRing: THREE.Mesh;
  carriage: THREE.Mesh;
  armUpper: THREE.Group;
  armFore: THREE.Group;
  rolls: THREE.Mesh[];
  beaconMat: THREE.MeshBasicMaterial;
  glowMat: THREE.SpriteMaterial;
  ringMat: THREE.MeshBasicMaterial;
  rollers: THREE.InstancedMesh;
  dispose: () => void;
}

function buildRig(): Rig {
  const root = new THREE.Group();
  root.name = "futures-bay";
  const owned: Array<{ dispose: () => void }> = [];
  const own = <T extends { dispose: () => void }>(o: T): T => {
    owned.push(o);
    return o;
  };

  // Textured warm concrete floor slab
  const floorTex = own(createConcreteFloorTexture());
  const floorMat = own(new THREE.MeshLambertMaterial({ map: floorTex }));
  const floorMesh = new THREE.Mesh(own(new THREE.BoxGeometry(72, 0.4, 54)), floorMat);
  floorMesh.position.set(0, -0.2, 0);
  floorMesh.name = "bay-floor";
  root.add(floorMesh);

  // Textured warm plaster walls (back + east)
  const wallTex = own(createWallTexture());
  const wallMat = own(new THREE.MeshLambertMaterial({ map: wallTex }));
  const backWall = new THREE.Mesh(own(new THREE.BoxGeometry(52, 8.0, 0.6)), wallMat);
  backWall.position.set(2, 4, -11);
  root.add(backWall);
  const eastWall = new THREE.Mesh(own(new THREE.BoxGeometry(0.6, 8.0, 40)), wallMat);
  eastWall.position.set(17.4, 4, 1);
  root.add(eastWall);

  // Merged architectural shell, racks, conveyor, workers, shrubs
  const lambert = own(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const envMesh = new THREE.Mesh(own(buildEnvShellGeometry()), lambert);
  envMesh.name = "bay-shell";
  root.add(envMesh);

  // Soft baked contact shadows (one shared texture + one instanced mesh = 1 draw call!)
  const aoTex = own(createContactShadowTex());
  const aoMat = own(
    new THREE.MeshBasicMaterial({
      map: aoTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    }),
  );
  const aoGeo = own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const staticShadows: Array<[number, number, number, number]> = [
    [-13.2, -9.2, 5.2, 2.5],
    [-8.5, -9.2, 5.2, 2.5],
    [-3.8, -9.2, 5.2, 2.5],
    [0.9, -9.2, 5.2, 2.5],
    [6.4, -9.2, 5.2, 2.5],
    [15.4, 3.6, 2.5, 5.2],
    [13.2, 8.6, 2.5, 4.8],
    // Conveyor shadow strip
    [0.1, 0, 23.0, 3.4],
    // West cabinet & wrapper cell
    [-11.5, -0.35, 3.0, 2.6],
    [10.6, 0, 4.2, 4.2],
    // Film staging pallet
    [13.8, -3.0, 3.9, 2.6],
    // Robot base
    [-4.2, -3.5, 2.8, 2.8],
    // Workers
    [-9.1, 3.6, 1.3, 1.3],
    [7.3, 3.4, 1.3, 1.3],
    [-5.8, -2.5, 1.3, 1.3],
    [12.2, 6.2, 1.3, 1.3],
    // Shrubs
    [-11.0, 8.5, 4.4, 3.4],
  ];
  const aoInst = new THREE.InstancedMesh(aoGeo, aoMat, staticShadows.length);
  const tmp = new THREE.Object3D();
  staticShadows.forEach(([x, z, sx, sz], i) => {
    tmp.position.set(x, 0.025, z);
    tmp.scale.set(sx, 1, sz);
    tmp.updateMatrix();
    aoInst.setMatrixAt(i, tmp.matrix);
  });
  aoInst.instanceMatrix.needsUpdate = true;
  root.add(aoInst);

  // Conveyor rollers
  const rollerGeo = own(
    new THREE.CylinderGeometry(0.08, 0.08, 1.6, 8).rotateX(Math.PI / 2),
  );
  const rollerMat = own(new THREE.MeshLambertMaterial({ color: "#cfd6e2" }));
  const rollers = new THREE.InstancedMesh(rollerGeo, rollerMat, 30);
  for (let i = 0; i < 30; i += 1) {
    tmp.position.set(-9.7 + i * 0.68, 1.0, 0);
    tmp.scale.set(1, 1, 1);
    tmp.updateMatrix();
    rollers.setMatrixAt(i, tmp.matrix);
  }
  rollers.instanceMatrix.needsUpdate = true;
  rollers.frustumCulled = false;
  root.add(rollers);

  // Pumps (WIP queue + moving units) — single instanced draw per pass
  const pumpGeo = own(buildPumpGeometry());
  const pumps = new THREE.InstancedMesh(pumpGeo, lambert, MAX_QUEUE + 4);
  pumps.name = "torrent-p100-queue";
  pumps.frustumCulled = false;
  pumps.count = 0;
  root.add(pumps);

  // Truck + dynamic ground shadow
  const truck = new THREE.Mesh(own(buildTruckGeometry()), lambert);
  truck.name = "dispatch-truck";
  truck.position.set(-5.0, 0.02, 5.7);
  truck.rotation.y = Math.PI * 0.94;
  truck.scale.setScalar(0.95);
  root.add(truck);

  const truckShadow = new THREE.Mesh(aoGeo, aoMat);
  truckShadow.position.set(-5.0, 0.03, 5.8);
  truckShadow.rotation.y = Math.PI * 0.94;
  truckShadow.scale.set(7.6, 1, 3.6);
  root.add(truckShadow);

  // Forklift + wrapped pallet + dynamic ground shadow
  const forklift = new THREE.Group();
  forklift.name = "dispatch-forklift";
  forklift.add(new THREE.Mesh(own(buildForkliftGeometry()), lambert));
  const forkLoad = new THREE.Mesh(own(buildWrappedPalletGeometry()), lambert);
  forkLoad.position.set(-1.2, 0.34, 0);
  forklift.add(forkLoad);
  const forkShadow = new THREE.Mesh(aoGeo, aoMat);
  forkShadow.position.set(-0.25, 0.03, 0);
  forkShadow.scale.set(4.0, 1, 2.2);
  forklift.add(forkShadow);
  forklift.position.set(2.8, 0.02, 5.6);
  forklift.rotation.y = 0.42;
  forklift.scale.setScalar(1.1);
  root.add(forklift);

  // Stretch-wrapper activity
  const wrapGroup = new THREE.Group();
  wrapGroup.position.set(10.6, 0.16, 0);
  const crate = new THREE.Mesh(own(buildWrappedPalletGeometry()), lambert);
  crate.name = "pallet-on-turntable";
  wrapGroup.add(crate);
  const filmMat = own(
    new THREE.MeshBasicMaterial({
      color: "#f4f8fb",
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const filmSleeve = new THREE.Mesh(
    own(new THREE.CylinderGeometry(1.0, 1.0, 1.48, 18, 1, true)),
    filmMat,
  );
  filmSleeve.position.y = 0.78;
  wrapGroup.add(filmSleeve);
  root.add(wrapGroup);

  const carriage = new THREE.Mesh(
    own(
      mergeColored([
        box(0.14, 3.05, 0.14, 0, 1.52, 0, "#cfd5df"),
        cyl(0.32, 0.32, 0.92, 0.35, 1.52, 0, "#f6f8fa", 16),
        box(0.42, 0.14, 0.42, 0.18, 1.02, 0, "#59606d"),
      ]),
    ),
    lambert,
  );
  carriage.position.set(12.0, 0.3, -0.9);
  root.add(carriage);

  // Assembly robot arm
  const armGeos = buildArmGeometries();
  own(armGeos.base);
  own(armGeos.upper);
  own(armGeos.fore);
  const armBase = new THREE.Mesh(armGeos.base, lambert);
  armBase.position.set(-4.2, 0, -3.5);
  root.add(armBase);
  const armUpper = new THREE.Group();
  armUpper.position.set(-4.2, 1.1, -3.5);
  armUpper.add(new THREE.Mesh(armGeos.upper, lambert));
  const armFore = new THREE.Group();
  armFore.position.set(0, 2.35, 0);
  armFore.add(new THREE.Mesh(armGeos.fore, lambert));
  armUpper.add(armFore);
  root.add(armUpper);

  // Film stock rolls (visible count = remaining film cover)
  const rollGeo = own(
    new THREE.CylinderGeometry(0.54, 0.54, 1.3, 16).translate(0, 0.78, 0),
  );
  const rollMat = own(new THREE.MeshLambertMaterial({ color: "#f1f3f6" }));
  const rolls: THREE.Mesh[] = [
    [13.0, -3.35],
    [14.6, -3.35],
    [13.8, -2.55],
  ].map(([x, z]) => {
    const m = new THREE.Mesh(rollGeo, rollMat);
    m.position.set(x, 0.12, z);
    root.add(m);
    return m;
  });

  // Beacons + crisp normal-blended rings + active orange wrapper highlight
  const beaconMat = own(new THREE.MeshBasicMaterial({ color: BEACON_HEX.green }));
  const lampGeo = own(new THREE.CylinderGeometry(0.21, 0.21, 0.46, 14));
  const glowTex = own(radialTexture("glow"));
  const ringTex = own(radialTexture("ring"));

  const wrapRingMat = own(
    new THREE.MeshBasicMaterial({
      map: ringTex,
      color: "#ff9d00",
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    }),
  );
  const wrapRingGeo = own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  const wrapRing = new THREE.Mesh(wrapRingGeo, wrapRingMat);
  wrapRing.position.set(10.6, 0.08, 0);
  wrapRing.scale.setScalar(4.8);
  wrapRing.visible = false;
  root.add(wrapRing);

  const glowMat = own(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: BEACON_HEX.green,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  const ringMat = own(
    new THREE.MeshBasicMaterial({
      map: ringTex,
      color: BEACON_HEX.green,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    }),
  );
  const ringGeo = own(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
  for (const [x, y, z, ringSize] of [
    [-11.5, 4.74, 0.18, 4.0],
    [12.05, 4.76, -1.25, 4.9],
  ] as const) {
    const lamp = new THREE.Mesh(lampGeo, beaconMat);
    lamp.position.set(x, y, z);
    root.add(lamp);
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(x, y, z);
    glow.scale.setScalar(2.4);
    root.add(glow);
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(x, 0.05, z === 0.18 ? 0.9 : 0);
    ring.scale.setScalar(ringSize);
    root.add(ring);
  }

  return {
    root,
    pumps,
    truck,
    truckShadow,
    forklift,
    forkLoad,
    wrapGroup,
    crate,
    filmSleeve,
    wrapRing,
    carriage,
    armUpper,
    armFore,
    rolls,
    beaconMat,
    glowMat,
    ringMat,
    rollers,
    dispose: () => owned.forEach((o) => o.dispose()),
  };
}

// ───────────────────────── camera & frame loop ─────────────────────────

const BASE_AZIMUTH = -0.82;
const PITCH = 0.56;
const DIST = 42;
const TARGET = new THREE.Vector3(1.6, 1.45, -0.3);
const FIT_H = 13.6;
const FIT_W = 22.4;

function poseCamera(
  cam: THREE.OrthographicCamera,
  w: number,
  h: number,
  yaw: number,
  zoom: number,
) {
  const aspect = w / h;
  const viewH = Math.max(FIT_H, FIT_W / aspect) / zoom;
  cam.left = (-viewH * aspect) / 2;
  cam.right = (viewH * aspect) / 2;
  cam.top = viewH / 2;
  cam.bottom = -viewH / 2;
  cam.near = 0.5;
  cam.far = 140;
  const az = BASE_AZIMUTH + yaw;
  cam.position.set(
    TARGET.x + DIST * Math.sin(az) * Math.cos(PITCH),
    TARGET.y + DIST * Math.sin(PITCH),
    TARGET.z + DIST * Math.cos(az) * Math.cos(PITCH),
  );
  cam.lookAt(TARGET);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Euler();

function setPump(mesh: THREE.InstancedMesh, i: number, x: number, z = 0) {
  _p.set(x, CONVEYOR_Y + 0.085, z);
  _e.set(0, Math.PI / 2, 0);
  _q.setFromEuler(_e);
  _s.setScalar(PUMP_SCALE);
  _m.compose(_p, _q, _s);
  mesh.setMatrixAt(i, _m);
}

function poseBranch(rig: Rig, index: number, time: number, reduced: boolean) {
  const branch = futuresBridge.branches[index];
  if (!branch) return;
  const v = branchViewAt(
    branch,
    futuresBridge.minute,
    futuresBridge.target,
    futuresBridge.material,
  );
  const t = reduced ? 0 : time;
  const green = v.status === "green";

  // WIP queue backed up proportionally against the packaging station
  const inst = rig.pumps;
  let count = 0;
  if (v.wip > 0) {
    const n =
      v.wip <= 6
        ? v.wip
        : Math.min(MAX_QUEUE, Math.max(6, Math.round((v.wip / 40) * MAX_QUEUE)));
    for (let k = 0; k < n; k += 1) {
      setPump(inst, count++, QUEUE_HEAD_X - k * PUMP_PITCH);
    }
    if (v.flowing && !reduced) {
      const phase = (t * 0.35) % 1;
      setPump(inst, 0, QUEUE_HEAD_X + 0.85 * Math.sin(phase * Math.PI));
    }
  } else if (v.flowing) {
    const span = 16.5;
    for (let k = 0; k < 3; k += 1) {
      const travel = reduced ? k * 5.2 : t * 0.9 + k * 5.5;
      setPump(inst, count++, -8.2 + (((travel % span) + span) % span));
    }
  } else {
    setPump(inst, count++, -4.0);
    setPump(inst, count++, -1.4);
  }
  inst.count = count;
  inst.instanceMatrix.needsUpdate = true;

  // Beacons
  const hex = BEACON_HEX[v.status];
  rig.beaconMat.color.set(hex);
  rig.glowMat.color.set(hex);
  rig.ringMat.color.set(hex);
  const pulse = reduced
    ? 1
    : 0.88 + 0.12 * Math.sin(time * (v.status === "red" ? 6 : 3));
  rig.glowMat.opacity = 0.88 * pulse;
  rig.ringMat.opacity = (v.status === "green" ? 0.36 : 0.62) * pulse;

  // Dispatch: truck + loaded forklift + active wrapper glow ring when flowing smoothly
  const dispatching = green && v.flowing;
  rig.truck.visible = dispatching;
  rig.truckShadow.visible = dispatching;
  rig.forklift.visible = dispatching;
  rig.forkLoad.visible = true;
  rig.forklift.position.x = 2.8 + (reduced ? 0 : Math.sin(time * 0.6) * 0.65);

  // Stretch wrapper
  rig.wrapGroup.visible = v.flowing || v.wip > 0;
  rig.crate.rotation.y = reduced ? 0.4 : time * (v.flowing ? 1.6 : 0.0);
  rig.filmSleeve.visible = v.flowing;
  rig.wrapRing.visible = dispatching;
  rig.wrapRing.scale.setScalar(
    4.75 + (reduced ? 0 : Math.sin(time * 2.2) * 0.22),
  );
  rig.carriage.position.y = v.flowing
    ? 0.3 + (reduced ? 0.6 : 0.55 + 0.55 * Math.sin(time * 1.8))
    : 0.3;

  // Assembly arm
  const assembling = v.prev !== null && v.frame.assembled > v.prev.assembled;
  const sway =
    reduced || !assembling ? 0.25 : 0.25 + Math.sin(time * 1.5) * 0.35;
  rig.armUpper.rotation.set(0.55 + sway * 0.4, 0, 0);
  rig.armFore.rotation.x = -1.0 - sway * 0.5;

  // Film stock rolls
  const cover = v.filmCoverDays;
  const rolls =
    cover === null ? 3 : cover <= 0.05 ? 0 : cover < 1 ? 1 : cover < 2.5 ? 2 : 3;
  rig.rolls.forEach((m, i) => {
    m.visible = i < rolls;
  });
}

export function FuturesTriptychScene() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const updatePerf = useVisualStore((s) => s.updatePerf);
  const rig = useMemo(() => buildRig(), []);
  const cameras = useMemo(
    () =>
      [0, 1, 2].map(() => new THREE.OrthographicCamera(-1, 1, 1, -1, 0.5, 140)),
    [],
  );
  const sampleRef = useRef({ frames: 0, at: performance.now() });

  useEffect(() => {
    const prevBg = scene.background;
    const prevShadowAuto = gl.shadowMap.autoUpdate;
    gl.shadowMap.autoUpdate = false;
    scene.background = new THREE.Color("#b8b3a8");
    scene.add(rig.root);
    const prevAuto = gl.info.autoReset;
    gl.info.autoReset = false;
    return () => {
      scene.remove(rig.root);
      scene.background = prevBg;
      gl.shadowMap.autoUpdate = prevShadowAuto;
      gl.info.autoReset = prevAuto;
      gl.setScissorTest(false);
      const size = gl.getSize(new THREE.Vector2());
      gl.setViewport(0, 0, size.x, size.y);
      rig.dispose();
    };
  }, [gl, scene, rig]);

  // Priority > 0 hands rendering to this component: three scissored passes per frame.
  useFrame((state) => {
    const canvas = gl.domElement;
    const cr = canvas.getBoundingClientRect();
    const size = gl.getSize(new THREE.Vector2());
    const reduced = futuresBridge.reduced;
    const time = state.clock.elapsedTime;

    gl.info.reset();
    gl.setScissorTest(false);
    gl.setViewport(0, 0, size.x, size.y);
    gl.setClearColor(BG, 1);
    gl.clear();

    const draws: number[] = [0, 0, 0];
    const tris: number[] = [0, 0, 0];
    let painted = 0;
    for (let i = 0; i < 3; i += 1) {
      const pane = futuresBridge.panes[i];
      if (!pane.el || !futuresBridge.branches[i]) continue;
      const r = pane.el.getBoundingClientRect();
      const x0 = Math.max(r.left, cr.left);
      const x1 = Math.min(r.right, cr.right);
      const y0 = Math.max(r.top, cr.top);
      const y1 = Math.min(r.bottom, cr.bottom);
      if (x1 - x0 < 2 || y1 - y0 < 2) continue;
      const fullW = Math.max(2, r.width);
      const fullH = Math.max(2, r.height);
      poseBranch(rig, i, time, reduced);
      const cam = cameras[i];
      poseCamera(cam, fullW, fullH, pane.cam.yaw, pane.cam.zoom);
      const vx = x0 - cr.left;
      const vy = size.y - (y1 - cr.top);
      const vw = x1 - x0;
      const vh = y1 - y0;
      const fullX = r.left - cr.left;
      const fullY = size.y - (r.bottom - cr.top);
      gl.setViewport(fullX, fullY, fullW, fullH);
      gl.setScissor(vx, vy, vw, vh);
      gl.setScissorTest(true);
      const c0 = gl.info.render.calls;
      const t0 = gl.info.render.triangles;
      gl.render(scene, cam);
      draws[i] = gl.info.render.calls - c0;
      tris[i] = gl.info.render.triangles - t0;
      painted += 1;
    }
    gl.setScissorTest(false);

    const s = sampleRef.current;
    s.frames += 1;
    const now = performance.now();
    if (now - s.at >= 500) {
      const fps = Math.round((s.frames * 1000) / (now - s.at));
      s.frames = 0;
      s.at = now;
      const perf = futuresBridge.perf;
      perf.fps = fps;
      perf.drawCalls = gl.info.render.calls;
      perf.triangles = gl.info.render.triangles;
      perf.geometries = gl.info.memory.geometries;
      perf.textures = gl.info.memory.textures;
      perf.perPaneDraws = draws;
      perf.perPaneTriangles = tris;
      perf.paneCount = painted;
      updatePerf({
        fps,
        drawCalls: perf.drawCalls,
        triangles: perf.triangles,
        geometries: perf.geometries,
        textures: perf.textures,
      });
      const ctx = gl.getContext();
      const dbg = ctx.getExtension("WEBGL_debug_renderer_info");
      window.__FORGE_PERF__ = {
        fps,
        drawCalls: perf.drawCalls,
        triangles: perf.triangles,
        geometries: perf.geometries,
        textures: perf.textures,
        cameraZoom: Number(futuresBridge.panes[0].cam.zoom.toFixed(2)),
        cameraPos: [0, 0, 0],
        target: [TARGET.x, TARGET.y, TARGET.z],
        webglRenderer: dbg
          ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
          : String(ctx.getParameter(ctx.RENDERER)),
        webglVendor: dbg
          ? String(ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL))
          : String(ctx.getParameter(ctx.VENDOR)),
        mode: "futures",
        viewports: painted,
        perPaneDraws: draws,
        perPaneTriangles: tris,
      };
    }
  }, 1);

  return (
    <>
      <hemisphereLight args={["#fdf5e8", "#8f8272", 1.45]} />
      <directionalLight position={[-18, 28, 16]} intensity={2.15} color="#ffe8c4" />
      <directionalLight position={[18, 12, 16]} intensity={0.55} color="#c9d8ec" />
    </>
  );
}
