import {
  bom,
  money,
  quantity,
  stock,
  time,
  type ForecastBranch,
  type Material,
  type SimulationSnapshot,
} from "../../contracts";
import { cloneSnapshot, evaluateAllDecisions } from "./engine";
import { computeFutures } from "./futures";
import type { ManagedMaterial } from "./types";

export interface AskForgeAnswer {
  supported: boolean;
  question: string;
  answer: string;
  evidenceIds: string[];
  cameraJump: {
    screen: "factory" | "component" | "supply-map" | "decisions" | "futures";
    material: Material;
    station: string;
  } | null;
  whatIfBranches?: ForecastBranch[];
}

export function answerAskForge(
  question: string,
  snapshot: SimulationSnapshot,
  material: Material = "film",
): AskForgeAnswer {
  const normalized = question.trim().toLowerCase();
  const managedMat: ManagedMaterial =
    material === "bearing" ||
    material === "steel" ||
    material === "film" ||
    material === "gasket" ||
    material === "paint"
      ? material
      : "film";

  if (
    normalized.includes("why") &&
    (normalized.includes("supplier") ||
      normalized.includes("wrapnest") ||
      normalized.includes("recommend"))
  ) {
    const decision = snapshot.decisions.find((d) => d.id === managedMat);
    const line = bom[managedMat];
    if (!decision || decision.quotes.length === 0) {
      return {
        supported: true,
        question,
        answer:
          decision?.status === "clarify"
            ? `${line.name} units are unverified (${snapshot.inventory[managedMat].rawValue} ${snapshot.inventory[managedMat].rawUnit}); verify units before supplier ranking.`
            : `${line.name} has no uncovered shortage (${decision?.reason ?? "covered"}).`,
        evidenceIds: [],
        cameraJump: {
          screen: "decisions",
          material: managedMat,
          station: "supply-map",
        },
      };
    }

    const winner = decision.quotes.find(
      (q) => q.supplierId === decision.recommended,
    );
    const winnerName =
      snapshot.suppliers.find((s) => s.id === winner?.supplierId)?.name ??
      winner?.supplierId ??
      "None";
    const others = decision.quotes
      .filter((q) => q.supplierId !== winner?.supplierId)
      .map((q) => {
        const name =
          snapshot.suppliers.find((s) => s.id === q.supplierId)?.name ??
          q.supplierId;
        return `${name} (${money(q.total)}, ETA ${time(q.eta)}): ${q.reasons.join("; ")}`;
      });

    const routeEvidence = snapshot.routes
      .filter((r) =>
        snapshot.suppliers.some(
          (s) => s.id === r.supplierId && s.material === managedMat,
        ),
      )
      .flatMap((r) => r.evidenceIds);

    return {
      supported: true,
      question,
      answer: winner
        ? `${winnerName} is recommended for ${line.name} at ${money(winner.total)} (score ${winner.score.toFixed(1)}/100, ETA ${time(winner.eta)}). ${others.join(" · ")}`
        : `No on-time feasible supplier for ${line.name}. ${others.join(" · ")}`,
      evidenceIds: [...new Set(routeEvidence)],
      cameraJump: {
        screen: "decisions",
        material: managedMat,
        station: "supply-map",
      },
    };
  }

  if (
    normalized.includes("affected") &&
    (normalized.includes("machine") ||
      normalized.includes("station") ||
      normalized.includes("line"))
  ) {
    const shortages = snapshot.decisions.filter(
      (d) =>
        d.shortage === null ||
        d.shortage > 0 ||
        d.status === "blocked" ||
        d.status === "review",
    );
    const filmShort = shortages.some((d) => d.material === "film");
    const assemblyShort = shortages.filter((d) => d.material !== "film");

    const parts: string[] = [];
    if (filmShort) {
      const m = stock(snapshot, "film");
      parts.push(
        `Packaging wrapper station is at risk (${quantity("film", m.available)} on hand; empty by ${m.neededBy !== null ? time(m.neededBy) : "N/A"}), queuing unfinished pumps upstream.`,
      );
    }
    if (assemblyShort.length > 0) {
      parts.push(
        `Assembly cells require attention for ${assemblyShort.map((d) => bom[d.material].name).join(", ")}.`,
      );
    }
    if (parts.length === 0) {
      parts.push(
        "All assembly cells and the packaging station currently have sufficient stock and inbound coverage.",
      );
    }

    return {
      supported: true,
      question,
      answer: parts.join(" "),
      evidenceIds: snapshot.evidence
        .filter((e) => e.expiresAt > snapshot.clock.minute)
        .map((e) => e.id),
      cameraJump: {
        screen: "factory",
        material: filmShort ? "film" : (assemblyShort[0]?.material ?? managedMat),
        station: filmShort ? "packaging" : "assembly",
      },
    };
  }

  if (
    normalized.includes("what if") &&
    normalized.includes("demand") &&
    normalized.includes("50")
  ) {
    const raisedTarget = Math.round(snapshot.run.target * 1.5);
    const copy = cloneSnapshot(snapshot);
    copy.run.target = raisedTarget;
    evaluateAllDecisions(copy, {
      logChanges: false,
      preserveUserStatuses: false,
    });
    const m = stock(copy, managedMat);
    let whatIfBranches: ForecastBranch[] | undefined;
    if (copy.inventory[managedMat].onHand !== null && (m.shortage ?? 0) > 0) {
      try {
        whatIfBranches = computeFutures(snapshot, managedMat, raisedTarget);
      } catch {
        whatIfBranches = undefined;
      }
    }

    const bottleneckNote =
      raisedTarget > 100
        ? ` Note: 5 shifts × 20 slots = 100 max factory slots without overtime, leaving ${raisedTarget - 100} overdue units.`
        : "";

    return {
      supported: true,
      question,
      answer: `In an isolated copy at ${raisedTarget} pumps (+50%): ${bom[managedMat].name} requires ${quantity(managedMat, m.required)} with net shortage ${quantity(managedMat, m.shortage)}.${bottleneckNote}`,
      evidenceIds: [],
      cameraJump: {
        screen: "futures",
        material: managedMat,
        station: "packaging",
      },
      whatIfBranches,
    };
  }

  return {
    supported: false,
    question,
    answer:
      'Unsupported query in mock mode. Try: "Why this supplier?", "Show affected machines", or "What if demand rises by 50?".',
    evidenceIds: [],
    cameraJump: null,
  };
}

export function exportAuditJson(snapshot: SimulationSnapshot): string {
  return JSON.stringify(
    {
      schemaVersion: snapshot.schemaVersion,
      run: snapshot.run,
      clock: snapshot.clock,
      production: snapshot.production,
      spent: snapshot.spent,
      avoided: snapshot.avoided,
      overrides: snapshot.overrides,
      events: snapshot.events,
      orders: snapshot.orders,
      approvals: snapshot.approvals,
    },
    null,
    2,
  );
}

function escapeCsvCell(value: string | number | boolean | null): string {
  const str = value === null ? "" : String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportAuditCsv(snapshot: SimulationSnapshot): string {
  const headers = [
    "sequence",
    "simMinute",
    "time",
    "type",
    "entityId",
    "message",
    "correlationId",
  ];
  const rows = snapshot.events.map((e) => [
    e.sequence,
    e.simMinute,
    time(e.simMinute),
    e.type,
    e.entityId,
    typeof e.payload.message === "string"
      ? e.payload.message
      : JSON.stringify(e.payload),
    e.correlationId,
  ]);
  return [
    headers.join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ].join("\n");
}
