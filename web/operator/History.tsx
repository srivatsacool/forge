import { useEffect, useState } from "react";
import {
  bom,
  money,
  quantity,
  time,
  type SimulationSnapshot,
} from "../../contracts";
import {
  compareHumanVsAutonomous,
  type HumanVsAutonomousComparison,
  exportAuditJson,
  exportAuditCsv,
  getShiftSummary,
} from "../simulation";
import type { ViewProps } from "../bridge";

function download(snapshot: SimulationSnapshot, format: "csv" | "json") {
  const text =
    format === "csv" ? exportAuditCsv(snapshot) : exportAuditJson(snapshot);
  const blob = new Blob([text], {
    type: format === "csv" ? "text/csv;charset=utf-8" : "application/json",
  });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "forge-" + snapshot.run.id + "." + format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function Comparison({ snapshot }: { snapshot: SimulationSnapshot }) {
  const [result, setResult] = useState<HumanVsAutonomousComparison>();
  const [message, setMessage] = useState("");
  function compare() {
    try {
      setResult(compareHumanVsAutonomous(snapshot));
      setMessage("");
    } catch (error) {
      setResult(undefined);
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to simulate the baseline.",
      );
    }
  }
  const rows = result
    ? [
        ["Shipped", result.human.shipped, result.autonomous.shipped],
        ["Overdue", result.human.overdueUnits, result.autonomous.overdueUnits],
        ["Spend", money(result.human.spent), money(result.autonomous.spent)],
        [
          "Duplicate spend avoided",
          money(result.human.avoided),
          money(result.autonomous.avoided),
        ],
        [
          "Assembly slots lost",
          result.human.idleSlots,
          result.autonomous.idleSlots,
        ],
        [
          "Packing slots lost",
          result.human.packingMisses,
          result.autonomous.packingMisses,
        ],
        [
          "Approvals",
          result.human.approvalCount,
          result.autonomous.approvalCount,
        ],
        [
          "Buyer overrides",
          result.human.overrides,
          result.autonomous.overrides,
        ],
      ]
    : [];
  return (
    <>
      <button
        className="op-primary"
        onClick={compare}
        disabled={snapshot.clock.minute < 5}
      >
        {result ? "Refresh comparison" : "Compare with automation"}
      </button>
      {message && <p role="alert">{message}</p>}
      {result && (
        <>
          <p>
            {time(result.comparedAtMinute)} · Seed {result.seed} ·{" "}
            {result.replayedCount} inputs replayed
          </p>
          {result.comparedAtMinute !== snapshot.clock.minute && (
            <p role="status">
              The clock has advanced. Refresh to compare the latest results.
            </p>
          )}
          <table aria-label="Buyer and autonomous outcomes">
            <thead>
              <tr>
                <th>Measure</th>
                <th>This run</th>
                <th>Auto</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, human, auto]) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  <td>{human}</td>
                  <td>{auto}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            The simulation replays the same scenario and seed in a separate
            copy. The automated buyer follows the opening policy and makes its
            own purchasing decisions.
          </p>
          {result.unmatchedInputs.length > 0 && (
            <details open>
              <summary>
                {result.unmatchedInputs.length} inputs excluded from the
                comparison
              </summary>
              {result.unmatchedInputs.map((event) => (
                <p key={event.sequence}>
                  #{event.sequence} · {time(event.simMinute)} · {event.message}
                  <br />
                  {event.reason}
                </p>
              ))}
            </details>
          )}
          {result.limitations.length > 0 && (
            <details>
              <summary>Comparison limits</summary>
              {result.limitations.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </details>
          )}
        </>
      )}
    </>
  );
}

export function Summary({
  snapshot,
  allowComparison = false,
}: {
  snapshot: SimulationSnapshot;
  allowComparison?: boolean;
}) {
  const s = getShiftSummary(snapshot);
  const values = {
    Shipped: s.shipped + " / " + s.target,
    Assembled: s.assembled,
    "Waiting for packaging": s.wip,
    Overdue: s.overdueUnits,
    "Incremental spend": money(s.spent),
    "Budget available": money(s.availableBudget),
    "Duplicate spend avoided": money(s.avoided),
    "Assembly slots lost": s.idleSlots,
    "Packing slots lost": s.packingMisses,
    Approvals: s.approvalCount,
    "Buyer overrides": s.overrides,
    "Open orders": s.openOrders,
    "Orders received": s.completedOrders,
  };
  return (
    <>
      <p>
        {s.runId} · {time(s.minute)} · Seed {snapshot.run.seed}
      </p>
      <h3>Daily shipments</h3>
      <div className="op-days">
        {s.dailyShipped.map((n, i) => (
          <span key={i}>
            Day {i + 1}
            <strong>{n}</strong>
            <meter min="0" max="20" value={n} />
          </span>
        ))}
      </div>
      {allowComparison && <Comparison snapshot={snapshot} />}
      <dl>
        {Object.entries(values).map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function History({
  port,
  snapshot,
  send,
  close,
  navigate,
  material,
}: ViewProps & { close: () => void }) {
  const [seq, setSeq] = useState(snapshot.events.at(-1)?.sequence ?? 1);
  const [past, setPast] = useState<SimulationSnapshot | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    let stale = false;
    setPast(null);
    setConfirm(false);
    setError("");
    port?.replay(seq).then(
      (s) => {
        if (!stale) setPast(s);
      },
      (e) => {
        if (!stale) setError(String(e));
      },
    );
    return () => {
      stale = true;
    };
  }, [seq, port, snapshot.run.id]);
  async function branch() {
    if (busy || !past) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    const result = await send({ type: "branch", sequence: seq });
    setBusy(false);
    if (result.ok) {
      close();
      navigate("factory", material);
    } else setError(result.message);
  }
  const event = snapshot.events.find((e) => e.sequence === seq);
  return (
    <>
      <div className="op-row">
        <strong>Read-only history</strong>
        <button onClick={() => download(snapshot, "json")}>Export JSON</button>
        <button onClick={() => download(snapshot, "csv")}>Export CSV</button>
      </div>
      <p>
        Inspect a checkpoint while the active run keeps its own clock. Exports
        include the entire active journal.
      </p>
      <label>
        Checkpoint
        <select value={seq} onChange={(e) => setSeq(+e.target.value)}>
          {snapshot.events.map((e) => (
            <option key={e.sequence} value={e.sequence}>
              #{e.sequence} · {time(e.simMinute)} ·{" "}
              {String(e.payload.message ?? e.type)}
            </option>
          ))}
        </select>
      </label>
      <input
        aria-label="Event sequence"
        type="range"
        min={1}
        max={snapshot.events.at(-1)?.sequence ?? 1}
        value={seq}
        onChange={(e) => setSeq(+e.target.value)}
      />
      {error && <p role="alert">{error}</p>}
      {past && event && (
        <>
          <h3>
            {time(event.simMinute)} · {event.entityId}
          </h3>
          <p>{String(event.payload.message ?? event.type)}</p>
          <details>
            <summary>Event record</summary>
            <pre>{JSON.stringify(event, null, 2)}</pre>
          </details>
          <div className="op-row">
            <button className="op-primary" disabled={busy} onClick={branch}>
              {confirm ? "Confirm new sandbox" : "Branch from checkpoint"}
            </button>
            {confirm && (
              <button onClick={() => setConfirm(false)}>Cancel</button>
            )}
          </div>
          {confirm && (
            <p>
              This switches to a new paused run. The original journal stays in
              local storage.
            </p>
          )}
          <Summary snapshot={past} />
          <h3>Checkpoint inventory</h3>
          <dl>
            {Object.values(past.inventory).map((lot) => (
              <div key={lot.material}>
                <dt>{bom[lot.material].name}</dt>
                <dd>{quantity(lot.material, lot.onHand)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </>
  );
}
