import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Compass,
  Cpu,
  GitBranch,
  KeyRound,
  Layers,
  Map as MapIcon,
  Scale,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import type { Material } from "../../../contracts";
import type { Screen } from "../../bridge";
import { useInteractionStore, type AiEngineMode } from "../../interaction";

interface TourStep {
  id: string;
  title: string;
  subtitle: string;
  body: string;
  tip: string;
  screen: Screen;
  selector?: string;
  icon: typeof Sparkles;
  placement?: "bottom" | "top" | "left" | "right" | "center";
  isEngineChoice?: boolean;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: "welcome",
    title: "Welcome to FORGE",
    subtitle: "5-day autonomous procurement & Decision AI simulator",
    body: "You are running a pump factory targeting 100 TORRENT P100 pumps in 5 days within a ₹2,00,000 budget. Decision AI scans stock, routes, and vendor quotes—flagging crises and showing exact math before money moves.",
    tip: "Guided mode pauses for your sign-off; Autonomous mode executes routine low-risk orders with zero clicks.",
    screen: "factory",
    icon: Sparkles,
    placement: "center",
  },
  {
    id: "scenarios",
    title: "Switch between 6 crisis scenarios",
    subtitle: "Top-bar Scenario menu & Mission Hub",
    body: "Switch anytime between Film disruption (flooded bridge), Normal bearings (auto-eligible), Steel +22% shock, Duplicate gasket PO, Paint unit ambiguity, or the 5-crisis Monsoon boss level.",
    tip: "Click the Scenario dropdown → Mission Hub to view each mission's AI superpower & win condition.",
    screen: "factory",
    selector: '[data-testid="scenario-switcher-btn"]',
    icon: Layers,
    placement: "bottom",
  },
  {
    id: "factory",
    title: "Spot bottlenecks on the 3D Factory",
    subtitle: "5-step pipeline, Crisis Checklist & AI Radar",
    body: "Follow the numbered top pipeline (1. Factory → 2. Part → 3. Routes → 4. Decide → 5. Futures). The right panel lists active crises, what Decision AI caught, and lets you jump straight into inspecting the part.",
    tip: "Click the glowing 3D station beacon or any Crisis Checklist card to zoom straight into the bottleneck.",
    screen: "factory",
    selector: '[data-testid="agent-activity-panel"]',
    icon: Compass,
    placement: "left",
  },
  {
    id: "map",
    title: "Inspect flooded routes & depot risk",
    subtitle: "Step 3: Supply Map & AI Route Evaluation",
    body: "See why preferred vendors fail in real time—such as Flexora's flooded east crossing (+3d penalty, High risk)—and inspect how Decision AI automatically disqualifies blocked corridors.",
    tip: "Click any depot pin to compare its ETA and AI eligibility verdict before opening Decisions.",
    screen: "supply-map",
    selector: '[data-testid="risk-panel"]',
    icon: MapIcon,
    placement: "left",
  },
  {
    id: "decisions",
    title: "Verify exact AI math, authorize & watch delivery",
    subtitle: "Step 4 & 5: Without AI vs. With AI · 3-Tab Math · Scorecard",
    body: "On Decide, compare Without AI vs. With AI value impact, inspect Demand Math, 6-Factor Scores, and Policy Guardrails, then Authorize (30m) → Dispatch PO → Watch Delivery (20×) to unlock your Day 5 Scorecard.",
    tip: "Click Stop agent anytime to immediately disarm open approvals and halt ordering.",
    screen: "decisions",
    selector: '[data-testid="decision-ai-panel"]',
    icon: ShieldCheck,
    placement: "left",
  },
  {
    id: "engine-choice",
    title: "Choose your Decision AI engine",
    subtitle: "Final step · Switch anytime from the top bar",
    body: "Pick how FORGE should evaluate supplier recommendations for this session. Both engines enforce all 6 hard eligibility gates and 6 policy safety guardrails—Gemini adds calibrated probabilities and disruption severity.",
    tip: "Your API key stays in your browser's sessionStorage only and is never saved to disk.",
    screen: "factory",
    icon: GitBranch,
    placement: "center",
    isEngineChoice: true,
  },
];

interface OnboardingTourProps {
  currentScreen: Screen;
  focusMaterial: Material;
  onNavigate: (screen: Screen, material?: Material) => void;
}

interface SpotlightRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function OnboardingTour({
  currentScreen,
  focusMaterial,
  onNavigate,
}: OnboardingTourProps) {
  const open = useInteractionStore((s) => s.tutorialOpen);
  const stepIndex = useInteractionStore((s) => s.tutorialStep);
  const aiEngineMode = useInteractionStore((s) => s.aiEngineMode);
  const storedKey = useInteractionStore((s) => s.geminiApiKey);
  const setStep = useInteractionStore((s) => s.setTutorialStep);
  const closeTutorial = useInteractionStore((s) => s.closeTutorial);
  const setAiEngineMode = useInteractionStore((s) => s.setAiEngineMode);
  const setGeminiApiKey = useInteractionStore((s) => s.setGeminiApiKey);

  const [selectedMode, setSelectedMode] = useState<AiEngineMode>(aiEngineMode);
  const [keyDraft, setKeyDraft] = useState(storedKey);
  const [spot, setSpot] = useState<SpotlightRect | null>(null);

  useEffect(() => {
    setSelectedMode(aiEngineMode);
  }, [aiEngineMode, open]);

  useEffect(() => {
    setKeyDraft(storedKey);
  }, [storedKey, open]);

  const safeIndex = Math.max(0, Math.min(TOUR_STEPS.length - 1, stepIndex));
  const step = TOUR_STEPS[safeIndex];
  const Icon = step.icon;

  // Keep the tour synced to the relevant screen when stepping through
  useEffect(() => {
    if (!open) return;
    if (currentScreen !== step.screen) {
      onNavigate(step.screen, focusMaterial);
    }
  }, [open, step.screen, currentScreen, focusMaterial, onNavigate]);

  // Measure target element for spotlight ring
  useEffect(() => {
    if (!open || !step.selector) {
      setSpot(null);
      return;
    }

    const measure = () => {
      const el = document.querySelector(step.selector!);
      if (!el) {
        setSpot(null);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        setSpot(null);
        return;
      }
      setSpot({
        left: Math.max(4, r.left - 6),
        top: Math.max(4, r.top - 6),
        width: r.width + 12,
        height: r.height + 12,
      });
    };

    const t1 = window.setTimeout(measure, 120);
    const t2 = window.setTimeout(measure, 480);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, step.selector, currentScreen]);

  const commitAndClose = (mode: AiEngineMode) => {
    setAiEngineMode(mode);
    if (mode === "gemini") {
      setGeminiApiKey(keyDraft);
    }
    closeTutorial(false);
    onNavigate("factory", focusMaterial);
  };

  // Keyboard navigation (ignoring inputs so users can type API keys freely)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        if (e.key === "Escape") {
          e.preventDefault();
          closeTutorial(false);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeTutorial(false);
      } else if (e.key === "ArrowRight" && safeIndex < TOUR_STEPS.length - 1) {
        e.preventDefault();
        setStep(safeIndex + 1);
      } else if (e.key === "ArrowLeft" && safeIndex > 0) {
        e.preventDefault();
        setStep(safeIndex - 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, safeIndex, setStep, closeTutorial]);

  if (!open) return null;

  const isChoiceStep = Boolean(step.isEngineChoice);
  const cardStyle: React.CSSProperties = (() => {
    if (!spot || step.placement === "center" || typeof window === "undefined") {
      return {
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
        width: isChoiceStep
          ? "min(560px, calc(100vw - 28px))"
          : "min(440px, calc(100vw - 28px))",
      };
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(410, vw - 28);
    const estH = 290;
    if (vw < 720) {
      return {
        left: "50%",
        bottom: 18,
        transform: "translateX(-50%)",
        width: "min(410px, calc(100vw - 24px))",
      };
    }
    if (step.placement === "bottom") {
      const left = Math.max(
        16,
        Math.min(vw - cardW - 16, spot.left + spot.width / 2 - cardW / 2),
      );
      const top = Math.min(vh - estH - 16, spot.top + spot.height + 14);
      return { left, top, width: cardW };
    }
    if (step.placement === "left") {
      const left = Math.max(16, spot.left - cardW - 16);
      const top = Math.max(76, Math.min(vh - estH - 16, spot.top));
      return { left, top, width: cardW };
    }
    return {
      top: "50%",
      left: "50%",
      transform: "translate(-50%, -50%)",
    };
  })();

  const isFirst = safeIndex === 0;
  const isLast = safeIndex === TOUR_STEPS.length - 1;

  return (
    <div
      className="forge-tour-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forge-tour-title"
      data-testid="onboarding-tour"
    >
      {spot ? (
        <div
          className="forge-tour-spotlight"
          aria-hidden="true"
          style={{
            left: spot.left,
            top: spot.top,
            width: spot.width,
            height: spot.height,
          }}
        />
      ) : (
        <div className="forge-tour-backdrop" aria-hidden="true" />
      )}

      <div className={`forge-tour-card${isChoiceStep ? " is-wide" : ""}`} style={cardStyle}>
        <div className="forge-tour-head">
          <span className="forge-tour-badge">
            <Icon size={15} aria-hidden="true" />
            <span>
              Step {safeIndex + 1} of {TOUR_STEPS.length}
            </span>
          </span>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close tutorial"
            title="Skip to AI engine choice or close (Esc)"
            onClick={() => closeTutorial(false)}
          >
            <X size={16} />
          </button>
        </div>

        <h2 id="forge-tour-title" className="forge-tour-title">
          {step.title}
        </h2>
        <div className="forge-tour-sub">{step.subtitle}</div>
        <p className="forge-tour-body">{step.body}</p>

        {isChoiceStep ? (
          <div className="forge-engine-choice-wrap" data-testid="ai-engine-selector">
            <div className="forge-engine-grid" role="radiogroup" aria-label="Choose Decision AI engine">
              <button
                type="button"
                role="radio"
                aria-checked={selectedMode === "deterministic"}
                data-testid="engine-opt-default"
                className={`forge-engine-card${selectedMode === "deterministic" ? " is-selected" : ""}`}
                onClick={() => setSelectedMode("deterministic")}
              >
                <div className="forge-engine-card-top">
                  <span className="forge-engine-card-title">
                    <Cpu size={15} aria-hidden="true" />
                    <strong>Default Deterministic AI</strong>
                  </span>
                  <span className="forge-scenario-badge is-ok">
                    {selectedMode === "deterministic" ? (
                      <>
                        <Check size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
                        Selected
                      </>
                    ) : (
                      "$0 · Instant"
                    )}
                  </span>
                </div>
                <p>
                  Runs 100% locally with exact 6-factor weighted scoring, 6 hard eligibility gates, and instant policy guardrails. Zero API key needed.
                </p>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={selectedMode === "gemini"}
                data-testid="engine-opt-gemini"
                className={`forge-engine-card is-gemini${selectedMode === "gemini" ? " is-selected" : ""}`}
                onClick={() => setSelectedMode("gemini")}
              >
                <div className="forge-engine-card-top">
                  <span className="forge-engine-card-title">
                    <Sparkles size={15} aria-hidden="true" />
                    <strong>Gemini Decision Model</strong>
                  </span>
                  <span className="forge-scenario-badge is-ok">
                    {selectedMode === "gemini" ? (
                      <>
                        <Check size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
                        Default · Active
                      </>
                    ) : (
                      "Recommended"
                    )}
                  </span>
                </div>
                <p>
                  Calls Google AI Studio Decisions API (gemini-decision-1, zero output tokens) for calibrated supplier probabilities &amp; severity (0–3). Server key ready — no API key needed!
                </p>
              </button>
            </div>

            {selectedMode === "gemini" && (
              <label className="forge-engine-key-field">
                <span>
                  <KeyRound size={13} aria-hidden="true" />
                  <span>Google AI Studio API Key (optional if server key configured)</span>
                </span>
                <input
                  type="password"
                  value={keyDraft}
                  data-testid="gemini-key-input"
                  placeholder="AIza... (kept in sessionStorage only)"
                  autoComplete="off"
                  onChange={(e) => setKeyDraft(e.target.value)}
                />
              </label>
            )}
          </div>
        ) : (
          <div className="forge-tour-tip">
            <Scale size={14} aria-hidden="true" />
            <span>{step.tip}</span>
          </div>
        )}

        <div className="forge-tour-dots" role="tablist" aria-label="Tutorial steps">
          {TOUR_STEPS.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={i === safeIndex}
              aria-label={`Go to step ${i + 1}: ${t.title}`}
              className={`forge-tour-dot${i === safeIndex ? " is-active" : i < safeIndex ? " is-done" : ""}`}
              onClick={() => setStep(i)}
            />
          ))}
        </div>

        <div className="forge-tour-footer">
          <div className="forge-tour-actions" style={{ width: "100%", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8 }}>
              {!isLast && (
                <button
                  type="button"
                  className="forge-outline-btn"
                  data-testid="tour-skip-to-engine-btn"
                  onClick={() => setStep(TOUR_STEPS.length - 1)}
                >
                  Skip to AI choice
                </button>
              )}
              {isLast && (
                <button
                  type="button"
                  className="forge-outline-btn"
                  data-testid="tour-use-default-btn"
                  onClick={() => commitAndClose("deterministic")}
                >
                  Use Default AI
                </button>
              )}
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              {!isFirst && (
                <button
                  type="button"
                  className="forge-outline-btn"
                  onClick={() => setStep(safeIndex - 1)}
                  aria-label="Previous tutorial step"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Back</span>
                </button>
              )}
              <button
                type="button"
                className="forge-primary-cta forge-tour-next"
                data-testid={isLast ? "tour-finish-btn" : "tour-next-btn"}
                onClick={() => {
                  if (isLast) {
                    commitAndClose(selectedMode);
                  } else {
                    setStep(safeIndex + 1);
                  }
                }}
              >
                <span>
                  {isLast
                    ? selectedMode === "gemini"
                      ? "Launch with Gemini AI"
                      : "Launch with Default AI"
                    : "Next"}
                </span>
                {!isLast && <ArrowRight size={15} aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
