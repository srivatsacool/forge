import * as THREE from "three";
import {
  coloredBox,
  coloredCone,
  coloredCyl,
  mergeParts,
} from "./SupplyMapDetailUtils";

/**
 * High-detail vertex-colored industrial Supplier Depot (1 single draw call per depot!).
 * Replaces the previous 6-draw flat-box depot with corrugated bays, loading docks,
 * office glazing, twin conical-cap silos, rooftop HVAC, yard stripes, bollards, and pallets.
 */
export function createDetailedDepotGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // ── Yard apron, asphalt truck pad, curbs & painted bay markings ──
  parts.push(
    coloredBox(9.8, 0.08, 6.8, 0.2, 0.02, 0.4, "#8a8f98", { aoBottom: 0.72, aoTop: 1.0 }),
    coloredBox(6.8, 0.06, 2.55, 0.35, 0.055, 1.55, "#4c525c", { aoBottom: 0.9, aoTop: 1.0 }),
    // Yard curb rim
    coloredBox(9.86, 0.12, 0.16, 0.2, 0.07, -2.96, "#aeb4be"),
    coloredBox(0.16, 0.12, 6.86, 5.06, 0.07, 0.4, "#aeb4be"),
    // Painted loading bay lines
    coloredBox(0.1, 0.03, 1.9, -1.85, 0.095, 1.75, "#e6e9ef"),
    coloredBox(0.1, 0.03, 1.9, -0.25, 0.095, 1.75, "#e6e9ef"),
    coloredBox(0.1, 0.03, 1.9, 1.35, 0.095, 1.75, "#e6e9ef"),
    coloredBox(0.1, 0.03, 1.9, 2.95, 0.095, 1.75, "#e6e9ef"),
    // Yellow corner safety bollards
    coloredCyl(0.08, 0.08, 0.42, 6, -1.85, 0.28, 1.42, "#f0b429"),
    coloredCyl(0.08, 0.08, 0.42, 6, -0.25, 0.28, 1.42, "#f0b429"),
    coloredCyl(0.08, 0.08, 0.42, 6, 1.35, 0.28, 1.42, "#f0b429"),
    coloredCyl(0.08, 0.08, 0.42, 6, 2.95, 0.28, 1.42, "#f0b429"),
  );

  // ── Main warehouse hall & architectural banding ──
  parts.push(
    coloredBox(5.9, 2.75, 3.7, 0.5, 1.42, -0.5, "#e0e3e9", { aoBottom: 0.74, aoTop: 1.05, sunBias: 0.14 }),
    // Lower darker concrete plinth
    coloredBox(5.96, 0.48, 3.76, 0.5, 0.28, -0.5, "#b7bcc6", { aoBottom: 0.72, aoTop: 0.96 }),
    // Corrugation ribs on visible sides
    coloredBox(0.06, 2.2, 0.16, 3.47, 1.56, -1.6, "#ccd1da"),
    coloredBox(0.06, 2.2, 0.16, 3.47, 1.56, -0.6, "#ccd1da"),
    coloredBox(0.06, 2.2, 0.16, 3.47, 1.56, 0.4, "#ccd1da"),
    // Roof membrane + recessed parapet rim
    coloredBox(6.08, 0.16, 3.88, 0.5, 2.84, -0.5, "#b9c0cc", { aoBottom: 0.85, aoTop: 1.08 }),
    coloredBox(5.76, 0.08, 3.52, 0.5, 2.92, -0.5, "#9ea6b4"),
    // Orange corporate fascia band around upper perimeter
    coloredBox(6.02, 0.22, 0.1, 0.5, 2.62, 1.38, "#f07a1a"),
    coloredBox(0.1, 0.22, 3.78, 3.48, 2.62, -0.5, "#f07a1a"),
    coloredBox(6.02, 0.16, 0.1, 0.5, 2.62, -2.38, "#d96b14"),
    coloredBox(0.1, 0.16, 3.78, -2.48, 2.62, -0.5, "#d96b14"),
  );

  // ── 3 recessed loading dock bays with roll-up doors, awnings & rubber bumpers ──
  for (const dx of [-1.05, 0.55, 2.15]) {
    parts.push(
      coloredBox(1.18, 1.62, 0.14, dx, 0.88, 1.32, "#242933", { aoBottom: 0.65, aoTop: 1.0 }),
      // Subtle roll-up shutter slats
      coloredBox(1.06, 0.36, 0.06, dx, 1.44, 1.38, "#454c58"),
      coloredBox(1.06, 0.06, 0.07, dx, 1.24, 1.39, "#5c6472"),
      // Rubber dock bumpers flanking each bay
      coloredBox(0.12, 0.34, 0.14, dx - 0.58, 0.42, 1.42, "#1c2026"),
      coloredBox(0.12, 0.34, 0.14, dx + 0.58, 0.42, 1.42, "#1c2026"),
      // Orange safety dock canopy awning
      coloredBox(1.36, 0.12, 0.44, dx, 1.78, 1.54, "#f5821f", { rx: 0.12 }),
    );
  }

  // ── Side office annex with dark tinted glass strip windows ──
  parts.push(
    coloredBox(2.25, 1.72, 2.32, -2.95, 0.9, 0.45, "#e6e8ee", { aoBottom: 0.76, aoTop: 1.05 }),
    coloredBox(2.34, 0.16, 2.42, -2.95, 1.8, 0.45, "#f07a1a"),
    coloredBox(2.32, 0.08, 2.4, -2.95, 1.9, 0.45, "#9ea6b4"),
    // Office glazing (front + side)
    coloredBox(1.72, 0.56, 0.06, -2.95, 1.18, 1.61, "#2f4156"),
    coloredBox(0.06, 0.56, 1.55, -4.08, 1.18, 0.45, "#2f4156"),
    // Office door
    coloredBox(0.46, 0.94, 0.07, -2.35, 0.52, 1.62, "#3a4250"),
  );

  // ── Rooftop HVAC units & skylight bays ──
  for (const hx of [-1.45, 0.3, 2.0]) {
    parts.push(
      coloredBox(0.92, 0.28, 1.05, hx, 3.06, -0.95, "#b7bfcc"),
      coloredBox(0.56, 0.08, 0.56, hx, 3.22, -0.95, "#6c7482"),
      // Narrow roof skylight
      coloredBox(1.15, 0.09, 0.58, hx, 2.98, 0.35, "#7fa2bf"),
    );
  }

  // ── Twin ribbed cylindrical storage silos + conical caps + feed pipes ──
  for (const sx of [-3.52, -2.48]) {
    parts.push(
      coloredCyl(0.44, 0.44, 3.65, 10, sx, 1.86, -1.65, "#cad1dc", { aoBottom: 0.72, aoTop: 1.08, sunBias: 0.16 }),
      coloredCyl(0.46, 0.46, 0.1, 10, sx, 1.15, -1.65, "#9ea6b4"),
      coloredCyl(0.46, 0.46, 0.1, 10, sx, 2.45, -1.65, "#9ea6b4"),
      coloredCone(0.48, 0.42, 10, sx, 3.88, -1.65, "#aeb6c4"),
    );
  }
  // Overhead pipe bridge linking silos to warehouse
  parts.push(
    coloredBox(1.15, 0.14, 0.18, -2.98, 3.45, -1.65, "#87909e"),
    coloredBox(1.15, 0.16, 0.16, -2.1, 2.4, -1.35, "#87909e"),
  );

  // ── Yard cargo: stacked timber pallets, cardboard crates, wrapped white film rolls ──
  parts.push(
    // Crate stack 1
    coloredBox(1.05, 0.1, 0.95, 3.92, 0.09, 0.85, "#9e7a4f"),
    coloredBox(0.92, 0.68, 0.84, 3.92, 0.48, 0.85, "#d2a266"),
    coloredBox(0.76, 0.54, 0.72, 3.98, 1.09, 0.88, "#c29258"),
    // Crate stack 2
    coloredBox(0.94, 0.1, 0.94, 4.42, 0.09, -0.45, "#9e7a4f"),
    coloredBox(0.82, 0.62, 0.82, 4.42, 0.45, -0.45, "#d6ab72"),
    // Wrapped industrial white film rolls on pallet
    coloredCyl(0.28, 0.28, 0.58, 8, 4.55, 0.34, 1.75, "#eef2f7"),
    coloredCyl(0.28, 0.28, 0.58, 8, 3.95, 0.34, 1.9, "#e6ebf2"),
  );

  return mergeParts(parts, true);
}

/**
 * High-detail vertex-colored Miniature FORGE Factory (2 draw calls: solid shell/interior + glass!).
 * Preserves the exact campus orientation, sawtooth roof silhouette, cutaway front-right corner,
 * left loading dock with /// FORGE facade sign, and packaging beacon ring from 01-factory.png & 03-supply-map.png.
 */
export function createDetailedMiniFactoryGeometries(): {
  body: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
} {
  const parts: THREE.BufferGeometry[] = [];
  const glassParts: THREE.BufferGeometry[] = [];

  // ── Asphalt apron, concrete pad, parking bays, crosswalk & yard curbs ──
  parts.push(
    coloredBox(18.0, 0.08, 11.4, -0.9, 0.02, -0.05, "#676e7a", { aoBottom: 0.75, aoTop: 1.0 }),
    // Curb framing
    coloredBox(18.08, 0.12, 0.22, -0.9, 0.06, -5.7, "#a8afb9"),
    coloredBox(18.08, 0.12, 0.22, -0.9, 0.06, 5.6, "#a8afb9"),
    // Raised concrete interior factory floor
    coloredBox(12.9, 0.16, 8.9, 0.2, 0.14, -0.1, "#d5d8de", { aoBottom: 0.76, aoTop: 1.02 }),
    // Subtle yellow safety aisle stripes inside factory
    coloredBox(11.6, 0.02, 0.14, 0.2, 0.23, 2.0, "#f2b824"),
    coloredBox(11.6, 0.02, 0.14, 0.2, 0.23, -0.65, "#f2b824"),
    // Left dock painted trailer stall lines & pedestrian crosswalk
    coloredBox(0.14, 0.02, 2.35, -7.8, 0.075, -1.2, "#eef1f6"),
    coloredBox(0.14, 0.02, 2.35, -7.8, 0.075, 1.6, "#eef1f6"),
    ...[-7.4, -6.6, -5.8, -5.0].map((px) =>
      coloredBox(0.45, 0.025, 0.18, px, 0.075, 5.1, "#e7eaef"),
    ),
    // Safety orange bollards flanking loading doors
    coloredCyl(0.08, 0.08, 0.45, 6, -6.42, 0.28, -2.25, "#ff7900"),
    coloredCyl(0.08, 0.08, 0.45, 6, -6.42, 0.28, 0.45, "#ff7900"),
    coloredCyl(0.08, 0.08, 0.45, 6, -6.42, 0.28, 2.65, "#ff7900"),
  );

  // ── Outer concrete walls (cutaway front/right matching 01-factory.png & 03-supply-map.png) ──
  parts.push(
    // Back wall (-Z)
    coloredBox(12.9, 3.85, 0.38, 0.2, 2.06, -4.4, "#e3e6ec", { aoBottom: 0.72, aoTop: 1.06, sunBias: 0.14 }),
    // Left wall (-X, hosts /// FORGE sign & dock doors)
    coloredBox(0.38, 3.85, 8.9, -6.05, 2.06, -0.1, "#dde1e8", { aoBottom: 0.72, aoTop: 1.05, sunBias: 0.12 }),
    // Cutaway low front wall (+Z) and right wall (+X)
    coloredBox(12.9, 1.02, 0.32, 0.2, 0.62, 4.25, "#d8dce4", { aoBottom: 0.72, aoTop: 1.02 }),
    coloredBox(0.32, 1.02, 8.9, 6.48, 0.62, -0.1, "#d8dce4", { aoBottom: 0.72, aoTop: 1.02 }),
    // Structural steel corner columns
    coloredBox(0.46, 3.9, 0.46, -6.05, 2.08, -4.4, "#c5cbd6"),
    coloredBox(0.46, 3.9, 0.46, 6.48, 2.08, -4.4, "#c5cbd6"),
    coloredBox(0.42, 1.15, 0.42, 6.48, 0.72, 4.25, "#c5cbd6"),
    coloredBox(0.42, 1.15, 0.42, -6.05, 0.72, 4.25, "#c5cbd6"),
    // Orange coping trim on perimeter walls
    coloredBox(0.48, 0.2, 9.0, -6.05, 4.02, -0.1, "#ff7900"),
    coloredBox(13.0, 0.14, 0.38, 0.2, 1.18, 4.25, "#ff7900"),
    coloredBox(0.38, 0.14, 9.0, 6.48, 1.18, -0.1, "#ff7900"),
    coloredBox(13.0, 0.18, 0.44, 0.2, 4.02, -4.4, "#e66e00"),
  );

  // ── Left Loading Dock doors + orange canopies ──
  for (const dz of [-1.2, 1.6]) {
    parts.push(
      coloredBox(0.14, 2.15, 1.85, -6.26, 1.18, dz, "#242933"),
      coloredBox(0.08, 0.48, 1.7, -6.32, 1.92, dz, "#48505e"),
      coloredBox(0.38, 0.16, 2.05, -6.36, 2.34, dz, "#ff7900"),
    );
  }

  // ── 5 Sawtooth roof decks with steel trusses & clerestory glazing ──
  for (const rx of [-4.3, -2.15, 0.0, 2.15, 4.3]) {
    parts.push(
      coloredBox(2.3, 0.18, 3.65, rx, 4.1, -2.75, "#e2e6ed", { rz: -0.34, aoBottom: 0.85, aoTop: 1.08 }),
      coloredBox(2.34, 0.12, 3.7, rx, 4.2, -2.75, "#c5ccd8", { rz: -0.34 }),
      // Vertical steel gable beam mullions
      coloredBox(0.14, 0.78, 0.16, rx - 0.96, 4.44, -4.4, "#4b5463"),
      coloredBox(0.14, 0.78, 0.16, rx - 0.96, 4.44, -1.05, "#4b5463"),
      coloredBox(0.14, 0.16, 3.55, rx - 0.96, 4.82, -2.75, "#697384"),
    );
    glassParts.push(coloredBox(0.1, 0.68, 3.25, rx - 0.96, 4.44, -2.75, "#87b4d9"));
  }

  // ── Interior: 3 open pallet racking bays (navy uprights, orange beams, distinct cartons!) ──
  for (const rx of [-3.1, -0.75, 1.6]) {
    // 4 navy steel uprights
    for (const ux of [-0.9, 0.9]) {
      for (const uz of [-3.1, -1.95]) {
        parts.push(coloredBox(0.12, 2.45, 0.12, rx + ux, 1.44, uz, "#263852"));
      }
    }
    // Orange crossbeams + stacked palletized cartons on 2 shelf tiers
    for (const sy of [1.05, 1.98]) {
      parts.push(
        coloredBox(1.92, 0.1, 0.08, rx, sy, -1.95, "#ff7900"),
        coloredBox(1.92, 0.1, 0.08, rx, sy, -3.1, "#ff7900"),
        coloredBox(0.76, 0.56, 0.88, rx - 0.44, sy + 0.34, -2.52, "#c99556"),
        coloredBox(0.74, 0.48, 0.84, rx + 0.46, sy + 0.3, -2.52, "#d8aa6e"),
      );
    }
    // Floor-level pallets
    parts.push(
      coloredBox(0.8, 0.58, 0.86, rx - 0.44, 0.52, -2.52, "#be8c50"),
      coloredBox(0.76, 0.52, 0.82, rx + 0.46, 0.49, -2.52, "#cfa063"),
    );
  }

  // ── Interior: Roller conveyor + 3 orange centrifugal pumps + 3 articulated robot arms ──
  parts.push(
    coloredBox(7.2, 0.42, 1.28, -0.45, 0.52, 0.82, "#353c48", { aoBottom: 0.72, aoTop: 1.0 }),
    coloredBox(7.28, 0.08, 1.34, -0.45, 0.75, 0.82, "#596272"),
  );
  for (const px of [-2.45, -0.5, 1.45]) {
    parts.push(
      // Pump skid + orange volute + dark motor
      coloredBox(1.08, 0.12, 0.78, px, 0.84, 0.82, "#232832"),
      coloredCyl(0.32, 0.32, 0.34, 8, px - 0.22, 1.16, 0.82, "#ff7900", { rx: Math.PI / 2 }),
      coloredBox(0.22, 0.34, 0.22, px - 0.22, 1.4, 0.82, "#f06e00"),
      coloredCyl(0.22, 0.22, 0.5, 8, px + 0.26, 1.12, 0.82, "#2a303b", { rz: Math.PI / 2 }),
      // Articulated 6-axis orange robot arm behind conveyor
      coloredCyl(0.28, 0.34, 0.24, 8, px + 0.08, 0.34, -0.08, "#2a313c"),
      coloredBox(0.26, 0.82, 0.26, px + 0.08, 0.82, -0.08, "#ff7900", { rx: 0.24 }),
      coloredCyl(0.16, 0.16, 0.28, 8, px + 0.08, 1.26, 0.06, "#2c333f", { rz: Math.PI / 2 }),
      coloredBox(0.2, 0.78, 0.2, px + 0.08, 1.56, 0.28, "#ff8b1f", { rx: 0.78 }),
    );
  }

  // ── Orange forklift carrying palletized crate near front aisle ──
  parts.push(
    coloredBox(1.02, 0.58, 0.84, 0.75, 0.52, 2.75, "#ff7900"),
    coloredBox(0.56, 0.66, 0.64, 0.62, 1.06, 2.75, "#2b323e"),
    coloredBox(0.12, 1.38, 0.1, 1.34, 0.92, 2.52, "#353c48"),
    coloredBox(0.12, 1.38, 0.1, 1.34, 0.92, 2.98, "#353c48"),
    coloredBox(0.68, 0.54, 0.68, 1.72, 0.56, 2.75, "#d29d5e"),
  );

  // ── Packaging cell: silver stretch-wrap arch + white film roll (sits inside amber beacon ring!) ──
  parts.push(
    coloredBox(1.9, 0.14, 1.6, 3.9, 0.28, 0.85, "#3a4250"),
    coloredBox(0.16, 1.48, 0.18, 3.08, 1.04, 0.85, "#c7cfd9"),
    coloredBox(0.16, 1.48, 0.18, 4.72, 1.04, 0.85, "#c7cfd9"),
    coloredBox(1.8, 0.18, 0.22, 3.9, 1.82, 0.85, "#cfd6e0"),
    // Glistening white stretch-film roll on pallet
    coloredBox(0.95, 0.12, 0.95, 3.9, 0.41, 0.85, "#9e7a4f"),
    coloredCyl(0.4, 0.4, 0.78, 10, 3.9, 0.86, 0.85, "#f4f7fb"),
    // Finished outbound shipping cartons stacked front-right
    coloredBox(1.18, 0.82, 0.92, 4.65, 0.62, 2.85, "#ce9a5b"),
    coloredBox(0.95, 0.68, 0.86, 3.45, 0.56, 2.85, "#d9a96f"),
  );

  return {
    body: mergeParts(parts, true),
    glass: mergeParts(glassParts, true),
  };
}

/**
 * Single-draw vertex-colored medium freight box truck facing +Z (along route tangent).
 * Rendered via ONE shared InstancedMesh across ALL routes on the map!
 */
export function createDetailedTruckGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [
    // Ribbed closed rigid cargo box
    coloredBox(1.48, 1.52, 3.08, 0, 1.04, -0.58, "#f0f2f6", { aoBottom: 0.78, aoTop: 1.04, sunBias: 0.12 }),
    // Orange logistics brand stripe on upper box side
    coloredBox(1.52, 0.18, 3.06, 0, 1.56, -0.58, "#ff7900"),
    // Subtle cargo rear roll-up door panel
    coloredBox(1.32, 1.32, 0.08, 0, 1.02, -2.14, "#d4dae3"),
    // Sculpted orange cab facing +Z
    coloredBox(1.4, 1.18, 1.06, 0, 0.84, 1.56, "#f57219", { aoBottom: 0.76, aoTop: 1.06, sunBias: 0.14 }),
    // Upper sloped windshield visor / dark tinted cab glass
    coloredBox(1.3, 0.44, 0.12, 0, 1.14, 2.08, "#222b38"),
    coloredBox(1.44, 0.4, 0.56, 0, 1.14, 1.66, "#283342"),
    // Grille & bumper
    coloredBox(1.12, 0.28, 0.1, 0, 0.56, 2.1, "#2a3038"),
    coloredBox(1.46, 0.18, 0.18, 0, 0.34, 2.1, "#3b424d"),
    // Undercarriage chassis
    coloredBox(1.36, 0.3, 3.9, 0, 0.28, 0.04, "#232830"),
    // 6 dark tires + steel hubs
    ...[-1.35, -0.55, 1.48].flatMap((wz) => [
      coloredCyl(0.28, 0.28, 0.22, 8, -0.72, 0.26, wz, "#1e2228", { rz: Math.PI / 2 }),
      coloredCyl(0.28, 0.28, 0.22, 8, 0.72, 0.26, wz, "#1e2228", { rz: Math.PI / 2 }),
      coloredCyl(0.14, 0.14, 0.24, 6, -0.72, 0.26, wz, "#b8c0cc", { rz: Math.PI / 2 }),
      coloredCyl(0.14, 0.14, 0.24, 6, 0.72, 0.26, wz, "#b8c0cc", { rz: Math.PI / 2 }),
    ]),
  ];
  return mergeParts(parts, true);
}
