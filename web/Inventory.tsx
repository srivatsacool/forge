import { useState } from "react";
import {
  seed,
  stock,
  money,
  time,
  quantity,
  type Material,
  type SimulationSnapshot,
} from "../contracts";
import "./inventory.css";
export function Inventory({
  snapshot: s,
  onSelect,
}: {
  snapshot: SimulationSnapshot;
  onSelect?: (m: Material) => void;
}) {
  const [selected, select] = useState<Material>("film");
  const line = stock(s, selected);
  return (
    <section className="inventory-fallback" aria-label="Inventory inspector">
      <header>
        <img alt="" width="38" height="38" src="/forge.svg" />
        <strong>FORGE</strong>
        <span>Factory inventory</span>
        <time>{time(s.clock.minute)}</time>
      </header>
      <main>
        <p>
          {s.production.shipped} / {s.run.target} pumps shipped &nbsp; · &nbsp;{" "}
          {money(s.run.budget - s.spent)} available
        </p>
        <h1>TORRENT P100</h1>
        <div className="inventory-scroll">
          <table>
            <thead>
              <tr>
                <th>Material</th>
                <th>On hand</th>
                <th>Daily use</th>
                <th>Required</th>
                <th>Net shortage</th>
              </tr>
            </thead>
            <tbody>
              {seed.bom.map((b) => {
                const x = stock(s, b.id),
                  fmt = (n: number | null) => quantity(b.id, n);
                return (
                  <tr key={b.id} aria-selected={selected === b.id}>
                    <th scope="row">
                      <button
                        onClick={() => {
                          select(b.id);
                          onSelect?.(b.id);
                        }}
                      >
                        {b.name}
                      </button>
                    </th>
                    <td>{fmt(x.available)}</td>
                    <td>{fmt(x.daily)}</td>
                    <td>{fmt(x.required)}</td>
                    <td className={x.shortage === 0 ? "" : "attention"}>
                      {fmt(x.shortage)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p role="status">
          {seed.bom.find((b) => b.id === selected)?.name} ·{" "}
          {line.coverage === null
            ? "Verification required"
            : line.coverage.toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              }) + " shifts of cover"}{" "}
          · {line.inbound.length} inbound orders
          {line.neededBy !== null ? " · Needed by " + time(line.neededBy) : ""}
        </p>
      </main>
    </section>
  );
}
