import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import {
  MAP_BRIDGE_POS,
  createCurveFromWaypoints,
  createSweptRibbonGeometry,
  type DepotPlacement,
} from "./supplyMapData";
import { createDetailedTruckGeometry } from "./SupplyMapDetailBuildings";

export type RouteVisualStatus = "blocked" | "detour" | "direct" | "dim";

export interface ActiveMapRoute {
  supplierId: string;
  placement: DepotPlacement;
  status: RouteVisualStatus;
  selected: boolean;
  leadDays: number;
}

interface SupplyMapRoutesProps {
  routes: ActiveMapRoute[];
  showRoutes: boolean;
  isAnimating: boolean;
  reducedMotion: boolean;
  onSelectSupplier: (supplierId: string) => void;
}

/**
 * Generates a clean dark charcoal asphalt road texture with pale concrete shoulders
 * and crisp subtle center lane markings (matching 03-supply-map.png).
 */
function createAsphaltLaneTexture(): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;

  // Clean dark asphalt
  ctx.fillStyle = "#363b45";
  ctx.fillRect(0, 0, w, h);

  // Subtle tire wear track darkening
  ctx.fillStyle = "rgba(22, 26, 32, 0.25)";
  ctx.fillRect(28, 0, 20, h);
  ctx.fillRect(w - 48, 0, 20, h);

  // Crisp concrete edge curbs
  ctx.fillStyle = "#b5bcc8";
  ctx.fillRect(0, 0, 6, h);
  ctx.fillRect(w - 6, 0, 6, h);
  ctx.fillStyle = "#7e8592";
  ctx.fillRect(6, 0, 3, h);
  ctx.fillRect(w - 9, 0, 3, h);

  // Crisp white edge shoulder lines
  ctx.fillStyle = "rgba(245, 247, 250, 0.85)";
  ctx.fillRect(12, 0, 3, h);
  ctx.fillRect(w - 15, 0, 3, h);

  // Refined dashed centerline
  ctx.fillStyle = "rgba(244, 246, 250, 0.72)";
  ctx.fillRect(w / 2 - 2, 20, 4, 72);
  ctx.fillRect(w / 2 - 2, 148, 4, 72);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

const ROUTE_COLOR_HEX: Record<RouteVisualStatus, string> = {
  blocked: "#ff4444",
  detour: "#ffba26",
  direct: "#44f5d2",
  dim: "#7c8ba1",
};

/**
 * Custom GLSL shader for glowing, unmistakable status route ribbons:
 * - direct (mint) & detour (amber): crisp bright white inner tracer + saturated soft glow + flowing pulse
 * - blocked (red): high-contrast glowing red-and-white broken dash pattern (zero muddy zebra stripes!)
 */
function createRouteOverlayShaderMaterial(
  colorHex: string,
  status: RouteVisualStatus,
  selected: boolean,
): THREE.ShaderMaterial {
  const isBlocked = status === "blocked";
  const isDim = status === "dim";
  const c = new THREE.Color(colorHex);

  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: c },
      uTime: { value: 0 },
      uBlocked: { value: isBlocked ? 1.0 : 0.0 },
      uOpacity: { value: selected ? 1.0 : isDim ? 0.34 : 0.9 },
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
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uBlocked;
      uniform float uOpacity;

      void main() {
        float x = abs(vUv.x - 0.5) * 2.0; // 0 center -> 1 outer edge

        // Soft outer status glow + crisp saturated middle band + hot white inner core
        float outerGlow = 1.0 - smoothstep(0.18, 1.0, x);
        float midBand = 1.0 - smoothstep(0.14, 0.56, x);
        float hotCore = 1.0 - smoothstep(0.0, 0.22, x);

        float alpha = 0.0;
        vec3 col = uColor;

        if (uBlocked > 0.5) {
          // High-contrast crisp broken dashes (no muddy dark bands!)
          float dashPhase = fract(vUv.y * 1.15 - uTime * 0.45);
          float dash = smoothstep(0.08, 0.14, dashPhase) * (1.0 - smoothstep(0.56, 0.62, dashPhase));
          float rail = (1.0 - smoothstep(0.45, 0.92, x)) * 0.34;
          col = mix(uColor * 1.08, vec3(1.0, 0.93, 0.92), hotCore * dash * 0.85);
          alpha = clamp(rail + (midBand * 0.72 + outerGlow * 0.35) * dash, 0.0, 1.0);
        } else {
          // Smooth flowing energy pulse along direct mint & detour amber corridors
          float pulse = 0.82 + 0.18 * sin(vUv.y * 2.4 - uTime * 3.0);
          col = mix(uColor * 1.08, vec3(1.0, 0.99, 0.96), hotCore * 0.78);
          alpha = clamp((outerGlow * 0.42 + midBand * 0.65 + hotCore * 0.38) * pulse, 0.0, 1.0);
        }

        gl_FragColor = vec4(col, alpha * uOpacity);
      }
    `,
  });
}

/**
 * Crisp sculpted chevron arrowhead pointing +Z for the shared InstancedMesh.
 */
function createChevronArrowGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.62);
  shape.lineTo(0.56, -0.38);
  shape.lineTo(0.22, -0.38);
  shape.lineTo(0, 0.08);
  shape.lineTo(-0.22, -0.38);
  shape.lineTo(-0.56, -0.38);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.09,
    bevelEnabled: false,
  });
  // Orient flat on XZ ground pointing along +Z
  geom.rotateX(Math.PI / 2);
  geom.translate(0, 0.05, 0);
  geom.computeVertexNormals();
  return geom;
}

interface PreparedRouteData {
  route: ActiveMapRoute;
  curve: THREE.CatmullRomCurve3;
  roadGeom: THREE.BufferGeometry;
  glowGeom: THREE.BufferGeometry;
  overlayMat: THREE.ShaderMaterial;
  samples: Array<{ p: THREE.Vector3; t: THREE.Vector3 }>;
  arrowCount: number;
  truckCount: number;
  actualBridgeT: number;
}

/** Pre-samples curve evenly so useFrame runs at near-zero CPU cost. */
function sampleRouteTable(curve: THREE.CatmullRomCurve3, count = 96) {
  const out: Array<{ p: THREE.Vector3; t: THREE.Vector3 }> = [];
  for (let i = 0; i <= count; i++) {
    const u = i / count;
    out.push({
      p: curve.getPointAt(u),
      t: curve.getTangentAt(u),
    });
  }
  return out;
}

/** Finds exact curve parameter u closest to the east-crossing bridge center so trucks stop BEFORE barricades. */
function findClosestBridgeT(samples: Array<{ p: THREE.Vector3; t: THREE.Vector3 }>): number {
  let bestU = 0.28;
  let bestDistSq = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const dx = samples[i].p.x - MAP_BRIDGE_POS[0];
    const dz = samples[i].p.z - MAP_BRIDGE_POS[2];
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestU = i / (samples.length - 1);
    }
  }
  return bestU;
}

function interpolateSample(
  samples: Array<{ p: THREE.Vector3; t: THREE.Vector3 }>,
  u: number,
  outP: THREE.Vector3,
  outT: THREE.Vector3,
) {
  const clamped = THREE.MathUtils.clamp(u, 0.02, 0.96);
  const f = clamped * (samples.length - 1);
  const idx = Math.min(samples.length - 2, Math.floor(f));
  const frac = f - idx;
  const a = samples[idx];
  const b = samples[idx + 1];
  outP.lerpVectors(a.p, b.p, frac);
  outT.lerpVectors(a.t, b.t, frac).normalize();
}

export function SupplyMapRoutes({
  routes,
  showRoutes,
  isAnimating,
  reducedMotion,
  onSelectSupplier,
}: SupplyMapRoutesProps) {
  const asphaltTex = useMemo(() => createAsphaltLaneTexture(), []);
  const arrowGeom = useMemo(() => createChevronArrowGeometry(), []);
  const truckGeom = useMemo(() => createDetailedTruckGeometry(), []);

  useEffect(() => {
    return () => {
      asphaltTex.dispose();
      arrowGeom.dispose();
      truckGeom.dispose();
    };
  }, [asphaltTex, arrowGeom, truckGeom]);

  const prepared = useMemo<PreparedRouteData[]>(() => {
    return routes.map((route) => {
      const curve = createCurveFromWaypoints(route.placement.waypoints);
      const isDim = route.status === "dim";
      const isBlocked = route.status === "blocked";
      const segs = isDim ? 44 : 84;
      const roadGeom = createSweptRibbonGeometry(curve, isDim ? 2.25 : 2.85, segs, 0.015);
      const glowGeom = createSweptRibbonGeometry(curve, isDim ? 1.55 : 2.38, segs, 0.072);
      const overlayMat = createRouteOverlayShaderMaterial(
        ROUTE_COLOR_HEX[route.status],
        route.status,
        route.selected,
      );
      const samples = sampleRouteTable(curve, 96);
      const arrowCount = isDim ? 0 : isBlocked ? 3 : 4;
      const truckCount = isDim ? 0 : isBlocked ? 3 : route.status === "detour" ? 2 : 1;
      const actualBridgeT = route.placement.usesBridge
        ? findClosestBridgeT(samples)
        : (route.placement.bridgeT ?? 0.39);

      return {
        route,
        curve,
        roadGeom,
        glowGeom,
        overlayMat,
        samples,
        arrowCount,
        truckCount,
        actualBridgeT,
      };
    });
  }, [routes]);

  // Dispose route geometries & shaders cleanly when routes change or unmount
  useEffect(() => {
    return () => {
      prepared.forEach((p) => {
        p.roadGeom.dispose();
        p.glowGeom.dispose();
        p.overlayMat.dispose();
      });
    };
  }, [prepared]);

  const totalArrows = useMemo(
    () => prepared.reduce((sum, p) => sum + p.arrowCount, 0),
    [prepared],
  );
  const totalTrucks = useMemo(
    () => prepared.reduce((sum, p) => sum + p.truckCount, 0),
    [prepared],
  );

  const arrowsRef = useRef<THREE.InstancedMesh>(null);
  const trucksRef = useRef<THREE.InstancedMesh>(null);
  const phaseRef = useRef(0.14);
  const timeRef = useRef(0);

  const ptTmp = useMemo(() => new THREE.Vector3(), []);
  const tanTmp = useMemo(() => new THREE.Vector3(), []);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const colorTmp = useMemo(() => new THREE.Color(), []);

  // Initialize instance colors once whenever route set changes
  useEffect(() => {
    if (arrowsRef.current) {
      let idx = 0;
      for (const item of prepared) {
        const arrowCol = item.route.status === "blocked" ? "#ffe3e3" : "#ffffff";
        colorTmp.set(arrowCol);
        for (let i = 0; i < item.arrowCount; i++) {
          arrowsRef.current.setColorAt(idx++, colorTmp);
        }
      }
      if (arrowsRef.current.instanceColor) arrowsRef.current.instanceColor.needsUpdate = true;
    }

    if (trucksRef.current) {
      let idx = 0;
      for (const item of prepared) {
        for (let i = 0; i < item.truckCount; i++) {
          // Subtle natural variation across freight trailers while preserving crisp white/orange vertex colors
          colorTmp.set(i % 2 === 0 ? "#ffffff" : "#f2f4f8");
          trucksRef.current.setColorAt(idx++, colorTmp);
        }
      }
      if (trucksRef.current.instanceColor) trucksRef.current.instanceColor.needsUpdate = true;
    }
  }, [prepared, colorTmp]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (isAnimating && !reducedMotion) {
      phaseRef.current = (phaseRef.current + dt * 0.055) % 1;
      timeRef.current += dt;
    }

    let arrowIdx = 0;
    let truckIdx = 0;

    for (const item of prepared) {
      item.overlayMat.uniforms.uTime.value = timeRef.current;
      const isBlocked = item.route.status === "blocked";
      const bridgeT = item.actualBridgeT;

      // Batch all chevron arrows into 1 single draw call
      if (showRoutes && arrowsRef.current) {
        for (let i = 0; i < item.arrowCount; i++) {
          const u = isBlocked
            ? Math.min(0.92, bridgeT + 0.14 + i * 0.18)
            : (phaseRef.current + i / Math.max(1, item.arrowCount)) % 1;
          interpolateSample(item.samples, u, ptTmp, tanTmp);
          dummy.position.set(ptTmp.x, ptTmp.y + 0.12, ptTmp.z);
          dummy.rotation.set(0, Math.atan2(tanTmp.x, tanTmp.z), 0);
          dummy.scale.set(1.05, 1.0, 1.05);
          dummy.updateMatrix();
          arrowsRef.current.setMatrixAt(arrowIdx++, dummy.matrix);
        }
      }

      // Batch all moving & bridge-queued trucks cleanly BEFORE the west barricade
      if (trucksRef.current) {
        for (let i = 0; i < item.truckCount; i++) {
          const u = isBlocked
            ? Math.max(0.035, bridgeT - 0.115 - i * 0.068)
            : (phaseRef.current * 0.85 + 0.18 + i * 0.36) % 0.9;
          interpolateSample(item.samples, u, ptTmp, tanTmp);
          dummy.position.set(ptTmp.x, ptTmp.y + 0.04, ptTmp.z);
          dummy.rotation.set(0, Math.atan2(tanTmp.x, tanTmp.z), 0);
          dummy.scale.set(0.56, 0.56, 0.56);
          dummy.updateMatrix();
          trucksRef.current.setMatrixAt(truckIdx++, dummy.matrix);
        }
      }
    }

    if (showRoutes && arrowsRef.current && totalArrows > 0) {
      arrowsRef.current.instanceMatrix.needsUpdate = true;
    }
    if (trucksRef.current && totalTrucks > 0) {
      trucksRef.current.instanceMatrix.needsUpdate = true;
    }
  });

  return (
    <group name="supply-map-routes">
      {prepared.map((item) => (
        <group
          key={item.route.supplierId}
          name={`route-${item.route.supplierId}`}
          onClick={(e) => {
            e.stopPropagation();
            onSelectSupplier(item.route.supplierId);
          }}
          onPointerOver={() => {
            document.body.style.cursor = "pointer";
          }}
          onPointerOut={() => {
            document.body.style.cursor = "default";
          }}
        >
          <mesh geometry={item.roadGeom} receiveShadow>
            <meshStandardMaterial map={asphaltTex} roughness={0.86} />
          </mesh>

          {showRoutes && (
            <mesh geometry={item.glowGeom} material={item.overlayMat} />
          )}
        </group>
      ))}

      {showRoutes && totalArrows > 0 && (
        <instancedMesh
          key={`arrows-${totalArrows}`}
          ref={arrowsRef}
          args={[arrowGeom, undefined, totalArrows]}
          frustumCulled={false}
        >
          <meshBasicMaterial toneMapped={false} />
        </instancedMesh>
      )}

      {totalTrucks > 0 && (
        <instancedMesh
          key={`trucks-${totalTrucks}`}
          ref={trucksRef}
          args={[truckGeom, undefined, totalTrucks]}
          castShadow
          frustumCulled={false}
        >
          <meshStandardMaterial vertexColors roughness={0.45} metalness={0.08} />
        </instancedMesh>
      )}
    </group>
  );
}
