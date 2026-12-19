import { useEffect, useRef, type ComponentRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import gsap from "gsap";
import { STATIONS, useVisualStore } from "../store";

type OrbitControlsImpl = ComponentRef<typeof OrbitControls>;

// Home three-quarter isometric pose (~34.5° elevation) framing full uncropped sawtooth roof + packaging at ~71% X
export const HOME_CAMERA_POS: [number, number, number] = [-27, 32, 41];
export const HOME_TARGET: [number, number, number] = [-1.6, 2.6, -3.4];

export function computeHomeZoom(viewportWidth: number, viewportHeight: number) {
  const byHeight = (viewportHeight / 941) * 26.8;
  const byWidth = (viewportWidth / 1672) * 26.8;
  const minZoom = viewportWidth < 760 ? 6.2 : 15;
  return Math.max(minZoom, Math.min(byHeight, byWidth));
}

declare global {
  interface Window {
    __FORGE_PERF__?: {
      fps: number;
      drawCalls: number;
      triangles: number;
      geometries: number;
      textures: number;
      foregroundDrawCalls?: number;
      foregroundTriangles?: number;
      backgroundDrawCalls?: number;
      backgroundTriangles?: number;
      bgTargetSize?: string;
      cameraZoom: number;
      cameraPos: [number, number, number];
      target: [number, number, number];
      webglRenderer: string;
      webglVendor: string;
      mode?: string;
      viewports?: number;
      perPaneDraws?: number[];
      perPaneTriangles?: number[];
    };
  }
}

// Background warehouse camera pose when viewing Component Inspection (02-component.png)
export const COMPONENT_BG_CAMERA_POS: [number, number, number] = [-14, 15.5, 25];
export const COMPONENT_BG_TARGET: [number, number, number] = [4.4, 1.2, 0.8];

// Regional Supply Map orthographic camera pose (~35° elevation, matching 03-supply-map.png)
export const SUPPLY_MAP_CAMERA_POS: [number, number, number] = [-14, 34, 48];
export const SUPPLY_MAP_TARGET: [number, number, number] = [-2.2, 0.2, 1.6];

// Decisions Reframe pose: shifts valley smoothly into the left 45% pane matching 04-decisions.png
export const DECISIONS_CAMERA_POS: [number, number, number] = [-1.8, 34.0, 51.6];
export const DECISIONS_TARGET: [number, number, number] = [10.0, 0.2, 5.2];

export type CanvasSceneMode =
  | "factory"
  | "component"
  | "supply-map"
  | "decisions"
  | "futures";

function computeModePose(
  mode: CanvasSceneMode,
  width: number,
  height: number,
): {
  pos: [number, number, number];
  target: [number, number, number];
  zoom: number;
  viewOffsetY: number;
} {
  const baseZoom = computeHomeZoom(width, height);
  if (mode === "component") {
    return {
      pos: COMPONENT_BG_CAMERA_POS,
      target: COMPONENT_BG_TARGET,
      zoom: baseZoom * 1.48,
      viewOffsetY: 0,
    };
  }
  if (mode === "supply-map") {
    if (width < 760) {
      return {
        pos: SUPPLY_MAP_CAMERA_POS,
        target: [-8.5, 0.2, -1.2],
        zoom: Math.max(7.2, Math.min(width / 46, 10.5)),
        viewOffsetY: Math.round(height * 0.22),
      };
    }
    const mapZoom = Math.min(
      (height / 941) * 23.6,
      (width / 1672) * 23.6,
    );
    return {
      pos: SUPPLY_MAP_CAMERA_POS,
      target: SUPPLY_MAP_TARGET,
      zoom: Math.max(10.5, mapZoom),
      viewOffsetY: 0,
    };
  }
  if (mode === "decisions") {
    if (width < 760) {
      return {
        pos: SUPPLY_MAP_CAMERA_POS,
        target: [-8.5, 0.2, -1.2],
        zoom: Math.max(6.8, Math.min(width / 48, 9.6)),
        viewOffsetY: Math.round(height * 0.3),
      };
    }
    const decZoom = Math.min(
      (height / 941) * 20.6,
      (width / 1672) * 20.6,
    );
    if (width < 900) {
      return {
        pos: SUPPLY_MAP_CAMERA_POS,
        target: [-3.5, 0.2, 8.0],
        zoom: Math.max(9.5, decZoom),
        viewOffsetY: 0,
      };
    }
    return {
      pos: DECISIONS_CAMERA_POS,
      target: DECISIONS_TARGET,
      zoom: Math.max(10.0, decZoom),
      viewOffsetY: 0,
    };
  }
  if (width < 760) {
    return {
      pos: HOME_CAMERA_POS,
      target: [0.8, 2.2, -1.8],
      zoom: Math.max(6.8, baseZoom * 1.15),
      viewOffsetY: 0,
    };
  }
  return { pos: HOME_CAMERA_POS, target: HOME_TARGET, zoom: baseZoom, viewOffsetY: 0 };
}

function applyOrthoViewOffset(
  ortho: THREE.OrthographicCamera,
  width: number,
  height: number,
  viewOffsetY: number,
) {
  if (viewOffsetY !== 0) {
    ortho.setViewOffset(width, height, 0, viewOffsetY, width, height);
  } else {
    ortho.clearViewOffset();
  }
  ortho.updateProjectionMatrix();
}

export function FactoryCameraRig({
  mode = "factory",
}: {
  mode?: CanvasSceneMode;
}) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera, gl, size } = useThree();
  const cameraRequest = useVisualStore((s) => s.cameraRequest);
  const clearCameraRequest = useVisualStore((s) => s.clearCameraRequest);
  const reducedMotion = useVisualStore((s) => s.reducedMotion);
  const updatePerf = useVisualStore((s) => s.updatePerf);

  const activeTweenRef = useRef<gsap.core.Timeline | null>(null);
  const initializedRef = useRef(false);
  const prevModeRef = useRef<CanvasSceneMode>(mode);
  const frameCountRef = useRef(0);
  const lastSampleRef = useRef(performance.now());

  // Initialize orthographic framing and keep responsive on resize
  useEffect(() => {
    const ortho = camera as THREE.OrthographicCamera;
    const pose = computeModePose(mode, size.width, size.height);
    if (!initializedRef.current) {
      ortho.position.set(...pose.pos);
      ortho.zoom = pose.zoom;
      ortho.near = -140;
      ortho.far = 320;
      applyOrthoViewOffset(ortho, size.width, size.height, pose.viewOffsetY);
      if (controlsRef.current) {
        controlsRef.current.target.set(...pose.target);
        controlsRef.current.update();
      }
      initializedRef.current = true;
    } else {
      ortho.zoom = pose.zoom;
      if (size.width < 760 || pose.viewOffsetY > 0) {
        ortho.position.set(...pose.pos);
        controlsRef.current?.target.set(...pose.target);
      }
      applyOrthoViewOffset(ortho, size.width, size.height, pose.viewOffsetY);
      controlsRef.current?.update();
    }
    return () => {
      ortho.clearViewOffset();
      ortho.updateProjectionMatrix();
    };
  }, [camera, size.width, size.height, mode]);

  // Smoothly transition camera between Factory (01), Component (02), and Supply Map (03)
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    prevModeRef.current = mode;
    const ortho = camera as THREE.OrthographicCamera;
    const controls = controlsRef.current;
    if (!controls) return;

    activeTweenRef.current?.kill();
    const { pos, target, zoom, viewOffsetY } = computeModePose(
      mode,
      size.width,
      size.height,
    );

    if (reducedMotion || size.width < 760) {
      ortho.position.set(...pos);
      controls.target.set(...target);
      ortho.zoom = zoom;
      applyOrthoViewOffset(ortho, size.width, size.height, viewOffsetY);
      controls.update();
      return;
    }

    applyOrthoViewOffset(ortho, size.width, size.height, viewOffsetY);
    const tl = gsap.timeline({
      onUpdate: () => {
        ortho.updateProjectionMatrix();
        controls.update();
      },
    });
    tl.to(ortho.position, { x: pos[0], y: pos[1], z: pos[2], duration: 0.7, ease: "power2.inOut" }, 0);
    tl.to(controls.target, { x: target[0], y: target[1], z: target[2], duration: 0.7, ease: "power2.inOut" }, 0);
    tl.to(ortho, { zoom, duration: 0.7, ease: "power2.inOut" }, 0);
    activeTweenRef.current = tl;
  }, [mode, camera, size.width, size.height, reducedMotion]);

  // Execute GSAP camera requests in factory mode only (component mode handles zoom/home on heroCamera)
  useEffect(() => {
    if (!cameraRequest || mode === "component") return;
    const ortho = camera as THREE.OrthographicCamera;
    const controls = controlsRef.current;
    if (!controls) {
      clearCameraRequest();
      return;
    }

    activeTweenRef.current?.kill();
    const duration = reducedMotion ? 0.01 : 0.72;
    const modePose = computeModePose(mode, size.width, size.height);
    const homeZoom = modePose.zoom;

    const applyGoal = (
      pos: [number, number, number],
      target: [number, number, number],
      zoom: number,
      onDone?: () => void,
    ) => {
      const clampedZoom = THREE.MathUtils.clamp(zoom, homeZoom * 0.6, homeZoom * 2.8);
      if (reducedMotion) {
        ortho.position.set(...pos);
        controls.target.set(...target);
        ortho.zoom = clampedZoom;
        ortho.updateProjectionMatrix();
        controls.update();
        onDone?.();
        return;
      }

      const tl = gsap.timeline({
        onUpdate: () => {
          ortho.updateProjectionMatrix();
          controls.update();
        },
        onComplete: () => {
          onDone?.();
        },
      });
      tl.to(
        ortho.position,
        { x: pos[0], y: pos[1], z: pos[2], duration, ease: "power2.inOut" },
        0,
      );
      tl.to(
        controls.target,
        {
          x: target[0],
          y: target[1],
          z: target[2],
          duration,
          ease: "power2.inOut",
        },
        0,
      );
      tl.to(
        ortho,
        { zoom: clampedZoom, duration, ease: "power2.inOut" },
        0,
      );
      activeTweenRef.current = tl;
    };

    if (cameraRequest.kind === "home") {
      applyGoal(modePose.pos, modePose.target, modePose.zoom);
    } else if (cameraRequest.kind === "zoom-in") {
      applyGoal(
        [ortho.position.x, ortho.position.y, ortho.position.z],
        [controls.target.x, controls.target.y, controls.target.z],
        ortho.zoom * 1.24,
      );
    } else if (cameraRequest.kind === "zoom-out") {
      applyGoal(
        [ortho.position.x, ortho.position.y, ortho.position.z],
        [controls.target.x, controls.target.y, controls.target.z],
        ortho.zoom / 1.24,
      );
    } else if (
      (cameraRequest.kind === "focus" ||
        cameraRequest.kind === "fly-and-navigate") &&
      cameraRequest.station
    ) {
      const st = STATIONS[cameraRequest.station];
      const targetPos: [number, number, number] = [
        st.worldPos[0] + st.cameraOffset[0],
        st.worldPos[1] + st.cameraOffset[1],
        st.worldPos[2] + st.cameraOffset[2],
      ];
      const scaledZoom = (st.cameraZoom / 30.5) * homeZoom;
      applyGoal(targetPos, st.worldPos, scaledZoom, cameraRequest.onArrive);
    }

    clearCameraRequest();
  }, [cameraRequest, mode, camera, size.width, size.height, reducedMotion, clearCameraRequest]);

  useEffect(() => {
    return () => {
      activeTweenRef.current?.kill();
    };
  }, []);

  // Clamp panning target within bounds & sample live perf in factory/supply-map modes
  useFrame(() => {
    if (mode === "component") return;
    const controls = controlsRef.current;
    if (controls) {
      const lim = mode === "supply-map" || mode === "decisions" ? 34 : 18;
      controls.target.x = THREE.MathUtils.clamp(controls.target.x, -lim, lim);
      controls.target.y = THREE.MathUtils.clamp(controls.target.y, 0.0, 7.5);
      controls.target.z = THREE.MathUtils.clamp(controls.target.z, -lim, lim);
    }

    frameCountRef.current += 1;
    const now = performance.now();
    const elapsed = now - lastSampleRef.current;
    if (elapsed >= 500) {
      const fps = Math.round((frameCountRef.current * 1000) / elapsed);
      frameCountRef.current = 0;
      lastSampleRef.current = now;
      const info = gl.info;
      const metrics = {
        fps,
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        geometries: info.memory.geometries,
        textures: info.memory.textures,
      };
      updatePerf(metrics);
      const ortho = camera as THREE.OrthographicCamera;
      const ctx = gl.getContext();
      const dbg = ctx.getExtension("WEBGL_debug_renderer_info");
      const webglRenderer = dbg
        ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
        : String(ctx.getParameter(ctx.RENDERER));
      const webglVendor = dbg
        ? String(ctx.getParameter(dbg.UNMASKED_VENDOR_WEBGL))
        : String(ctx.getParameter(ctx.VENDOR));
      window.__FORGE_PERF__ = {
        ...metrics,
        cameraZoom: Number(ortho.zoom.toFixed(2)),
        cameraPos: [
          Number(ortho.position.x.toFixed(2)),
          Number(ortho.position.y.toFixed(2)),
          Number(ortho.position.z.toFixed(2)),
        ],
        target: controls
          ? [
              Number(controls.target.x.toFixed(2)),
              Number(controls.target.y.toFixed(2)),
              Number(controls.target.z.toFixed(2)),
            ]
          : HOME_TARGET,
        webglRenderer,
        webglVendor,
      };
    }
  });

  const homeZoom = computeModePose(mode, size.width, size.height).zoom;

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enabled={mode !== "component"}
      enableDamping
      dampingFactor={0.08}
      enableRotate
      enablePan
      enableZoom
      minZoom={homeZoom * 0.62}
      maxZoom={homeZoom * 2.6}
      minPolarAngle={0.45}
      maxPolarAngle={1.22}
      minAzimuthAngle={-1.35}
      maxAzimuthAngle={0.25}
      screenSpacePanning
    />
  );
}
