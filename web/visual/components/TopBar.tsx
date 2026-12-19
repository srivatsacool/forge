import { useEffect, useRef, useState } from "react";
import {
  Award,
  Check,
  ChevronDown,
  Clock,
  Compass,
  Cpu,
  HelpCircle,
  Layers,
  Settings,
  Sparkles,
} from "lucide-react";
import { time, type Preset, type SimulationSnapshot } from "../../../contracts";
import type { Screen, ViewProps } from "../../bridge";
import { useInteractionStore } from "../../interaction";
import {
  buildCrisisChecklist,
  resolveScenarioMeta,
  SCENARIOS,
} from "../scenarios";
import { Tooltip } from "./Tooltip";

interface TopBarProps {
  screen: Screen;
  snapshot: SimulationSnapshot;
  portConnected: boolean;
  remote?: ViewProps["remote"];
  onNavigate: (screen: Screen) => void;
  onToggleStop: () => void;
  onToggleScenarioMenu: () => void;
  onResetPreset: (preset: Preset) => void;
}

const NAV_TABS: Array<{ id: Screen; step: number; label: string; tip: string }> = [
  { id: "factory", step: 1, label: "Factory", tip: "Step 1: 3D factory floor, live crisis checklist & alerts" },
  { id: "component", step: 2, label: "Part", tip: "Step 2: Exploded TORRENT P100 pump & BOM stock cover" },
  { id: "supply-map", step: 3, label: "Routes", tip: "Step 3: Regional supply map, flooded crossings & depots" },
  { id: "decisions", step: 4, label: "Decide", tip: "Step 4: Compare supplier outcomes, authorize & issue PO" },
  { id: "futures", step: 5, label: "Futures", tip: "Step 5: Scrub Day 1–5 counterfactual branches side by side" },
];

export function TopBar({
  screen,
  snapshot,
  portConnected,
  remote,
  onNavigate,
  onToggleStop,
  onToggleScenarioMenu,
  onResetPreset,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const stopped = snapshot.run.stopped;
  const paused = snapshot.clock.paused;
  const isObserver = remote?.role === "observer";
  const isStale = remote !== undefined && remote.connection !== "live";
  const aiEngineMode = useInteractionStore((s) => s.aiEngineMode);
  const activeScenario = resolveScenarioMeta(snapshot.run.preset);

  const checklist = buildCrisisChecklist(snapshot);
  const pendingDecisionsCount = checklist.filter(
    (c) => c.status === "clarify" || c.status === "action",
  ).length;

  const statusMeta = isStale
    ? {
        label: remote.connection === "closed" ? "Disconnected" : "Reconnecting",
        tone: "danger" as const,
        tip: "Server connection interrupted — purchasing paused until synced.",
      }
    : stopped
      ? {
          label: "Stopped",
          tone: "danger" as const,
          tip: "Emergency Stop active: approvals disarmed and ordering halted.",
        }
      : isObserver
        ? {
            label: "Observer",
            tone: "neutral" as const,
            tip: "Read-only observer session.",
          }
        : paused
          ? {
              label: pendingDecisionsCount > 0 ? "Paused · Waiting" : "Paused",
              tone: pendingDecisionsCount > 0 ? ("warn" as const) : ("neutral" as const),
              tip:
                pendingDecisionsCount > 0
                  ? "Clock paused while waiting on your decision. Click for renderer telemetry."
                  : "Simulation clock is paused. Press Play or Watch Delivery to advance time.",
            }
          : {
              label: snapshot.run.guided
                ? `Guided · ${snapshot.clock.speed}×`
                : `Auto Agent · ${snapshot.clock.speed}×`,
              tone: "ok" as const,
              tip: snapshot.run.guided
                ? `Guided mode running at ${snapshot.clock.speed}× — pauses for human sign-off on decisions.`
                : `Autonomous Agent enabled & running at ${snapshot.clock.speed}× — auto-executes safe low-risk orders while pausing on policy breaches.`,
            };

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <header className="forge-header" role="banner">
      <div className="forge-header-left">
        <button
          type="button"
          className="forge-brand"
          aria-label="FORGE home — return to Factory"
          title="Return to Factory overview"
          onClick={() => onNavigate("factory")}
        >
          <svg
            className="forge-brand-bars"
            viewBox="0 0 38 24"
            aria-hidden="true"
          >
            <path
              fill="#ff7900"
              d="M1 22 10 2h6L7 22zm10 0 9-20h6l-9 20zm10 0 9-20h6l-9 20z"
            />
          </svg>
          <span>FORGE</span>
        </button>

        <nav className="forge-nav" aria-label="Primary views">
          {NAV_TABS.map((tab) => {
            const isCurrent = screen === tab.id;
            const showBadge = tab.id === "decisions" && pendingDecisionsCount > 0;
            return (
              <button
                key={tab.id}
                type="button"
                className="forge-nav-btn"
                title={tab.tip}
                aria-current={isCurrent ? "page" : undefined}
                onClick={() => onNavigate(tab.id)}
              >
                <span className="forge-nav-step" aria-hidden="true">
                  {tab.step}
                </span>
                <span>{tab.label}</span>
                {showBadge && (
                  <span
                    className="forge-nav-badge"
                    aria-label={`${pendingDecisionsCount} pending`}
                  >
                    {pendingDecisionsCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="forge-header-right">
        {/* Prominent Scenario Switcher + Mission Hub access */}
        <div className="forge-scenario-wrap" ref={menuRef}>
          <button
            type="button"
            className={`forge-scenario-btn is-${activeScenario.tone}`}
            data-testid="scenario-switcher-btn"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            disabled={isObserver}
            title={
              isObserver
                ? "Observer sessions cannot switch scenarios"
                : `Active mission: ${activeScenario.label}. Click to switch scenario or open Mission Hub.`
            }
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Layers size={14} className="forge-scenario-icon" aria-hidden="true" />
            <span className="forge-scenario-name">{activeScenario.shortLabel}</span>
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={`forge-scenario-chev${menuOpen ? " is-open" : ""}`}
            />
          </button>

          {menuOpen && (
            <div
              className="forge-scenario-menu"
              role="menu"
              aria-label="Switch simulation scenario"
              data-testid="scenario-menu"
            >
              <div className="forge-scenario-menu-head">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <strong>Missions &amp; Scenarios</strong>
                  <button
                    type="button"
                    className="forge-scenario-hub-link"
                    data-testid="open-mission-hub-btn"
                    onClick={() => {
                      setMenuOpen(false);
                      useInteractionStore.getState().openMissionModal();
                    }}
                  >
                    <Compass size={13} aria-hidden="true" />
                    <span>Mission Hub</span>
                  </button>
                </div>
                <span>Select any scenario to reset &amp; explore</span>
              </div>
              {SCENARIOS.map((sc) => {
                const isActive = sc.id === snapshot.run.preset;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    data-testid={`scenario-option-${sc.id}`}
                    className={`forge-scenario-item${isActive ? " is-active" : ""}`}
                    onClick={() => {
                      setMenuOpen(false);
                      onResetPreset(sc.id);
                    }}
                  >
                    <div className="forge-scenario-item-top">
                      <span className="forge-scenario-item-label">
                        {isActive && <Check size={14} color="#52e7cb" aria-hidden="true" />}
                        <span>
                          {sc.order}. {sc.label}
                        </span>
                      </span>
                      <span className={`forge-scenario-badge is-${sc.tone}`}>
                        {sc.badge}
                      </span>
                    </div>
                    <p className="forge-scenario-item-desc">{sc.story}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Clickable AI Engine Badge (Deterministic vs Gemini Decision Model) */}
        <Tooltip
          placement="bottom"
          title={aiEngineMode === "gemini" ? "Gemini Decision Model Active" : "Deterministic Decision AI Active"}
          body={
            aiEngineMode === "gemini"
              ? "Using gemini-decision-1 calibrated probabilities with deterministic safety fallback. Click to switch engine or update API key."
              : "Using $0 local deterministic scoring & policy gates. Click to switch to Gemini Decision Model."
          }
        >
          <button
            type="button"
            className={`forge-ai-mode-pill${aiEngineMode === "gemini" ? " is-gemini" : ""}`}
            data-testid="ai-mode-pill"
            onClick={() => useInteractionStore.getState().startTutorial(5)}
          >
            {aiEngineMode === "gemini" ? (
              <Sparkles size={13} aria-hidden="true" />
            ) : (
              <Cpu size={13} aria-hidden="true" />
            )}
            <span>{aiEngineMode === "gemini" ? "Gemini AI" : "Default AI"}</span>
          </button>
        </Tooltip>

        {/* Honest Agent & Clock State Pill */}
        <Tooltip placement="bottom" title={`Status: ${statusMeta.label}`} body={statusMeta.tip}>
          <button
            type="button"
            className={`forge-status-pill is-${statusMeta.tone}`}
            onClick={onToggleScenarioMenu}
            aria-label={`Simulation status: ${statusMeta.label}${portConnected ? "" : " (read-only preview)"}. Open renderer status`}
          >
            <span
              className={`forge-dot is-${statusMeta.tone}`}
              aria-hidden="true"
            />
            <span>{statusMeta.label}</span>
          </button>
        </Tooltip>

        {/* Shift Scorecard / Outcome Report */}
        <Tooltip
          placement="bottom"
          title="Shift Outcome Scorecard"
          body="Compare Without AI vs. Your Guided Run vs. Autonomous AI and see exact Decision AI savings."
        >
          <button
            type="button"
            className="forge-icon-btn"
            data-testid="scorecard-btn"
            aria-label="Open shift outcome scorecard"
            onClick={() => useInteractionStore.getState().openScorecard()}
          >
            <Award size={17} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>

        <Tooltip
          placement="bottom"
          title="Interactive Walkthrough"
          body="Replay the 6-step guided tour and choose Default AI vs. Gemini Decision Model."
        >
          <button
            type="button"
            className="forge-icon-btn forge-tour-trigger"
            data-testid="tutorial-btn"
            aria-label="Open guided tutorial"
            onClick={() => useInteractionStore.getState().startTutorial(0)}
          >
            <HelpCircle size={17} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>

        <Tooltip
          placement="bottom"
          align="right"
          title="Buyer Workspace & Simulation Lab"
          body="Open Approvals, Suppliers, Audit Timeline, Ask FORGE, Inject Events & Policy Rules."
        >
          <button
            type="button"
            className="forge-icon-btn forge-operator-btn"
            data-testid="operator-tools-btn"
            aria-label="Operator tools"
            onClick={() => useInteractionStore.getState().openDrawer("settings")}
          >
            <Settings size={17} strokeWidth={2} aria-hidden="true" />
          </button>
        </Tooltip>

        <span
          className="forge-clock"
          aria-label="Simulated factory clock"
          title="Simulated factory clock (IST, 5-day shift)"
        >
          <Clock size={15} strokeWidth={2} aria-hidden="true" />
          <time>{time(snapshot.clock.minute)}</time>
        </span>

        <button
          type="button"
          className={`forge-stop-btn${stopped ? " is-stopped" : ""}`}
          data-testid="stop-agent-btn"
          disabled={isObserver}
          title={
            isObserver
              ? "Observer sessions are read-only"
              : stopped
                ? "Resume agent monitoring (disarmed approvals require re-authorization)"
                : "Emergency Stop: immediately disarms open approvals and halts all ordering"
          }
          onClick={onToggleStop}
        >
          <span className="forge-stop-square" aria-hidden="true" />
          <span>{stopped ? "Resume" : "Stop agent"}</span>
        </button>
      </div>
    </header>
  );
}
