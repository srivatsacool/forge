import {
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Info,
  Play,
  ShieldAlert,
} from "lucide-react";
import type { Material, SimulationSnapshot } from "../../../contracts";
import type { Screen } from "../../bridge";
import { useInteractionStore } from "../../interaction";
import { describeSituation } from "../scenarios";

interface SituationStripProps {
  screen: Screen;
  material: Material;
  snapshot: SimulationSnapshot;
  onNavigate: (screen: Screen, material?: Material) => void;
  onWatchDelivery: () => void;
  onOpenScorecard: () => void;
  onResumeAgent: () => void;
}

export function SituationStrip({
  screen,
  material,
  snapshot,
  onNavigate,
  onWatchDelivery,
  onOpenScorecard,
  onResumeAgent,
}: SituationStripProps) {
  const collapsed = useInteractionStore((s) => s.situationCollapsed);
  const toggleCollapsed = useInteractionStore((s) => s.toggleSituationCollapsed);

  // Keep Futures spacious — it already has its own subheader & compound-blocker banner
  if (screen === "futures") return null;

  const summary = describeSituation(snapshot, screen, material);

  const Icon =
    summary.tone === "danger"
      ? ShieldAlert
      : summary.tone === "warn"
        ? AlertTriangle
        : summary.tone === "ok"
          ? CheckCircle2
          : Info;

  const handleCta = () => {
    if (summary.ctaKind === "watch") {
      onWatchDelivery();
    } else if (summary.ctaKind === "scorecard") {
      onOpenScorecard();
    } else if (summary.ctaKind === "resume") {
      onResumeAgent();
    } else if (summary.ctaKind === "navigate" && summary.ctaScreen) {
      onNavigate(summary.ctaScreen, summary.ctaMaterial);
    }
  };

  if (collapsed) {
    return (
      <div className="forge-situation-wrap is-collapsed" data-testid="situation-strip">
        <button
          type="button"
          className={`forge-situation-mini is-${summary.tone}`}
          onClick={toggleCollapsed}
          title="Expand current situation summary"
        >
          <Icon size={14} aria-hidden="true" />
          <span>What&apos;s happening?</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={`forge-situation-wrap is-${summary.tone}`}
      role="status"
      aria-live="polite"
      data-testid="situation-strip"
    >
      <div className="forge-situation-bar">
        <span className={`forge-situation-icon is-${summary.tone}`} aria-hidden="true">
          <Icon size={16} />
        </span>

        <div className="forge-situation-copy">
          <strong className="forge-situation-headline">{summary.headline}</strong>
          <span className="forge-situation-detail">{summary.detail}</span>
        </div>

        <button
          type="button"
          className={`forge-situation-cta is-${summary.tone}`}
          data-testid="situation-cta-btn"
          onClick={handleCta}
        >
          {summary.ctaKind === "watch" && <Play size={13} fill="currentColor" aria-hidden="true" />}
          {summary.ctaKind === "scorecard" && <Award size={14} aria-hidden="true" />}
          <span>{summary.ctaLabel}</span>
          {summary.ctaKind === "navigate" && <ArrowRight size={13} aria-hidden="true" />}
        </button>

        <button
          type="button"
          className="forge-situation-collapse"
          aria-label="Hide situation bar"
          title="Minimize situation bar"
          onClick={toggleCollapsed}
        >
          <ChevronUp size={15} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
