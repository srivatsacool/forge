import { useEffect, useState, type FormEvent } from "react";
import {
  Action,
  bom,
  dayEnd,
  Material,
  money,
  quantity,
  seed,
  time,
  type SimulationSnapshot,
} from "../../contracts";
import { applyAction, cloneSnapshot } from "../simulation";
import type { ViewProps } from "../bridge";
import { useInteractionStore } from "../interaction";

export type ToolProps = ViewProps & {
  close: () => void;
  run: (action: Action) => Promise<boolean>;
  busy: boolean;
};
const types = {
  demand: "Demand",
  weather: "Bridge closure",
  quote: "Supplier price",
  supplier: "Capacity and quality",
  delay: "Delay inbound",
  receipt: "Partial receipt",
  stock: "Stock count",
  evidence: "Bulletin verification",
  manual: "Competing manual PO",
  agent: "Agent availability",
};
type Kind = keyof typeof types;
function previewChange(s: SimulationSnapshot, action: Action) {
  const next = cloneSnapshot(s);
  const before = s.events.length;
  const result = applyAction(next, action);
  return {
    action,
    ok: result.ok,
    message: result.message,
    version: s.version,
    events: next.events.slice(before).map((e) => String(e.payload.message)),
    spend: next.spent - s.spent,
  };
}
export function Inject({ snapshot: s, material, run, busy }: ToolProps) {
  const injectPresetKind = useInteractionStore((st) => st.injectPresetKind);
  const clearInjectPresetKind = useInteractionStore((st) => st.clearInjectPresetKind);
  const [kind, setKind] = useState<Kind>(injectPresetKind ?? "demand");
  useEffect(() => {
    if (injectPresetKind) {
      setKind(injectPresetKind);
      clearInjectPresetKind();
    }
  }, [injectPresetKind, clearInjectPresetKind]);
  const [id, setId] = useState(
    s.suppliers.find((v) => v.material === material && v.preferred)?.id ??
      s.suppliers[0].id,
  );
  const supplier = s.suppliers.find((v) => v.id === id)!;
  const [mat, setMat] = useState(material);
  const orders = s.orders.filter((o) =>
    ["confirmed", "partial", "shipped"].includes(o.status),
  );
  const [orderId, setOrderId] = useState(orders[0]?.id);
  const order = orders.find((o) => o.id === orderId) ?? orders[0];
  const [preview, setPreview] = useState<ReturnType<
    typeof previewChange
  > | null>(null);
  const [error, setError] = useState("");
  function prepare(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const value = Number(data.get("value"));
    const yes = data.get("yes") === "yes";
    const event = (() => {
      switch (kind) {
        case "stock":
          return { kind, material: mat, quantity: value };
        case "demand":
          return { kind, target: value };
        case "weather":
          return { kind, flood: yes };
        case "evidence":
          return { kind, confirmed: yes };
        case "quote":
          return { kind, supplierId: id, price: Math.round(value * 100) };
        case "supplier":
          return {
            kind,
            supplierId: id,
            capacity: value,
            quality: Number(data.get("quality")),
            approved: data.has("approved"),
            specValid: data.has("valid"),
          };
        case "delay":
          return { kind, orderId: order?.id, minutes: value };
        case "receipt":
          return { kind, orderId: order?.id, quantity: value };
      }
    })();
    const parsed = Action.safeParse(
      kind === "agent"
        ? { type: yes ? "resume" : "stop" }
        : kind === "manual"
          ? {
              type: "manual",
              supplierId: id,
              packs: value,
              reason: String(data.get("reason")).trim(),
            }
          : { type: "inject", event },
    );
    if (!parsed.success) {
      setError("Enter a valid quantity, unit and reason for this event.");
      return;
    }
    setError("");
    setPreview(previewChange(s, parsed.data));
  }
  const step = kind === "quote" ? 0.01 : 1;
  const field = {
    demand: ["Pump target", s.run.target + 50],
    quote: [
      "Price per " + bom[supplier.material].packName + " (₹)",
      supplier.price / 100,
    ],
    supplier: ["Capacity in packs", supplier.capacity],
    delay: ["Delay in minutes", 1440],
    receipt: [
      "Quantity received (" + (order ? bom[order.material].unit : "") + ")",
      order ? Math.ceil((order.quantity - order.received) / 2) : 1,
    ],
    stock: [
      "Verified count (" + bom[mat].unit + ")",
      s.inventory[mat].onHand ?? 0,
    ],
    manual: [
      "Order quantity in packs",
      s.decisions
        .find((d) => d.material === supplier.material)
        ?.quotes.find((q) => q.supplierId === id)?.packs ?? 1,
    ],
    agent: null,
    evidence: null,
    weather: null,
  }[kind];
  return (
    <>
      <p>
        Preview changes in a copy of {s.run.id}. Pause the clock to keep the
        preview current.
      </p>
      {!s.clock.paused && (
        <button onClick={() => run({ type: "pause" })}>Pause simulation</button>
      )}
      <form
        onSubmit={prepare}
        onChange={() => {
          setError("");
          setPreview(null);
        }}
      >
        <label>
          Event
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as Kind)}
          >
            {Object.entries(types).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {["quote", "supplier", "manual"].includes(kind) && (
          <label>
            Supplier
            <select value={id} onChange={(e) => setId(e.target.value)}>
              {s.suppliers.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name} · {bom[v.material].name}
                </option>
              ))}
            </select>
          </label>
        )}
        {kind === "stock" && (
          <label>
            Material
            <select
              value={mat}
              onChange={(e) => setMat(Material.parse(e.target.value))}
            >
              {seed.bom.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {["delay", "receipt"].includes(kind) &&
          (order ? (
            <label>
              Inbound PO
              <select
                value={order.id}
                onChange={(e) => setOrderId(e.target.value)}
              >
                {orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.id} · {quantity(o.material, o.quantity - o.received)} due
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p>No open inbound orders. Create a manual order first.</p>
          ))}
        {field && (
          <label key={[kind, id, mat, order?.id].join("/")}>
            {field[0]}
            <input
              required
              type="number"
              name="value"
              min={["supplier", "stock"].includes(kind) ? 0 : step}
              step={step}
              max={
                kind === "receipt" && order
                  ? order.quantity - order.received
                  : 100000000
              }
              defaultValue={field[1]}
            />
          </label>
        )}
        {kind === "supplier" && (
          <div key={id}>
            <label>
              Quality acceptance (%)
              <input
                required
                type="number"
                name="quality"
                min="0"
                max="100"
                defaultValue={supplier.quality}
              />
            </label>
            <label>
              <input
                type="checkbox"
                name="approved"
                defaultChecked={supplier.approved}
              />
              Approved supplier
            </label>
            <label>
              <input
                type="checkbox"
                name="valid"
                defaultChecked={supplier.specValid}
              />
              Valid specification
            </label>
          </div>
        )}
        {kind === "manual" && (
          <>
            <p>
              {money(supplier.price)} per {bom[supplier.material].packName}.
              Freight and tax included.
            </p>
            <label>
              Reason for manual order
              <input required name="reason" maxLength={240} />
            </label>
          </>
        )}
        {["agent", "weather", "evidence"].includes(kind) && (
          <label>
            New state
            <select name="yes" key={kind}>
              <option value="yes">
                {kind === "agent"
                  ? "Resume agent"
                  : kind === "weather"
                    ? "Flooded"
                    : "Confirmed"}
              </option>
              <option value="no">
                {kind === "agent"
                  ? "Stop agent"
                  : kind === "weather"
                    ? "Open"
                    : "Unverified"}
              </option>
            </select>
          </label>
        )}
        <button
          disabled={busy || (!order && ["delay", "receipt"].includes(kind))}
        >
          Preview event
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <div role="region" aria-label="Event preview">
          <h3>Preview · {money(preview.spend)} additional spend</h3>
          <p>{preview.message}</p>
          {preview.events.map((m, i) => (
            <p key={i}>{m}</p>
          ))}
          {preview.version !== s.version ? (
            <p role="alert">State changed. Preview again.</p>
          ) : (
            preview.ok && (
              <button
                disabled={busy}
                className="op-primary"
                onClick={async () => {
                  if (await run(preview.action)) setPreview(null);
                }}
              >
                Apply event
              </button>
            )
          )}
        </div>
      )}
    </>
  );
}
export function Policy({ snapshot: s, run, busy }: ToolProps) {
  return (
    <form
      key={s.policy.version}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void run({
          type: "policy",
          budget: Math.round(Number(f.get("budget")) * 100),
          policy: {
            version: s.policy.version + 1,
            autoLimit: Math.round(Number(f.get("limit")) * 100),
            riseLimitPct: Number(f.get("rise")),
            urgent: f.has("urgent"),
            allowLate: f.has("late"),
          },
        });
      }}
    >
      <p>
        Changes invalidate open approvals. The total budget includes{" "}
        {money(s.spent)} already committed.
      </p>
      <label>
        Total budget (₹)
        <input
          name="budget"
          type="number"
          min={s.spent / 100}
          max="100000000"
          step="0.01"
          required
          defaultValue={s.run.budget / 100}
        />
      </label>
      <label>
        Automatic order limit (₹)
        <input
          name="limit"
          type="number"
          min="0"
          max="100000000"
          step="0.01"
          required
          defaultValue={s.policy.autoLimit / 100}
        />
      </label>
      <label>
        Price rise limit (%)
        <input
          name="rise"
          type="number"
          min="0"
          max="100"
          required
          defaultValue={s.policy.riseLimitPct}
        />
      </label>
      <label>
        <input type="checkbox" name="urgent" defaultChecked={s.policy.urgent} />
        Urgent delivery ranking
      </label>
      <label>
        <input
          type="checkbox"
          name="late"
          defaultChecked={s.policy.allowLate}
        />
        Allow documented late exceptions
      </label>
      <button className="op-primary" disabled={busy}>
        Save policy
      </button>
    </form>
  );
}
export function Inbox({ snapshot: s, run, busy, close, navigate }: ToolProps) {
  const open = useInteractionStore((a) => a.openDrawer);
  return (
    <>
      {s.inventory.paint.onHand === null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run({
              type: "resolve",
              unit: f.get("unit") === "L" ? "L" : "drum",
              reason: String(f.get("reason")).trim(),
            });
          }}
        >
          <h3>Verify orange paint</h3>
          <p>
            Imported {s.inventory.paint.rawValue} units. Previous count was 40
            drums. Check the physical label before continuing.
          </p>
          <label>
            Verified unit
            <select name="unit" required defaultValue="">
              <option value="" disabled>
                Choose a unit
              </option>
              <option value="L">Litres</option>
              <option value="drum">20 L drums</option>
            </select>
          </label>
          <label>
            Verified by and evidence
            <input required name="reason" pattern=".*\S.*" maxLength={240} />
          </label>
          <button disabled={busy} className="op-primary">
            Resolve units
          </button>
        </form>
      )}
      <h3>Decisions</h3>
      {s.decisions.map((d) => (
        <details key={d.id} open={!!d.shortage || d.shortage === null}>
          <summary>
            {bom[d.material].name} · {d.status}
          </summary>
          <p>{d.reason}</p>
          {!!d.quotes.length && (
            <button
              onClick={() => {
                close();
                navigate("decisions", d.material);
              }}
            >
              Review {bom[d.material].name.toLowerCase()}
            </button>
          )}
        </details>
      ))}
      <h3>Approvals</h3>
      {!s.approvals.length && <p>No approvals recorded.</p>}
      {s.approvals
        .slice()
        .reverse()
        .map((a) => (
          <p key={a.id}>
            {a.supplierId} · {money(a.total)} · {a.status} · {a.actor} ·{" "}
            {a.reason} · Valid until {time(a.expiresAt)}
          </p>
        ))}
      <div className="op-row">
        <h3>Purchase orders</h3>
        <button onClick={() => open("inject")}>Manual PO or event</button>
      </div>
      {!s.orders.length && <p>No purchase orders.</p>}
      {s.orders.map((o) => (
        <details key={o.id} open>
          <summary>
            {o.id} · {o.status}
          </summary>
          <p>
            {o.supplierId} · {quantity(o.material, o.received)} of{" "}
            {quantity(o.material, o.quantity)} received · {money(o.total)} · ETA{" "}
            {time(o.eta)}
          </p>
          {o.status === "confirmed" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run({
                  type: "cancel",
                  orderId: o.id,
                  reason: String(
                    new FormData(e.currentTarget).get("reason"),
                  ).trim(),
                });
              }}
            >
              <label>
                Cancellation reason
                <input name="reason" required maxLength={240} />
              </label>
              <button disabled={busy}>Request cancellation</button>
            </form>
          )}
          {["shipped", "received", "partial"].includes(o.status) && (
            <p>Received or shipped goods require return handling.</p>
          )}
        </details>
      ))}
    </>
  );
}
export function ClockControls({ snapshot: s, run, busy }: ToolProps) {
  const end = seed.days;
  const next = Array.from({ length: end }, (_, i) => dayEnd(i + 1)).find(
    (t) => t > s.clock.minute,
  );
  return (
    <>
      <h3>
        {time(s.clock.minute)} · {s.clock.paused ? "Paused" : "Running"}
      </h3>
      <div className="op-row">
        <button
          disabled={busy || !next}
          onClick={() => run({ type: s.clock.paused ? "play" : "pause" })}
        >
          {s.clock.paused ? "Play" : "Pause"}
        </button>
        <button
          disabled={busy || !next}
          onClick={() =>
            next && run({ type: "step", minutes: next - s.clock.minute })
          }
        >
          Step to shift end
        </button>
      </div>
      <p>
        {s.run.guided
          ? "Guided mode pauses for buyer review."
          : "Autonomous mode can issue eligible simulated orders."}
      </p>
      <button
        disabled={busy}
        onClick={() => run({ type: "guided", enabled: !s.run.guided })}
      >
        {s.run.guided
          ? "Enable autonomous purchasing"
          : "Return to guided mode"}
      </button>
    </>
  );
}
