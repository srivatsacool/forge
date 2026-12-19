import { useEffect, useState, type ReactNode } from "react";
import { Monitor, Cpu, Layers, ShieldCheck } from "lucide-react";

export const MIN_DESKTOP_WIDTH = 1024;
export const MIN_DESKTOP_HEIGHT = 500;

export interface ViewportSize {
  width: number;
  height: number;
}

export function isDesktopViewport(width: number, height: number): boolean {
  return width >= MIN_DESKTOP_WIDTH && height >= MIN_DESKTOP_HEIGHT;
}

function readViewport(): ViewportSize {
  if (typeof window === "undefined") {
    return { width: MIN_DESKTOP_WIDTH, height: 800 };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

export function DesktopOnlyGate({ children }: { children: ReactNode }) {
  const [viewport, setViewport] = useState<ViewportSize>(readViewport);

  useEffect(() => {
    const update = () => setViewport(readViewport());
    window.addEventListener("resize", update, { passive: true });
    window.addEventListener("orientationchange", update, { passive: true });
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);

  if (isDesktopViewport(viewport.width, viewport.height)) {
    return <>{children}</>;
  }

  return (
    <main
      data-testid="desktop-only-gate"
      role="main"
      aria-labelledby="forge-desktop-gate-title"
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px 18px",
        background:
          "radial-gradient(circle at 50% 18%, rgba(255, 121, 0, 0.14), transparent 52%), radial-gradient(circle at 80% 82%, rgba(167, 139, 250, 0.12), transparent 48%), #0a0e14",
        color: "#f5f7fb",
        fontFamily: '"Inter Variable", "Inter", system-ui, -apple-system, sans-serif',
        overflowY: "auto",
      }}
    >
      <section
        style={{
          width: "100%",
          maxWidth: "460px",
          background: "#111620",
          border: "1px solid #263042",
          borderRadius: "20px",
          padding: "28px 24px",
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.65)",
          display: "flex",
          flexDirection: "column",
          gap: "18px",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <svg width="34" height="34" viewBox="0 0 48 48" aria-hidden="true">
              <rect width="48" height="48" fill="#18191d" rx="8" stroke="#2e3545" />
              <path
                fill="#ff7900"
                d="M3 35 15 13h8L11 35zm11 0 12-22h8L22 35zm11 0 12-22h8L33 35z"
              />
            </svg>
            <span
              style={{
                fontWeight: 800,
                fontSize: "20px",
                letterSpacing: "-0.03em",
                color: "#f5f7fb",
              }}
            >
              FORGE
            </span>
          </div>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "5px 10px",
              borderRadius: "999px",
              background: "#261a0e",
              border: "1px solid #ff7900",
              color: "#ffb066",
              fontSize: "11px",
              fontWeight: 700,
              letterSpacing: "0.06em",
              textTransform: "uppercase",
            }}
          >
            <Monitor size={13} aria-hidden="true" />
            Desktop Only
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <h1
            id="forge-desktop-gate-title"
            style={{
              margin: 0,
              fontSize: "24px",
              lineHeight: 1.2,
              fontWeight: 800,
              letterSpacing: "-0.03em",
              color: "#f5f7fb",
            }}
          >
            Switch to a bigger screen to use FORGE
          </h1>
          <p
            style={{
              margin: 0,
              fontSize: "14px",
              lineHeight: 1.6,
              color: "#b8c2d1",
            }}
          >
            FORGE is a live <strong style={{ color: "#f5f7fb" }}>3D Procurement Simulator</strong>{" "}
            powered by a <strong style={{ color: "#c4b5fd" }}>Decision LLM</strong>. Mobile view is
            disabled — this application only works on larger desktop or laptop screens.
          </p>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "10px",
            background: "#0b0f17",
            border: "1px solid #222c3d",
            borderRadius: "12px",
            padding: "12px 14px",
          }}
        >
          <div>
            <div
              style={{
                fontSize: "11px",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "#8e9bb0",
                marginBottom: "4px",
              }}
            >
              Your Screen
            </div>
            <div
              data-testid="desktop-only-detected-size"
              style={{
                fontSize: "15px",
                fontWeight: 700,
                fontVariantNumeric: "tabular-nums",
                color: "#ff6b6b",
              }}
            >
              {viewport.width} × {viewport.height} px
            </div>
          </div>
          <div>
            <div
              style={{
                fontSize: "11px",
                textTransform: "uppercase",
                letterSpacing: "0.06em",
                color: "#8e9bb0",
                marginBottom: "4px",
              }}
            >
              Minimum Required
            </div>
            <div
              style={{
                fontSize: "15px",
                fontWeight: 700,
                fontVariantNumeric: "tabular-nums",
                color: "#52e7cb",
              }}
            >
              {MIN_DESKTOP_WIDTH} × {MIN_DESKTOP_HEIGHT} px
            </div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              fontSize: "13px",
              color: "#d2dbe8",
            }}
          >
            <Layers size={15} color="#ff7900" aria-hidden="true" />
            <span>Interactive 3D factory floor, exploded BOM &amp; 3-pane parallel futures</span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              fontSize: "13px",
              color: "#d2dbe8",
            }}
          >
            <Cpu size={15} color="#a78bfa" aria-hidden="true" />
            <span>Live Gemini Decision LLM scoring quotes with 0 prose output tokens</span>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              fontSize: "13px",
              color: "#d2dbe8",
            }}
          >
            <ShieldCheck size={15} color="#52e7cb" aria-hidden="true" />
            <span>Exact demand math, 6 hard policy guardrails &amp; shift ROI scorecard</span>
          </div>
        </div>

        <p
          style={{
            margin: 0,
            paddingTop: "12px",
            borderTop: "1px solid #1f2939",
            fontSize: "12.5px",
            lineHeight: 1.5,
            color: "#9aa8be",
          }}
        >
          Please open{" "}
          <strong style={{ color: "#f5f7fb", fontWeight: 600 }}>
            {typeof window !== "undefined" && window.location.host
              ? window.location.host
              : "FORGE"}
          </strong>{" "}
          on a desktop or laptop monitor (or widen your browser window) to continue.
        </p>
      </section>
    </main>
  );
}
