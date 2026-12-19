import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  ClipboardCheck,
  History as HistoryIcon,
  MessageCircle,
  SlidersHorizontal,
  Truck,
  X,
  Zap,
} from "lucide-react";
import { bom, money, time, type Action, type Material } from "../../contracts";
import { canChangeRun, type ViewProps } from "../bridge";
import {
  useActiveDrawer,
  useInteractionStore,
  useModelRouting,
  type DrawerId,
} from "../interaction";
import { answerAskForge, type AskForgeAnswer } from "../simulation";
import { SCENARIOS } from "../visual/scenarios";
import { useVisualStore } from "../visual/store";
import { History, Summary } from "./History";
import {
  ClockControls,
  Inbox,
  Inject,
  Policy,
  type ToolProps,
} from "./Actions";
import "./operator.css";

const labels = {
  settings: "Operator tools",
  inject: "Inject event",
  supplier: "Suppliers",
  approvals: "Approvals & orders",
  audit: "Audit timeline",
  policy: "Spending policy",
  summary: "Shift summary",
  "ask-forge": "Ask FORGE",
  scenarios: "Scenarios",
  none: "",
};
const buyerSections = [
  ["scenarios", Zap],
  ["approvals", ClipboardCheck],
  ["supplier", Truck],
  ["summary", BookOpen],
  ["audit", HistoryIcon],
  ["ask-forge", MessageCircle],
] as const;
const labSections = [
  ["inject", Zap],
  ["policy", SlidersHorizontal],
] as const;
const faults = {
  simulateLlmLoss: "Model unavailable",
  simulateOfflineFeeds: "Offline evidence feeds",
  simulateEmptyState: "Empty evidence inbox",
  simulateImportError: "Invalid inventory import",
  simulateReconnectFailure: "Reconnect failed",
};
export function restricted(action: Action) {
  const f = useInteractionStore.getState().modelRouting;
  if (
    !(
      f.simulateReconnectFailure ||
      f.simulateImportError ||
      f.simulateOfflineFeeds
    )
  )
    return false;
  return (
    action.type === "manual" ||
    (action.type === "review" &&
      ["approve", "submit"].includes(action.action)) ||
    (action.type === "guided" && !action.enabled) ||
    action.type === "resume"
  );
}

function Settings(props: ToolProps) {
  const open = useInteractionStore((s) => s.openDrawer);
  const model = useModelRouting();
  const setModel = useInteractionStore((s) => s.setModelRouting);
  return (
    <>
      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", opacity: 0.65, marginBottom: 6 }}>
        Buyer Workspace
      </div>
      <nav aria-label="Buyer tools" className="op-links">
        {buyerSections.map(([id, Icon]) => (
          <button key={id} onClick={() => open(id)}>
            <Icon size={18} />
            {labels[id]}
          </button>
        ))}
      </nav>
      <div style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: "0.06em", opacity: 0.65, margin: "12px 0 6px" }}>
        Simulation Lab (Advanced)
      </div>
      <nav aria-label="Simulation lab tools" className="op-links">
        {labSections.map(([id, Icon]) => (
          <button key={id} onClick={() => open(id)}>
            <Icon size={18} />
            {labels[id]}
          </button>
        ))}
      </nav>
      <ClockControls {...props} />
      <details>
        <summary>Simulation Lab · Faults &amp; Model Routing</summary>
        <p>
          Browser demo · Scripted bulletins · Deterministic scoring. No paid
          calls.
        </p>
        <label>
          Explanation source
          <select
            value={model.selectedModel}
            onChange={(e) => setModel({ selectedModel: e.target.value })}
          >
            <option value="deterministic-fallback">Deterministic rules</option>
            <option value="scripted">
              Scripted analyst with rule fallback
            </option>
          </select>
        </label>
        <p>
          {model.simulateLlmLoss
            ? "Model unavailable. Using deterministic explanations."
            : model.selectedModel === "scripted"
              ? "Scripted analysis uses the recorded scenario evidence."
              : "Rules use the active quotes and inventory."}
        </p>
        {(Object.keys(faults) as (keyof typeof faults)[]).map((k) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={model[k]}
              disabled={props.busy}
              onChange={async (e) => {
                const enabled = e.target.checked;
                setModel({ [k]: enabled });
                if (
                  enabled &&
                  [
                    "simulateOfflineFeeds",
                    "simulateImportError",
                    "simulateReconnectFailure",
                  ].includes(k) &&
                  !props.snapshot.run.stopped
                ) {
                  await props.run({ type: "stop" });
                }
              }}
            />
            Simulate {faults[k].toLowerCase()}
          </label>
        ))}
        {model.simulateImportError && (
          <p role="alert">
            Import rejected. Unknown measurement “units”. Last verified
            inventory retained.
          </p>
        )}
        {model.simulateReconnectFailure && (
          <p role="alert">Connection stale. New purchases disabled.</p>
        )}
        {model.simulateOfflineFeeds && (
          <p role="alert">Refresh failed. Check evidence before resuming.</p>
        )}
        <button
          disabled={props.busy}
          onClick={() =>
            setModel({
              simulateLlmLoss: false,
              simulateOfflineFeeds: false,
              simulateEmptyState: false,
              simulateImportError: false,
              simulateReconnectFailure: false,
            })
          }
        >
          Restore demo services
        </button>
        <p>
          Restoring service leaves the agent stopped until the buyer resumes it.
        </p>
      </details>
      <details>
        <summary>Evidence inbox</summary>
        {model.simulateEmptyState || !props.snapshot.evidence.length ? (
          <p>No bulletins in the inbox.</p>
        ) : (
          props.snapshot.evidence.map((e) => (
            <p key={e.id}>
              {e.id} · {e.source} · {time(e.minute)}
              <br />
              {e.summary}{" "}
              {e.expiresAt <= props.snapshot.clock.minute
                ? "Expired"
                : e.confirmed
                  ? "Confirmed"
                  : "Unverified"}{" "}
              · Valid until {time(e.expiresAt)}
            </p>
          ))
        )}
      </details>
    </>
  );
}

function ScenariosPanel({ snapshot, reset, close, busy }: ToolProps) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <p style={{ margin: "0 0 4px", fontSize: 13, opacity: 0.85 }}>
        Switch between all 6 crisis presets. Resetting clears the clock, approvals, and open events.
      </p>
      {SCENARIOS.map((sc) => {
        const isActive = snapshot.run.preset === sc.id;
        return (
          <button
            key={sc.id}
            type="button"
            disabled={busy}
            aria-pressed={isActive}
            onClick={() => {
              close();
              void reset(sc.id);
            }}
            style={{
              textAlign: "left",
              padding: "10px 12px",
              borderRadius: 10,
              border: isActive
                ? "1px solid #ff7900"
                : "1px solid rgba(255,255,255,0.14)",
              background: isActive
                ? "rgba(255,121,0,0.12)"
                : "rgba(255,255,255,0.04)",
              cursor: "pointer",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <strong>{sc.label}</strong>
              <span style={{ fontSize: 11.5, opacity: 0.8 }}>{sc.badge}</span>
            </div>
            <div style={{ fontSize: 12.5, opacity: 0.78, marginTop: 3 }}>
              {sc.description}
            </div>
          </button>
        );
      })}
    </div>
  );
}

const SUPPLIER_FILTER_TABS: Array<{ id: Material | "all"; label: string }> = [
  { id: "all", label: "All (15)" },
  { id: "film", label: "Film" },
  { id: "bearing", label: "Bearings" },
  { id: "steel", label: "Steel" },
  { id: "gasket", label: "Gasket" },
  { id: "paint", label: "Paint" },
];

function Suppliers({ snapshot: s, close, navigate }: ToolProps) {
  const filter = useInteractionStore((st) => st.supplierFilterMaterial);
  const setFilter = useInteractionStore((st) => st.setSupplierFilterMaterial);
  const visible =
    filter === "all"
      ? s.suppliers
      : s.suppliers.filter((v) => v.material === filter);
  return (
    <>
      <div
        role="tablist"
        aria-label="Filter suppliers by material"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 6,
          marginBottom: 10,
        }}
      >
        {SUPPLIER_FILTER_TABS.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(tab.id)}
              style={{
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 12,
                border: active
                  ? "1px solid #52e7cb"
                  : "1px solid rgba(255,255,255,0.16)",
                background: active
                  ? "rgba(82,231,203,0.14)"
                  : "rgba(255,255,255,0.04)",
                color: active ? "#52e7cb" : "inherit",
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      <p style={{ margin: "0 0 8px", fontSize: 12, opacity: 0.78 }}>
        Showing {visible.length} of {s.suppliers.length} suppliers
        {filter !== "all" ? ` for ${bom[filter].name}` : ""}.
      </p>
      {visible.map((v) => {
        const route = s.routes.find((r) => r.supplierId === v.id);
        const lead = route?.leadMinutes ?? v.leadMinutes;
        return (
          <details key={v.id}>
            <summary>
              {v.name} · {bom[v.material].name} · {money(v.price)}
            </summary>
            <p>
              {v.approved ? "Approved" : "Unapproved"} ·{" "}
              {v.specValid ? "Compatible" : "Invalid specification"} ·{" "}
              {route?.blocked ? "Route blocked" : v.risk + " risk"}
            </p>
            <p>
              MOQ {v.moq} · {v.capacity} packs available ·{" "}
              {bom[v.material].packName}
              <br />
              {v.reliability}% on time · {v.quality}% acceptance · ETA{" "}
              {time(s.clock.minute + lead)}
            </p>
            <button
              onClick={() => {
                useInteractionStore
                  .getState()
                  .setSelectedEntity("supplier", v.id);
                close();
                navigate("supply-map", v.material);
              }}
            >
              View route
            </button>
          </details>
        );
      })}
    </>
  );
}
function Ask({ snapshot, material, close, navigate }: ToolProps) {
  const [answer, setAnswer] = useState<AskForgeAnswer>();
  const [question, setQuestion] = useState("");
  const [at, setAt] = useState(0);
  const model = useModelRouting();
  function ask(q: string) {
    setQuestion(q);
    setAt(snapshot.clock.minute);
    setAnswer(answerAskForge(q, snapshot, material));
  }
  const jump = answer?.cameraJump;
  return (
    <>
      <p>
        Read-only ·{" "}
        {model.simulateLlmLoss
          ? "Model unavailable · Deterministic fallback"
          : model.selectedModel === "scripted"
            ? "Scripted analyst"
            : "Deterministic explanation"}
      </p>
      {[
        "Why this supplier?",
        "Show affected machines",
        "What if demand rises by 50?",
      ].map((q) => (
        <div className="op-row" key={q}>
          <button onClick={() => ask(q)}>{q}</button>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <label>
          Question
          <input
            value={question}
            required
            onChange={(e) => setQuestion(e.target.value)}
          />
        </label>
        <button className="op-primary">Ask</button>
      </form>
      {answer && (
        <>
          <h3>{answer.question}</h3>
          <p>
            {time(at)} · {answer.answer}
          </p>
          <p>
            Sources ·{" "}
            {["Inventory", "BOM v1", ...answer.evidenceIds].join(" · ")}
          </p>
          {answer.whatIfBranches?.map((b) => (
            <p key={b.id}>
              {b.id} · {b.supplierId} · {b.frames.at(-1)?.shipped} shipped ·{" "}
              {money(b.cost)}
            </p>
          ))}
          {jump && (
            <button
              onClick={() => {
                close();
                navigate(jump.screen, jump.material);
                if (jump.screen === "factory") {
                  const station =
                    jump.station === "packaging" ? "packaging" : "assembly";
                  useVisualStore.getState().selectStation(station, true);
                  useVisualStore
                    .getState()
                    .requestCamera({ kind: "focus", station });
                }
              }}
            >
              {jump.screen === "factory"
                ? "Focus station"
                : "Open " + jump.screen + " for current demand"}
            </button>
          )}
        </>
      )}
    </>
  );
}

export function Operator(props: ViewProps) {
  const id = useActiveDrawer();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useInteractionStore((s) => s.closeDrawer);
  const open = useInteractionStore((s) => s.openDrawer);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (id === "none") {
      el.close();
      return;
    }
    useVisualStore.getState().setDrawer(null);
    if (!el.open) el.showModal();
    el.scrollTop = 0;
    setMessage("");
    el.querySelector("h2")?.focus();
  }, [id]);
  useEffect(() => {
    function keyboard(e: KeyboardEvent) {
      if (e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        if (id === "none") open("settings");
        else close();
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [close, id, open]);
  async function run(action: Action) {
    if (lock.current) return false;
    if (!canChangeRun(props.remote)) {
      setMessage(
        props.remote?.role === "observer"
          ? "Observer session is read-only."
          : "Live connection is stale. Wait for reconnection before changing the run.",
      );
      return false;
    }
    lock.current = true;
    setBusy(true);
    try {
      const result = await props.send(action);
      setMessage(result.message);
      return result.ok;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const toolProps = {
    ...props,
    close,
    run,
    busy: busy || !canChangeRun(props.remote),
  };
  function body(id: DrawerId) {
    switch (id) {
      case "settings":
        return <Settings {...toolProps} />;
      case "scenarios":
        return <ScenariosPanel {...toolProps} />;
      case "inject":
        return <Inject {...toolProps} />;
      case "approvals":
        return <Inbox {...toolProps} />;
      case "summary":
        return <Summary snapshot={props.snapshot} allowComparison />;
      case "audit":
        return <History {...toolProps} />;
      case "supplier":
        return <Suppliers {...toolProps} />;
      case "ask-forge":
        return <Ask {...toolProps} />;
      case "policy":
        return <Policy {...toolProps} />;
    }
  }
  return (
    <dialog
      className="operator"
      ref={dialog}
      aria-labelledby="operator-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (
          e.target === dialog.current &&
          e.clientX < dialog.current.getBoundingClientRect().left
        )
          close();
      }}
    >
      <header>
        {id !== "settings" && (
          <button
            aria-label="Back to operator tools"
            onClick={() => open("settings")}
          >
            <ArrowLeft size={18} />
          </button>
        )}
        <h2 tabIndex={-1} id="operator-heading">
          {labels[id]}
        </h2>
        <button aria-label="Close operator tools" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <section key={props.snapshot.run.id}>
        {message && <p role="status">{message}</p>}
        {body(id)}
      </section>
    </dialog>
  );
}
