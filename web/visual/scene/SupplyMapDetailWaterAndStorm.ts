import * as THREE from "three";
import { RIVER_WAYPOINTS, createCurveFromWaypoints } from "./supplyMapData";
import {
  boxPart,
  coloredBox,
  coloredCyl,
  dodecPart,
  icoPart,
  mergeParts,
  paintGeometry,
  seededRandom,
} from "./SupplyMapDetailUtils";

/**
 * Animated GLSL shader material for the winding river and high-energy floodwater.
 * Renders deep slate-teal channels, flowing current streaks, rocky bank foam,
 * and turbulent whitewater surge approaching and exiting the flooded bridge.
 */
export function createFloodWaterMaterial(isFlooded: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    uniforms: {
      uTime: { value: 0 },
      uFlooded: { value: isFlooded ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uFlooded;
      void main() {
        vUv = uv;
        vec3 pos = position;
        float wave = sin(uv.y * 5.0 - uTime * (2.6 + uFlooded * 2.2) + uv.x * 9.0) * (0.03 + uFlooded * 0.045);
        pos.y += wave;
        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uFlooded;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        float flowSpeed = mix(0.65, 1.9, uFlooded);
        float y1 = vUv.y * 5.2 - uTime * flowSpeed;
        float y2 = vUv.y * 9.8 - uTime * flowSpeed * 1.42;

        // Lightweight analytic dual-wave ripples (much faster than multi-octave sin-hash noise on integrated GPUs)
        float w1 = sin(vUv.x * 16.0 + sin(y1 * 1.1) * 1.4) * cos(y1 * 1.7 + vUv.x * 5.0);
        float w2 = sin(vUv.x * 29.0 - y2 * 1.3) * sin(y2 * 1.9 + vUv.x * 8.0);
        float ripple = clamp(0.5 + w1 * 0.28 + w2 * 0.22, 0.0, 1.0);

        // Edge proximity for shallow turquoise tint and crisp rocky shoreline foam
        float edge = min(vUv.x, 1.0 - vUv.x);
        float bankMask = 1.0 - smoothstep(0.0, 0.22, edge);
        float foamEdge = (1.0 - smoothstep(0.0, 0.075 + ripple * 0.055, edge)) * (0.65 + uFlooded * 0.32);

        // Deep river center -> rich cerulean mid-depth -> shallow teal edge
        vec3 deepCol = mix(vec3(0.08, 0.31, 0.44), vec3(0.06, 0.24, 0.36), uFlooded);
        vec3 midCol = mix(vec3(0.14, 0.48, 0.62), vec3(0.17, 0.50, 0.64), uFlooded);
        vec3 shallowCol = vec3(0.38, 0.69, 0.79);
        vec3 col = mix(deepCol, midCol, smoothstep(0.24, 0.76, ripple));
        col = mix(col, shallowCol, bankMask * 0.55);

        // Crisp flowing whitewater current streaks
        float s1 = smoothstep(0.58, 0.88, 0.5 + 0.5 * sin(vUv.x * 22.0 + sin(y1 * 0.7) * 1.8) * sin(y1 * 0.9 + vUv.x * 4.0));
        float s2 = smoothstep(0.64, 0.92, 0.5 + 0.5 * cos(vUv.x * 34.0 - y2 * 0.65));
        col = mix(col, vec3(0.89, 0.96, 1.0), (s1 * 0.32 + s2 * 0.22) * (0.55 + uFlooded * 0.62));

        // Churned whitewater rapids directly around the flooded bridge crossing (-12.2, -1.8)
        float dBridge = length(vWorldPos.xz - vec2(-12.2, -1.8));
        float rapidsMask = (1.0 - smoothstep(1.1, 5.8, dBridge)) * uFlooded;
        float rapidsWave = smoothstep(0.38, 0.82, ripple + 0.16 * sin(y2 * 1.6));
        col = mix(col, vec3(0.93, 0.98, 1.0), rapidsMask * rapidsWave * 0.76);

        // Subtle cool overcast darkening beneath the NW storm anvil
        float dStorm = length(vWorldPos.xz - vec2(-20.0, -11.0));
        float stormDark = (1.0 - smoothstep(4.5, 13.5, dStorm)) * uFlooded;
        col *= mix(1.0, 0.76, stormDark);

        // Specular sun shimmer on sunlit eastern bend
        float shimmer = pow(ripple, 5.0) * (1.0 - stormDark * 0.8) * 0.3;
        col += vec3(0.96, 0.98, 1.0) * shimmer;

        // Crisp frothy bank foam
        col = mix(col, vec3(0.93, 0.98, 1.0), foamEdge * 0.85);

        gl_FragColor = vec4(col, 0.94);
      }
    `,
  });
}

/**
 * Animated GLSL shader material for the cascading waterfall pouring off the flooded bridge deck
 * and overtopping sheet surging across the asphalt.
 */
export function createFloodCascadeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float vnoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      void main() {
        float t1 = vUv.y * 9.0 + uTime * 4.8;
        float s1 = 0.5 + 0.5 * sin(vUv.x * 26.0 + sin(t1 * 0.6)) * sin(t1);
        float s2 = 0.5 + 0.5 * cos(vUv.x * 42.0 - t1 * 1.15);
        float streak = smoothstep(0.28, 0.78, s1 * 0.6 + s2 * 0.4);

        // Soft feathered horizontal edges so cascade blends cleanly into piers
        float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
        float verticalFade = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.9, vUv.y);

        vec3 waterCol = mix(vec3(0.42, 0.74, 0.86), vec3(0.95, 0.99, 1.0), streak);
        float alpha = (0.48 + streak * 0.48) * edgeFade * mix(0.65, 1.0, verticalFade);
        gl_FragColor = vec4(waterCol, alpha);
      }
    `,
  });
}

/**
 * Animated radial churning plunge-pool foam rings below the flooded bridge spillway.
 */
export function createFoamPoolMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      uniform float uTime;

      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float angle = atan(p.y, p.x);
        float swirl = sin(r * 18.0 - uTime * 4.5 + sin(angle * 4.0) * 1.4) * 0.5 + 0.5;
        float ring = smoothstep(0.25, 0.82, swirl) * (1.0 - smoothstep(0.45, 1.0, r));
        float core = 1.0 - smoothstep(0.0, 0.52, r);
        float alpha = clamp(core * 0.55 + ring * 0.52, 0.0, 0.9);
        vec3 col = mix(vec3(0.62, 0.88, 0.96), vec3(0.96, 0.99, 1.0), clamp(ring + core * 0.45, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/**
 * Curved spillway waterfall ribbon descending smoothly from bridge deck edge into riverbed pool.
 */
export function createWaterfallCascadeGeometry(width = 4.6, drop = 0.38): THREE.BufferGeometry {
  const segX = 12;
  const segY = 10;
  const g = new THREE.PlaneGeometry(width, 1, segX, segY);
  const pos = g.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const u = g.getAttribute("uv").getX(i);
    const v = g.getAttribute("uv").getY(i); // 1 top (deck) -> 0 bottom (river)
    const t = 1 - v;
    const x = (u - 0.5) * width;
    const y = 0.31 - t * t * drop;
    const z = 1.62 + t * 1.15;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Detailed vertex-colored concrete & steel east-crossing bridge (1 draw call!).
 * Includes deep piers, girder underside, wet asphalt deck, curbs, abutment wing-walls,
 * steel guardrails, and folded posts.
 */
export function createDetailedBridgeGeometry(isFlooded: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const deckCol = isFlooded ? "#3f4652" : "#515864";
  const concreteCol = "#c6c8ce";
  const curbCol = "#dfe3ea";
  const pierCol = isFlooded ? "#888e96" : "#a2a6ad";

  // Main asphalt road deck across bridge (local top at y = 0.27 -> world y = 0.37)
  parts.push(
    coloredBox(8.6, 0.22, 2.8, 0, 0.16, 0, deckCol, { aoBottom: 0.78, aoTop: 1.0 }),
    // Concrete structural underside slab + girders
    coloredBox(8.4, 0.18, 3.32, 0, 0.0, 0, concreteCol, { aoBottom: 0.65, aoTop: 0.96 }),
    coloredBox(8.1, 0.2, 0.3, 0, -0.14, -1.15, pierCol),
    coloredBox(8.1, 0.2, 0.3, 0, -0.14, 0.0, pierCol),
    coloredBox(8.1, 0.2, 0.3, 0, -0.14, 1.15, pierCol),
    // Deep concrete river piers extending below riverbed
    coloredBox(0.72, 1.25, 3.45, -2.55, -0.68, 0, pierCol, { aoBottom: 0.56, aoTop: 0.96 }),
    coloredBox(0.72, 1.25, 3.45, 0.0, -0.68, 0, pierCol, { aoBottom: 0.56, aoTop: 0.96 }),
    coloredBox(0.72, 1.25, 3.45, 2.55, -0.68, 0, pierCol, { aoBottom: 0.56, aoTop: 0.96 }),
    // Pointed pier cutwaters upstream (-Z)
    coloredBox(0.54, 1.15, 0.54, -2.55, -0.66, -1.78, pierCol, { ry: Math.PI / 4 }),
    coloredBox(0.54, 1.15, 0.54, 0.0, -0.66, -1.78, pierCol, { ry: Math.PI / 4 }),
    coloredBox(0.54, 1.15, 0.54, 2.55, -0.66, -1.78, pierCol, { ry: Math.PI / 4 }),
    // Approach abutment wing walls anchoring bridge into terrain banks
    coloredBox(1.25, 0.72, 3.9, -4.15, -0.14, 0, "#b5b8c0", { aoBottom: 0.65, aoTop: 1.0 }),
    coloredBox(1.25, 0.72, 3.9, 4.15, -0.14, 0, "#b5b8c0", { aoBottom: 0.65, aoTop: 1.0 }),
    // Concrete curb edges
    coloredBox(8.6, 0.28, 0.3, 0, 0.36, -1.52, curbCol),
    coloredBox(8.6, 0.28, 0.3, 0, 0.36, 1.52, curbCol),
    // Steel guardrail top rails
    coloredBox(8.4, 0.07, 0.08, 0, 0.76, -1.56, "#69717e"),
    coloredBox(8.4, 0.07, 0.08, 0, 0.76, 1.56, "#69717e"),
  );

  // Guardrail posts along both sides
  for (let px = -3.8; px <= 3.85; px += 1.28) {
    parts.push(
      coloredBox(0.11, 0.42, 0.11, px, 0.59, -1.56, "#58606d"),
      coloredBox(0.11, 0.42, 0.11, px, 0.59, 1.56, "#58606d"),
    );
  }

  return mergeParts(parts, true);
}

/**
 * Flood debris logs, striped road barricade legs/rails, and glowing amber warning beacons.
 */
export function createBridgeFloodProps() {
  const debrisParts: THREE.BufferGeometry[] = [];
  const logSpecs: Array<[number, number, number, number, number]> = [
    [-1.4, 0.16, 2.55, 1.9, 0.32],
    [0.2, 0.14, 2.95, 1.65, -0.26],
    [1.65, 0.16, 2.48, 2.05, 0.42],
    [-0.5, 0.18, -2.18, 1.7, 0.18],
    [1.1, 0.17, -2.05, 1.45, -0.3],
    [2.1, 0.14, 3.2, 1.2, 0.6],
  ];
  for (const [lx, ly, lz, len, ry] of logSpecs) {
    debrisParts.push(
      coloredCyl(0.11, 0.14, len, 6, lx, ly, lz, "#684a31", {
        rx: Math.PI / 2,
        ry,
        aoBottom: 0.62,
        aoTop: 1.02,
      }),
    );
  }

  // Barricade frames (legs + top rails) - textured striped boards sit separately in 1 draw
  const frameParts: THREE.BufferGeometry[] = [];
  for (const bx of [-3.55, 3.55]) {
    frameParts.push(
      coloredBox(0.1, 0.76, 0.1, bx, 0.54, -1.12, "#454c57"),
      coloredBox(0.1, 0.76, 0.1, bx, 0.54, 0.0, "#454c57"),
      coloredBox(0.1, 0.76, 0.1, bx, 0.54, 1.12, "#454c57"),
      coloredBox(0.45, 0.08, 0.14, bx, 0.32, -1.12, "#353b45"),
      coloredBox(0.45, 0.08, 0.14, bx, 0.32, 1.12, "#353b45"),
    );
  }

  const stripeBoards = mergeParts(
    [
      boxPart(0.14, 0.26, 2.7, -3.55, 0.76, 0),
      boxPart(0.14, 0.18, 2.7, -3.55, 0.46, 0),
      boxPart(0.14, 0.26, 2.7, 3.55, 0.76, 0),
      boxPart(0.14, 0.18, 2.7, 3.55, 0.46, 0),
    ],
    false,
  );

  const lamps = mergeParts(
    [
      coloredCyl(0.1, 0.1, 0.16, 8, -3.55, 0.98, -0.82, "#ffb629"),
      coloredCyl(0.1, 0.1, 0.16, 8, -3.55, 0.98, 0.82, "#ffb629"),
      coloredCyl(0.1, 0.1, 0.16, 8, 3.55, 0.98, -0.82, "#ffb629"),
      coloredCyl(0.1, 0.1, 0.16, 8, 3.55, 0.98, 0.82, "#ffb629"),
    ],
    true,
  );

  return {
    driftwood: mergeParts(debrisParts, true),
    frames: mergeParts(frameParts, true),
    stripeBoards,
    lamps,
  };
}

/**
 * Generates layered brooding storm anvil cloud as a single vertex-colored merged mesh:
 * flat dark slate underside + sculpted cool-lit billowing puffs + subtle warm eastern rim.
 */
export function createStormCloudGeometry(): THREE.BufferGeometry {
  const puffs: Array<[number, number, number, number, number, number, string]> = [
    // Heavy flat dark anvil base (brooding slate-indigo)
    [-21.2, 9.8, -11.9, 3.4, 1.5, 2.8, "#2a3242"],
    [-17.6, 10.0, -11.2, 2.9, 1.45, 2.5, "#30394b"],
    [-24.6, 9.8, -11.7, 3.0, 1.4, 2.5, "#272f3d"],
    [-15.0, 10.3, -10.4, 2.2, 1.3, 2.0, "#3a4559"],
    [-27.0, 10.4, -12.8, 2.3, 1.35, 2.2, "#323b4d"],
    // Mid billowing body puffs with stronger cool-to-lit tonal gradation
    [-21.3, 11.3, -12.3, 3.5, 2.1, 2.9, "#546075"],
    [-17.8, 11.6, -11.6, 3.1, 1.95, 2.6, "#66748a"],
    [-24.4, 11.2, -12.0, 3.0, 1.85, 2.5, "#4c576b"],
    [-15.5, 11.4, -10.8, 2.3, 1.6, 2.1, "#728097"],
    // Sun-grazed upper anvil crests
    [-20.2, 12.8, -13.2, 3.2, 1.9, 2.6, "#8390a6"],
    [-23.2, 12.5, -13.4, 2.8, 1.75, 2.3, "#707d94"],
    [-17.8, 12.7, -12.8, 2.5, 1.65, 2.1, "#94a0b5"],
  ];

  const parts = puffs.map(([x, y, z, sx, sy, sz, col]) =>
    paintGeometry(icoPart(1, x, y, z, sx, sy, sz), col, {
      aoBottom: 0.62,
      aoTop: 1.14,
      sunBias: 0.22,
    }),
  );
  return mergeParts(parts, true);
}

/**
 * Diagonal soft-feathered translucent rain curtain texture adding atmospheric depth under the storm.
 */
export function createRainCurtainTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, "rgba(180, 205, 232, 0.0)");
  grad.addColorStop(0.18, "rgba(190, 214, 240, 0.22)");
  grad.addColorStop(0.76, "rgba(204, 224, 246, 0.16)");
  grad.addColorStop(1.0, "rgba(204, 224, 246, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const rand = seededRandom(404);
  for (let i = 0; i < 65; i++) {
    const x = rand() * w;
    const len = 36 + rand() * 88;
    const y = rand() * h;
    ctx.strokeStyle = "rgba(220, 236, 252, 0.34)";
    ctx.lineWidth = 1.2 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - len * 0.16, y + len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Branching glowing lightning bolt geometry anchored between the storm cloud belly and Flexora roof.
 */
export function createLightningBoltGeometry(): THREE.BufferGeometry {
  const parts = [
    boxPart(0.24, 2.7, 0.12, 0.15, 2.3, 0, 0, 0, -0.22),
    boxPart(0.2, 2.4, 0.1, -0.25, 0.35, 0, 0, 0, 0.34),
    boxPart(0.15, 2.3, 0.08, 0.12, -1.55, 0, 0, 0, -0.24),
    // Secondary forks
    boxPart(0.1, 1.45, 0.06, -0.82, 0.95, 0.04, 0, 0, -0.62),
    boxPart(0.08, 1.2, 0.06, 0.56, -0.65, -0.04, 0, 0, 0.52),
  ];
  return mergeParts(parts, false);
}

/**
 * Generates varied rocky boulders & gravel cobbles lining both carved riverbanks tightly.
 */
export function generateRiverBankRocks(): Array<{
  pos: [number, number, number];
  scale: [number, number, number];
  rot: [number, number, number];
  color: string;
}> {
  const rand = seededRandom(612);
  const curve = createCurveFromWaypoints(RIVER_WAYPOINTS);
  const pts = curve.getPoints(92);
  const rockCols = ["#7f8288", "#949087", "#6f7378", "#a19a8c", "#5d6268"];
  const list: Array<{
    pos: [number, number, number];
    scale: [number, number, number];
    rot: [number, number, number];
    color: string;
  }> = [];

  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tx = next.x - p.x;
    const tz = next.z - p.z;
    const len = Math.hypot(tx, tz) || 1;
    const nx = -tz / len;
    const nz = tx / len;

    // Place dense natural rock clusters lining BOTH banks all the way to the horizon
    for (const side of [-1, 1]) {
      if (rand() < 0.14) continue;
      // Leave clean space directly under bridge deck center
      if (Math.hypot(p.x + 12.2, p.z + 1.8) < 2.35) continue;

      const off = 2.45 + rand() * 1.45;
      const rx = p.x + nx * side * off;
      const rz = p.z + nz * side * off;
      const s = 0.28 + rand() * 0.56;
      list.push({
        pos: [rx, -0.05 + rand() * 0.14, rz],
        scale: [s * (1.05 + rand() * 0.45), s * (0.45 + rand() * 0.34), s * (0.95 + rand() * 0.4)],
        rot: [rand() * 0.5, rand() * Math.PI, rand() * 0.35],
        color: rockCols[Math.floor(rand() * rockCols.length)],
      });
    }
  }
  return list;
}

/**
 * Generates soft translucent ground shadow/wetness decal texture for Flexora's storm zone.
 */
export function createStormShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, c * 0.15, c, c, c * 0.95);
  g.addColorStop(0.0, "rgba(28, 38, 52, 0.48)");
  g.addColorStop(0.6, "rgba(30, 42, 58, 0.26)");
  g.addColorStop(1.0, "rgba(30, 42, 58, 0.0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  return tex;
}

/**
 * Reusable single boulder dodecahedron geometry for instanced riverbanks.
 */
export function createRiverBoulderGeometry(): THREE.BufferGeometry {
  return paintGeometry(dodecPart(1, 0, 0, 0), "#ffffff", {
    aoBottom: 0.62,
    aoTop: 1.1,
    sunBias: 0.18,
  });
}
