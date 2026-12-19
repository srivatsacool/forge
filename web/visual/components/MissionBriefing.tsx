import { useEffect } from "react";
import {
  ArrowRight,
  Check,
  Compass,
  Play,
  ShieldCheck,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import type { Preset, SimulationSnapshot } from "../../../contracts";
import { useInteractionStore } from "../../interaction";
import { SCENARIOS } from "../scenarios";

interface MissionBriefingProps {
  snapshot: SimulationSnapshot;
  isObserver?: boolean;
  onLaunchPreset: (preset: Preset) => void;
}

export function MissionBriefing({
  snapshot,
  isObserver = false,
  onLaunchPreset,
}: MissionBriefingProps) {
  const open = useInteractionStore((s) => s.missionModalOpen);
  const closeMissionModal = useInteractionStore((s) => s.closeMissionModal);
  const startTutorial = useInteractionStore((s) => s.startTutorial);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMissionModal(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, closeMissionModal]);

  if (!open) return null;

  return (
    <div
      className="forge-mission-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="forge-mission-title"
      data-testid="mission-briefing"
    >
      <div
        className="forge-mission-backdrop"
        aria-hidden="true"
        onClick={() => closeMissionModal(true)}
      />

      <div className="forge-mission-card">
        <header className="forge-mission-header">
          <div>
            <div className="forge-mission-kicker">
              <Sparkles size={14} aria-hidden="true" />
              <span>FORGE · 5-Day Autonomous Procurement Simulator</span>
            </div>
            <h1 id="forge-mission-title" className="forge-mission-title">
              Choose a factory crisis to solve
            </h1>
            <p className="forge-mission-lead">
              Your goal: ship <strong>100 TORRENT P100 pumps</strong> in <strong>5 days</strong> within a{" "}
              <strong>₹2,00,000 budget</strong>. The AI monitors stock &amp; routes—you verify edge cases, authorize orders, and watch deliveries unfold.
            </p>
          </div>
          <button
            type="button"
            className="forge-icon-btn"
            aria-label="Close mission selector"
            title="Continue current scenario (Esc)"
            onClick={() => closeMissionModal(true)}
          >
            <X size={18} />
          </button>
        </header>

        <div className="forge-mission-howto" aria-label="How FORGE works">
          <div className="forge-mission-step">
            <Compass size={15} aria-hidden="true" />
            <span><strong>1. Spot the crisis</strong> on the 3D factory &amp; supply map</span>
          </div>
          <div className="forge-mission-step">
            <ShieldCheck size={15} aria-hidden="true" />
            <span><strong>2. Compare &amp; authorize</strong> with safety rules intact</span>
          </div>
          <div className="forge-mission-step">
            <Play size={15} aria-hidden="true" />
            <span><strong>3. Watch delivery</strong> &amp; review your Day 5 Scorecard</span>
          </div>
        </div>

        <div className="forge-mission-grid" role="list">
          {SCENARIOS.map((sc) => {
            const isCurrent = snapshot.run.preset === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                role="listitem"
                disabled={isObserver && !isCurrent}
                data-testid={`mission-card-${sc.id}`}
                className={`forge-mission-item is-${sc.tone}${isCurrent ? " is-current" : ""}`}
                onClick={() => {
                  closeMissionModal(true);
                  if (!isCurrent) {
                    onLaunchPreset(sc.id);
                  }
                }}
              >
                <div className="forge-mission-item-head">
                  <span className="forge-mission-order">
                    {sc.order}. {sc.difficulty}
                  </span>
                  <span className={`forge-scenario-badge is-${sc.tone}`}>
                    {isCurrent ? (
                      <>
                        <Check size={11} style={{ marginRight: 3, verticalAlign: -1 }} />
                        Active
                      </>
                    ) : (
                      sc.badge
                    )}
                  </span>
                </div>

                <h2 className="forge-mission-item-title">{sc.label}</h2>
                <div className="forge-mission-ai-tag" title={sc.aiCatchSummary}>
                  <Sparkles size={11} aria-hidden="true" />
                  <span>{sc.aiSuperpower}</span>
                </div>
                <p className="forge-mission-item-story">{sc.story}</p>

                <div className="forge-mission-item-goal">
                  <Target size={13} aria-hidden="true" />
                  <span>{sc.winCondition}</span>
                </div>

                <div className="forge-mission-item-cta">
                  <span>{isCurrent ? "Continue mission" : "Launch scenario"}</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </div>
              </button>
            );
          })}
        </div>

        <footer className="forge-mission-footer">
          <button
            type="button"
            className="forge-outline-btn"
            onClick={() => {
              closeMissionModal(true);
              startTutorial(0);
            }}
          >
            Take 30-second UI walkthrough
          </button>
          <button
            type="button"
            className="forge-primary-cta forge-tour-next"
            data-testid="mission-continue-btn"
            onClick={() => closeMissionModal(true)}
          >
            <span>Enter Factory</span>
            <ArrowRight size={15} aria-hidden="true" />
          </button>
        </footer>
      </div>
    </div>
  );
}
