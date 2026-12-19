import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import {
  dayEnd,
  golden,
  seed,
  type Action,
  type Material,
  type Preset,
  type SimulationSnapshot,
} from "../../contracts";
import { applyAction, initializeRun } from "../../web/simulation/engine";
import { computeFutures } from "../../web/simulation/futures";

function project(snapshot: SimulationSnapshot) {
  return structuredClone({
    version: snapshot.version,
    clock: snapshot.clock,
    stopped: snapshot.run.stopped,
    stopEpoch: snapshot.run.stopEpoch,
    budget: snapshot.run.budget,
    inventory: snapshot.inventory,
    production: snapshot.production,
    orders: snapshot.orders,
    shipments: snapshot.shipments,
    approvals: snapshot.approvals,
    decisions: snapshot.decisions.map(
      ({ material, status, revision, recommended, quotes }) => ({
        material,
        status,
        revision,
        recommended,
        quotes: quotes.map(
          ({ supplierId, packs, total, eta, risk, eligible, hash }) => ({
            supplierId,
            packs,
            total,
            eta,
            risk,
            eligible,
            hash,
          }),
        ),
      }),
    ),
    events: snapshot.events.map(({ sequence, simMinute, type, entityId }) => ({
      sequence,
      simMinute,
      type,
      entityId,
    })),
    spent: snapshot.spent,
    avoided: snapshot.avoided,
  });
}

function scenario(name: string, preset: Preset, guided = true) {
  const runId = `parity-${name}`;
  const { snapshot } = initializeRun(preset, runId, seed.seed, guided);
  const opening = project(snapshot);
  const actions: Array<{
    action: Action;
    result: { ok: boolean; version: number };
    expected: ReturnType<typeof project>;
  }> = [];
  function execute(action: Action, shouldSucceed = true) {
    const { ok, version } = applyAction(snapshot, action);
    expect(ok, `${name}: ${JSON.stringify(action)}`).toBe(shouldSucceed);
    actions.push({
      action,
      result: { ok, version },
      expected: project(snapshot),
    });
  }
  function review(
    material: Material,
    supplierId: string,
    action: Extract<Action, { type: "review" }>["action"],
    reason = "",
  ): Action {
    const decision = snapshot.decisions.find(
      (item) => item.material === material,
    );
    const quote = decision?.quotes.find(
      (item) => item.supplierId === supplierId,
    );
    if (!decision || !quote)
      throw new Error(`Missing ${material} offer from ${supplierId}`);
    return {
      type: "review",
      decisionId: decision.id,
      supplierId,
      revision: decision.revision,
      quoteHash: quote.hash,
      action,
      reason,
    };
  }
  function stepTo(end: number) {
    execute({ type: "step", minutes: end - snapshot.clock.minute });
  }
  return {
    snapshot,
    execute,
    review,
    stepTo,
    fixture: { name, preset, runId, seed: seed.seed, guided, opening, actions },
  };
}

test("export the verified browser engine's parity fixtures", async () => {
  const film = scenario("film-buyer", "film");
  const expectedForecasts = computeFutures(film.snapshot, "film");
  expect(
    expectedForecasts.map((branch) => branch.frames.at(-1)?.shipped),
  ).toEqual(golden.film.branches.map((branch) => branch.shipped));
  const approve = () => film.review("film", "wrapnest", "approve");
  film.execute(approve());
  const submit = film.review("film", "wrapnest", "submit");
  film.execute({ type: "stop" });
  film.execute(submit, false);
  film.execute({ type: "resume" });
  film.execute(submit, false);
  film.execute(approve());
  film.execute(film.review("film", "wrapnest", "submit"));
  film.execute(submit, false);
  for (let day = 1; day <= 5; day += 1) film.stepTo(dayEnd(day));
  expect(film.snapshot.production.shipped).toBe(100);
  expect(film.snapshot.spent).toBe(375000);

  const wait = scenario("film-wait", "film");
  wait.execute(wait.review("film", "wrapnest", "wait", "Review tomorrow"));
  wait.stepTo(wait.snapshot.clock.minute + 1440);

  const steel = scenario("steel-review", "steel");
  steel.execute(
    steel.review("steel", "alloybridge", "reject", "Check inspection records"),
  );
  steel.stepTo(dayEnd(1));

  const bearing = scenario("bearing-auto", "bearing", false);
  bearing.stepTo(dayEnd(1));
  bearing.stepTo(dayEnd(2));

  const paint = scenario("paint-verify", "paint");
  paint.execute({
    type: "resolve",
    unit: "L",
    reason: "Read litre marking on container",
  });
  paint.stepTo(dayEnd(1));

  const gasket = scenario("gasket-covered", "gasket");
  gasket.stepTo(dayEnd(1));
  gasket.stepTo(dayEnd(3));

  const monsoon = scenario("monsoon", "monsoon");
  monsoon.execute({ type: "inject", event: { kind: "demand", target: 150 } });
  monsoon.stepTo(dayEnd(5));

  const fixtures = {
    schemaVersion: 1,
    source: "Browser simulation engine",
    runs: [film, wait, steel, bearing, paint, gasket, monsoon].map(
      (run) => run.fixture,
    ),
    forecasts: [
      {
        run: film.fixture.name,
        stage: "opening",
        decisionId: "film",
        expected: expectedForecasts,
      },
    ],
  };
  const directory = resolve("reports/backend");
  await mkdir(directory, { recursive: true });
  await writeFile(
    resolve(directory, "browser-parity.v1.json"),
    JSON.stringify(fixtures) + "\n",
    "utf8",
  );
});
