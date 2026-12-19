import type { ForecastBranch, Material } from "../../../contracts";

/**
 * Mutable, non-React channel between the Futures HUD (DOM) and the single
 * persistent WebGL renderer. The HUD owns the three transparent viewport
 * windows; the scene reads their rectangles every frame and draws into the
 * same <canvas> with gl.setViewport / gl.setScissor.
 */
export interface PaneCamera {
  /** Orbit offset in radians around the bay centre. */
  yaw: number;
  /** Multiplier on the fitted orthographic zoom. */
  zoom: number;
}

export interface PaneRuntime {
  el: HTMLElement | null;
  cam: PaneCamera;
}

export interface FuturesPerf {
  fps: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  perPaneDraws: number[];
  perPaneTriangles: number[];
  paneCount: number;
}

export const YAW_LIMIT = Math.PI / 3;
export const ZOOM_MIN = 0.65;
export const ZOOM_MAX = 2.6;

export const futuresBridge = {
  panes: [0, 1, 2].map(
    (): PaneRuntime => ({ el: null, cam: { yaw: 0, zoom: 1 } }),
  ),
  branches: [] as ForecastBranch[],
  material: "film" as Material,
  target: 100,
  minute: 6240,
  synced: true,
  reduced: false,
  lowQuality: false,
  perf: {
    fps: 0,
    drawCalls: 0,
    triangles: 0,
    geometries: 0,
    textures: 0,
    perPaneDraws: [0, 0, 0],
    perPaneTriangles: [0, 0, 0],
    paneCount: 0,
  } as FuturesPerf,
};

export function resetPaneCameras() {
  for (const p of futuresBridge.panes) {
    p.cam.yaw = 0;
    p.cam.zoom = 1;
  }
}

/** Apply a camera delta to one pane, or to all panes while synced. */
export function nudgePaneCamera(
  index: number,
  dYaw: number,
  zoomFactor: number,
) {
  const targets = futuresBridge.synced
    ? futuresBridge.panes
    : [futuresBridge.panes[index]];
  for (const p of targets) {
    p.cam.yaw = Math.max(-YAW_LIMIT, Math.min(YAW_LIMIT, p.cam.yaw + dYaw));
    p.cam.zoom = Math.max(
      ZOOM_MIN,
      Math.min(ZOOM_MAX, p.cam.zoom * zoomFactor),
    );
  }
}

/** When linking views, snap every pane to the pane the user last touched. */
export function syncPanesTo(index: number) {
  const src = futuresBridge.panes[index].cam;
  for (const p of futuresBridge.panes) {
    p.cam.yaw = src.yaw;
    p.cam.zoom = src.zoom;
  }
}
