import { useEffect, useState } from "react";
import { ArrowRight, X } from "lucide-react";
import {
  bom,
  quantity,
  stock,
  type Material,
  type Preset,
  type SimulationSnapshot,
} from "../../../contracts";
import { Inventory } from "../../Inventory";
import { useInteractionStore } from "../../interaction";
import { loadAssetManifest, type AssetManifest } from "../assets/catalog";
import { STATIONS, useVisualStore, type StationId } from "../store";

interface DrawersProps {
  snapshot: SimulationSnapshot;
  portConnected: boolean;
  onFocusStation: (station: StationId) => void;
  onInspectMaterial: (material: Material) => void;
  onResetPreset: (preset: Preset) => void;
}

const PRESET_OPTIONS: Array<{ id: Preset; label: string }> = [
  { id: "film", label: "Film disruption (Default)" },
  { id: "bearing", label: "Normal bearings" },
  { id: "steel", label: "Steel shock (+22%)" },
  { id: "gasket", label: "Duplicate gasket PO" },
  { id: "paint", label: "Paint unit ambiguity" },
  { id: "monsoon", label: "Monsoon Crisis" },
];

export function Drawers({
  snapshot,
  portConnected,
  onFocusStation,
  onInspectMaterial,
  onResetPreset,
}: DrawersProps) {
  const activeDrawer = useVisualStore((s) => s.activeDrawer);
  const selectedStation = useVisualStore((s) => s.selectedStation);
  const showRoof = useVisualStore((s) => s.showRoof);
  const showLabels = useVisualStore((s) => s.showLabels);
  const showAisles = useVisualStore((s) => s.showAisles);
  const lowQuality = useVisualStore((s) => s.lowQuality);
  const reducedMotion = useVisualStore((s) => s.reducedMotion);
  const perf = useVisualStore((s) => s.perf);

  const setDrawer = useVisualStore((s) => s.setDrawer);
  const toggleLayer = useVisualStore((s) => s.toggleLayer);
  const setReducedMotion = useVisualStore((s) => s.setReducedMotion);
  const selectStation = useVisualStore((s) => s.selectStation);

  const mapLayers = useInteractionStore((s) => s.layers);
  const showAllDepots = useInteractionStore((s) => s.showAllDepots);
  const toggleInteractionLayer = useInteractionStore((s) => s.toggleLayer);
  const setShowAllDepots = useInteractionStore((s) => s.setShowAllDepots);

  const [manifest, setManifest] = useState<AssetManifest | null>(null);

  useEffect(() => {
    if (activeDrawer === "credits" && !manifest) {
      void loadAssetManifest()
        .then(setManifest)
        .catch(() => {});
    }
  }, [activeDrawer, manifest]);

  if (!activeDrawer) return null;

  if (activeDrawer === "layers") {
    return (
      <section
        className="forge-drawer forge-drawer-left"
        role="dialog"
        aria-label="Scene layers and entity directory"
      >
        <div className="forge-drawer-head">
          <h2>Layers &amp; Scene Directory</h2>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close layers drawer"
            onClick={() => setDrawer(null)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="forge-drawer-body">
          <div>
            <label className="forge-toggle-row">
              <span>Sawtooth roof cutaway</span>
              <input
                type="checkbox"
                checked={showRoof}
                onChange={() => toggleLayer("showRoof")}
              />
            </label>
            <label className="forge-toggle-row">
              <span>World-anchored labels</span>
              <input
                type="checkbox"
                checked={showLabels}
                onChange={() => toggleLayer("showLabels")}
              />
            </label>
            <label className="forge-toggle-row">
              <span>Safety floor aisles</span>
              <input
                type="checkbox"
                checked={showAisles}
                onChange={() => toggleLayer("showAisles")}
              />
            </label>
            <label className="forge-toggle-row">
              <span>Supply route overlays</span>
              <input
                type="checkbox"
                checked={mapLayers.routes}
                onChange={() => toggleInteractionLayer("routes")}
              />
            </label>
            <label className="forge-toggle-row">
              <span>Risk &amp; flood overlays</span>
              <input
                type="checkbox"
                checked={mapLayers.riskOverlays}
                onChange={() => toggleInteractionLayer("riskOverlays")}
              />
            </label>
            <label className="forge-toggle-row">
              <span>Show all 15 depots</span>
              <input
                type="checkbox"
                checked={showAllDepots}
                onChange={(e) => setShowAllDepots(e.target.checked)}
              />
            </label>
            <label className="forge-toggle-row">
              <span>Low-power render mode</span>
              <input
                type="checkbox"
                checked={lowQuality}
                onChange={() => toggleLayer("lowQuality")}
              />
            </label>
            <label className="forge-toggle-row">
              <span>Reduced motion</span>
              <input
                type="checkbox"
                checked={reducedMotion}
                onChange={(e) => setReducedMotion(e.target.checked)}
              />
            </label>
          </div>

          <div>
            <div style={{ fontSize: 12, color: "#9da4b2", marginBottom: 6 }}>
              Jump to factory entity
            </div>
            <div className="forge-entity-grid">
              {(Object.keys(STATIONS) as StationId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  className="forge-entity-btn"
                  aria-pressed={selectedStation === id}
                  onClick={() => onFocusStation(id)}
                >
                  {STATIONS[id].label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, paddingTop: 4 }}>
            <button
              type="button"
              className="forge-outline-btn"
              style={{ flex: 1 }}
              onClick={() => setDrawer("inventory")}
            >
              Inventory table
            </button>
            <button
              type="button"
              className="forge-outline-btn"
              style={{ flex: 1 }}
              onClick={() => setDrawer("credits")}
            >
              3D Credits
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (activeDrawer === "inspector" && selectedStation) {
    const meta = STATIONS[selectedStation];
    const matInfo = stock(snapshot, meta.material);
    const bomLine = bom[meta.material];

    return (
      <section
        className="forge-drawer forge-drawer-inspector"
        role="dialog"
        aria-label={`${meta.label} inspector`}
      >
        <div className="forge-drawer-head">
          <h2>{meta.label}</h2>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close station inspector"
            onClick={() => selectStation(null, false)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="forge-drawer-body">
          <p style={{ margin: 0, color: "#c4cad6", lineHeight: 1.45 }}>
            {meta.summary}
          </p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr auto",
              gap: "6px 12px",
              padding: "10px 12px",
              borderRadius: 8,
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.08)",
            }}
          >
            <span style={{ color: "#9da4b2" }}>Material</span>
            <strong>{bomLine.name}</strong>
            <span style={{ color: "#9da4b2" }}>On hand</span>
            <strong>{quantity(meta.material, matInfo.available)}</strong>
            <span style={{ color: "#9da4b2" }}>Daily use</span>
            <strong>{quantity(meta.material, matInfo.daily)}</strong>
            <span style={{ color: "#9da4b2" }}>Net shortage</span>
            <strong
              style={{
                color:
                  matInfo.shortage === null || matInfo.shortage > 0
                    ? "#ffb629"
                    : "#52e7cb",
              }}
            >
              {quantity(meta.material, matInfo.shortage)}
            </strong>
          </div>
          <button
            type="button"
            className="forge-primary-cta"
            onClick={() => onInspectMaterial(meta.material)}
          >
            <span>Inspect {bomLine.name}</span>
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </div>
      </section>
    );
  }

  if (activeDrawer === "credits") {
    return (
      <section
        className="forge-drawer forge-drawer-right"
        role="dialog"
        aria-label="3D Asset Credits and Licenses"
      >
        <div className="forge-drawer-head">
          <h2>3D Asset Credits &amp; Licenses</h2>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close credits drawer"
            onClick={() => setDrawer(null)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="forge-drawer-body">
          <div
            style={{
              padding: "8px 10px",
              borderRadius: 8,
              background: "rgba(82,231,203,0.1)",
              border: "1px solid rgba(82,231,203,0.3)",
              fontSize: 12.5,
            }}
          >
            Free Polyfork Low-Poly GLBs (CC BY 4.0) + original Three.js procedural
            geometry. Paid generation spend: <strong>$0.00</strong>.
          </div>
          {manifest ? (
            <ul
              style={{
                listStyle: "none",
                margin: 0,
                padding: 0,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {manifest.assets.map((a) => (
                <li
                  key={a.assetId}
                  style={{
                    padding: "8px 10px",
                    borderRadius: 8,
                    background: "rgba(255,255,255,0.035)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    fontSize: 12,
                    lineHeight: 1.4,
                  }}
                >
                  <div style={{ fontWeight: 700, color: "#f7f8fa" }}>
                    {a.name}{" "}
                    <span style={{ color: "#9da4b2", fontWeight: 400 }}>
                      ({a.purpose})
                    </span>
                  </div>
                  <div style={{ color: "#c4cad6", marginTop: 2 }}>
                    {a.credit || a.attribution}
                  </div>
                  <div style={{ color: "#8e96a6", marginTop: 2 }}>
                    {a.triangleCount} tris ·{" "}
                    {a.bboxSizeMetres ? a.bboxSizeMetres.join("×") + " m" : ""}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ color: "#9da4b2", margin: 0 }}>Loading asset manifest…</p>
          )}
          <div style={{ fontSize: 12, color: "#9da4b2" }}>
            Typography: Inter Variable (SIL OFL 1.1, locally bundled).
          </div>
        </div>
      </section>
    );
  }

  if (activeDrawer === "scenario") {
    return (
      <section
        className="forge-drawer forge-drawer-right"
        role="dialog"
        aria-label="Scenario and renderer status"
      >
        <div className="forge-drawer-head">
          <h2>Simulation &amp; Renderer Status</h2>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close status drawer"
            onClick={() => setDrawer(null)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="forge-drawer-body">
          <div style={{ fontSize: 12.5, color: "#c4cad6" }}>
            Engine port:{" "}
            <strong style={{ color: portConnected ? "#52e7cb" : "#ffb629" }}>
              {portConnected ? "Connected (BrowserSimulationPort)" : "Read-only preview"}
            </strong>
          </div>
          <div>
            <div style={{ fontSize: 12, color: "#9da4b2", marginBottom: 6 }}>
              Active scenario preset
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {PRESET_OPTIONS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="forge-entity-btn"
                  aria-pressed={snapshot.run.preset === p.id}
                  onClick={() => onResetPreset(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr auto",
              gap: "4px 12px",
              padding: "10px 12px",
              borderRadius: 8,
              background: "rgba(255,255,255,0.04)",
              fontSize: 12.5,
            }}
          >
            <span style={{ color: "#9da4b2" }}>Frame rate</span>
            <strong>{perf.fps} FPS</strong>
            <span style={{ color: "#9da4b2" }}>Draw calls</span>
            <strong>{perf.drawCalls}</strong>
            <span style={{ color: "#9da4b2" }}>Triangles</span>
            <strong>{perf.triangles.toLocaleString("en-IN")}</strong>
            <span style={{ color: "#9da4b2" }}>Geometries / Textures</span>
            <strong>
              {perf.geometries} / {perf.textures}
            </strong>
          </div>
          <button
            type="button"
            className="forge-outline-btn"
            onClick={() => setDrawer("credits")}
          >
            View 3D Asset Credits &amp; Licenses
          </button>
        </div>
      </section>
    );
  }

  if (activeDrawer === "inventory") {
    return (
      <section
        className="forge-drawer forge-drawer-right"
        style={{ width: "min(680px, calc(100vw - 36px))" }}
        role="dialog"
        aria-label="Tabular factory inventory"
      >
        <div className="forge-drawer-head">
          <h2>Accessible Inventory Table</h2>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close inventory drawer"
            onClick={() => setDrawer(null)}
          >
            <X size={16} />
          </button>
        </div>
        <div className="forge-drawer-body" style={{ padding: 0 }}>
          <Inventory
            snapshot={snapshot}
            onSelect={(m) => onInspectMaterial(m)}
          />
        </div>
      </section>
    );
  }

  return null;
}
