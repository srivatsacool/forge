import {
  Command,
  dayEnd,
  seed,
  SimulationSnapshot as SimulationSnapshotSchema,
  time,
  type Command as CommandInput,
  type ForecastBranch,
  type Preset,
  type Result,
  type ScenarioEvent,
  type SimulationPort,
  type SimulationSnapshot,
} from "../../contracts";
import {
  advanceClock,
  appendEvent,
  applyAction,
  cloneSnapshot,
  evaluateAllDecisions,
  freezeSnapshot,
  initializeRun,
} from "./engine";
import { computeFutures } from "./futures";
import {
  IndexedDBSimulationStorage,
  type SimulationStorage,
} from "./storage";
import type { CommandRecord, JournalEntry } from "./types";

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((v) => canonicalJson(v)).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return (
    "{" +
    keys
      .map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k]))
      .join(",") +
    "}"
  );
}

export interface BrowserPortOptions {
  storage?: SimulationStorage;
  dbName?: string;
  tickIntervalMs?: number;
  now?: () => number;
  preset?: Preset;
  seed?: number;
  guided?: boolean;
}

export class BrowserSimulationPort implements SimulationPort {
  private storage: SimulationStorage;
  private snapshot: SimulationSnapshot;
  private listeners = new Set<() => void>();
  private journalMap = new Map<number, JournalEntry>();
  private commandMap = new Map<string, CommandRecord>();
  private queue: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTickAt = 0;
  private minuteRemainder = 0;
  private tickIntervalMs: number;
  private now: () => number;
  private initialized = false;
  private disposed = false;

  constructor(options: BrowserPortOptions = {}) {
    this.storage =
      options.storage ??
      new IndexedDBSimulationStorage(options.dbName ?? "forge-simulation-v1");
    this.tickIntervalMs = options.tickIntervalMs ?? 100;
    this.now = options.now ?? (() => Date.now());
    const { snapshot } = initializeRun(
      options.preset ?? "film",
      "run-1",
      options.seed ?? seed.seed,
      options.guided ?? true,
    );
    this.snapshot = freezeSnapshot(snapshot);
  }

  async init(options: BrowserPortOptions = {}): Promise<void> {
    if (this.initialized) return;

    const activeRunId = await this.storage.getActiveRunId();
    if (activeRunId) {
      const storedRun = await this.storage.getRun(activeRunId);
      const parsed = storedRun
        ? SimulationSnapshotSchema.safeParse(storedRun.activeSnapshot)
        : null;
      if (storedRun && parsed?.success) {
        const journal = await this.storage.getJournal(activeRunId);
        const cmdRecords = await this.storage.getCommandRecords(activeRunId);

        this.snapshot = freezeSnapshot(cloneSnapshot(parsed.data));
        this.journalMap = new Map(journal.map((e) => [e.sequence, e]));
        this.commandMap = new Map(
          (cmdRecords.length > 0 ? cmdRecords : storedRun.commands).map((c) => [
            c.commandId,
            c,
          ]),
        );
        this.initialized = true;
        this.syncTimer();
        return;
      }
    }

    await this.bootstrapRun(
      options.preset ?? "film",
      "run-1",
      options.seed ?? seed.seed,
      options.guided ?? true,
    );
    this.initialized = true;
    this.syncTimer();
  }

  private async bootstrapRun(
    preset: Preset,
    runId: string,
    seedNumber: number,
    guided: boolean,
  ): Promise<void> {
    const newEntries: JournalEntry[] = [];
    const { snapshot, openingCheckpoints } = initializeRun(
      preset,
      runId,
      seedNumber,
      guided,
      (snapAfterEvent, event) => {
        newEntries.push({
          runId,
          sequence: event.sequence,
          simMinute: event.simMinute,
          event: structuredClone(event),
          snapshot: cloneSnapshot(snapAfterEvent),
        });
      },
    );

    const openingEntries: JournalEntry[] = openingCheckpoints.map((cp, idx) => {
      const event = cp.events[idx];
      return {
        runId,
        sequence: event.sequence,
        simMinute: event.simMinute,
        event: structuredClone(event),
        snapshot: cloneSnapshot(cp),
      };
    });

    const allEntries = [...openingEntries, ...newEntries].sort(
      (a, b) => a.sequence - b.sequence,
    );

    await this.storage.commitState({
      run: {
        runId,
        activeSnapshot: cloneSnapshot(snapshot),
        commands: [],
        updatedAt: this.now(),
      },
      journalEntries: allEntries,
      activeRunId: runId,
    });

    this.journalMap = new Map(allEntries.map((e) => [e.sequence, e]));
    this.commandMap = new Map();
    this.snapshot = freezeSnapshot(snapshot);
    this.minuteRemainder = 0;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private syncTimer(): void {
    if (this.disposed) return;
    const shouldRun =
      !this.snapshot.clock.paused &&
      this.snapshot.clock.minute < dayEnd(seed.days);

    if (shouldRun && !this.timer) {
      this.lastTickAt = this.now();
      this.timer = setInterval(() => {
        void this.processTimerTick();
      }, this.tickIntervalMs);
    } else if (!shouldRun && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      this.minuteRemainder = 0;
    }
  }

  private async processTimerTick(): Promise<void> {
    if (this.disposed) return;
    const currentNow = this.now();
    const elapsedMs = Math.max(0, currentNow - this.lastTickAt);
    this.lastTickAt = currentNow;
    if (this.snapshot.clock.paused) return;

    const simUnits = elapsedMs * 6 * this.snapshot.clock.speed;
    this.minuteRemainder += simUnits;
    const wholeMinutes = Math.floor(this.minuteRemainder / 1000);
    if (wholeMinutes < 1) return;
    this.minuteRemainder = this.minuteRemainder % 1000;

    await this.enqueue(async () => {
      if (
        this.disposed ||
        this.snapshot.clock.paused ||
        this.snapshot.clock.minute >= dayEnd(seed.days)
      ) {
        this.syncTimer();
        return;
      }

      const nextSnap = cloneSnapshot(this.snapshot);
      const newEntries: JournalEntry[] = [];
      const { pausedForCheckpoint } = advanceClock(nextSnap, wholeMinutes, {
        pauseOnGuidedCheckpoint: true,
        onEvent: (snapAfter, event) => {
          newEntries.push({
            runId: nextSnap.run.id,
            sequence: event.sequence,
            simMinute: event.simMinute,
            event: structuredClone(event),
            snapshot: cloneSnapshot(snapAfter),
          });
        },
      });

      nextSnap.version += 1;

      try {
        await this.storage.commitState({
          run: {
            runId: nextSnap.run.id,
            activeSnapshot: cloneSnapshot(nextSnap),
            commands: [],
            updatedAt: this.now(),
          },
          journalEntries: newEntries,
        });
      } catch {
        // Storage write failed; keep prior committed snapshot intact and halt timer safely.
        if (this.timer) {
          clearInterval(this.timer);
          this.timer = null;
        }
        return;
      }

      for (const entry of newEntries) {
        this.journalMap.set(entry.sequence, entry);
      }
      this.snapshot = freezeSnapshot(nextSnap);
      if (pausedForCheckpoint || nextSnap.clock.minute >= dayEnd(seed.days)) {
        this.minuteRemainder = 0;
      }
      this.syncTimer();
      this.notify();
    });
  }

  getSnapshot(): SimulationSnapshot {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async command(input: CommandInput): Promise<Result> {
    return this.enqueue(async () => {
      const parsed = Command.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          version: this.snapshot.version,
          message: "Invalid command payload",
        };
      }

      const { commandId, expectedVersion, action } = parsed.data;
      const existing = this.commandMap.get(commandId);
      if (existing) {
        if (canonicalJson(existing.action) === canonicalJson(action)) {
          return { ...existing.result };
        }
        return {
          ok: false,
          version: this.snapshot.version,
          message: `Conflict: commandId ${commandId} reused with different payload`,
        };
      }

      if (action.type !== "stop" && expectedVersion !== this.snapshot.version) {
        return {
          ok: false,
          version: this.snapshot.version,
          message: `Stale version: expected ${this.snapshot.version}, got ${expectedVersion}`,
        };
      }

      if (action.type === "branch") {
        return this.executeBranch(commandId, action.sequence);
      }

      const nextSnap = cloneSnapshot(this.snapshot);
      const newEntries: JournalEntry[] = [];
      const result = applyAction(nextSnap, action, (snapAfter, event) => {
        newEntries.push({
          runId: nextSnap.run.id,
          sequence: event.sequence,
          simMinute: event.simMinute,
          event: structuredClone(event),
          snapshot: cloneSnapshot(snapAfter),
        });
      });

      if (!result.ok) {
        // Rejected commands must remain strictly side-effect free on live state and journal.
        return result;
      }

      // Only entries emitted at the exact final minute inherit the final post-action version.
      for (const entry of newEntries) {
        if (entry.simMinute === nextSnap.clock.minute) {
          entry.snapshot.version = nextSnap.version;
        }
      }

      const record: CommandRecord = {
        commandId,
        action: structuredClone(action),
        result: { ...result },
        sequence: nextSnap.events[nextSnap.events.length - 1]?.sequence ?? 0,
        simMinute: nextSnap.clock.minute,
      };

      try {
        await this.storage.commitState({
          run: {
            runId: nextSnap.run.id,
            activeSnapshot: cloneSnapshot(nextSnap),
            commands: [],
            updatedAt: this.now(),
          },
          journalEntries: newEntries,
          commandRecord: record,
        });
      } catch (err) {
        return {
          ok: false,
          version: this.snapshot.version,
          message: `Persistence failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }

      for (const entry of newEntries) {
        this.journalMap.set(entry.sequence, entry);
      }
      this.commandMap.set(commandId, record);
      this.snapshot = freezeSnapshot(nextSnap);

      if (action.type === "play") {
        this.lastTickAt = this.now();
      }
      this.syncTimer();
      this.notify();

      return result;
    });
  }

  private async executeBranch(
    commandId: string,
    sequence: number,
  ): Promise<Result> {
    const entry =
      this.journalMap.get(sequence) ??
      (await this.storage.getJournalEntry(this.snapshot.run.id, sequence));

    if (!entry) {
      return {
        ok: false,
        version: this.snapshot.version,
        message: `Checkpoint sequence ${sequence} not found`,
      };
    }

    const existingIds = new Set(await this.storage.listRunIds());
    const baseRoot = this.snapshot.run.id.replace(/-b\d+-\d+$/, "");
    let idx = 1;
    let newRunId = `${baseRoot}-b${sequence}-${idx}`;
    while (existingIds.has(newRunId)) {
      idx += 1;
      newRunId = `${baseRoot}-b${sequence}-${idx}`;
    }

    const branchedSnap = cloneSnapshot(entry.snapshot);
    branchedSnap.run.id = newRunId;
    branchedSnap.clock.paused = true;
    branchedSnap.events = branchedSnap.events.map((e) => ({
      ...e,
      runId: newRunId,
    }));
    branchedSnap.pending = branchedSnap.pending.map((p) => ({
      ...p,
      runId: newRunId,
    }));

    if (branchedSnap.decisions.length === 0) {
      evaluateAllDecisions(branchedSnap, {
        logChanges: false,
        preserveUserStatuses: false,
      });
    }

    const branchEventEntries: JournalEntry[] = [];
    appendEvent(
      branchedSnap,
      branchedSnap.clock.minute,
      "branch",
      newRunId,
      `Branched sandbox run ${newRunId} from sequence ${sequence} (${time(branchedSnap.clock.minute)})`,
      { sourceRunId: this.snapshot.run.id, sourceSequence: sequence },
      `${newRunId}-branch-${sequence}`,
      (snapAfter, event) => {
        branchEventEntries.push({
          runId: newRunId,
          sequence: event.sequence,
          simMinute: event.simMinute,
          event: structuredClone(event),
          snapshot: cloneSnapshot(snapAfter),
        });
      },
    );

    branchedSnap.version = this.snapshot.version + 1;
    for (const branchEntry of branchEventEntries) {
      branchEntry.snapshot.version = branchedSnap.version;
    }

    const sourceJournal = await this.storage.getJournal(this.snapshot.run.id);
    const copiedJournal: JournalEntry[] = sourceJournal
      .filter((j) => j.sequence <= sequence)
      .map((j) => {
        const cloned = cloneSnapshot(j.snapshot);
        cloned.run.id = newRunId;
        cloned.events = cloned.events.map((e) => ({ ...e, runId: newRunId }));
        cloned.pending = cloned.pending.map((p) => ({ ...p, runId: newRunId }));
        return {
          runId: newRunId,
          sequence: j.sequence,
          simMinute: j.simMinute,
          event: { ...structuredClone(j.event), runId: newRunId },
          snapshot: cloned,
        };
      });

    const fullNewJournal = [...copiedJournal, ...branchEventEntries];
    const result: Result = {
      ok: true,
      version: branchedSnap.version,
      message: `Branched into ${newRunId} at ${time(branchedSnap.clock.minute)}`,
    };
    const record: CommandRecord = {
      commandId,
      action: { type: "branch", sequence },
      result,
      sequence:
        branchedSnap.events[branchedSnap.events.length - 1]?.sequence ?? sequence,
      simMinute: branchedSnap.clock.minute,
    };

    try {
      await this.storage.commitState({
        run: {
          runId: newRunId,
          activeSnapshot: cloneSnapshot(branchedSnap),
          commands: [record],
          updatedAt: this.now(),
        },
        journalEntries: fullNewJournal,
        commandRecord: record,
        activeRunId: newRunId,
      });
    } catch (err) {
      return {
        ok: false,
        version: this.snapshot.version,
        message: `Persistence failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    this.journalMap = new Map(fullNewJournal.map((j) => [j.sequence, j]));
    this.commandMap = new Map([[commandId, record]]);
    this.snapshot = freezeSnapshot(branchedSnap);
    this.minuteRemainder = 0;
    this.syncTimer();
    this.notify();

    return result;
  }

  async compareFutures(
    decisionId: string,
    targetOverride?: number,
  ): Promise<ForecastBranch[]> {
    return computeFutures(this.snapshot, decisionId, targetOverride);
  }

  async replay(sequence: number): Promise<SimulationSnapshot> {
    const inMemory = this.journalMap.get(sequence);
    if (inMemory) {
      return freezeSnapshot(cloneSnapshot(inMemory.snapshot));
    }
    const stored = await this.storage.getJournalEntry(
      this.snapshot.run.id,
      sequence,
    );
    if (stored) {
      return freezeSnapshot(cloneSnapshot(stored.snapshot));
    }
    throw new Error(`Replay sequence ${sequence} not found in journal`);
  }

  async reset(
    preset: Preset,
    seedNumber = seed.seed,
    guided = true,
  ): Promise<void> {
    await this.enqueue(async () => {
      if (this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
      this.minuteRemainder = 0;

      const existingIds = new Set(await this.storage.listRunIds());
      let idx = existingIds.size + 1;
      let runId = `run-${idx}`;
      while (existingIds.has(runId)) {
        idx += 1;
        runId = `run-${idx}`;
      }

      await this.bootstrapRun(preset, runId, seedNumber, guided);
      this.syncTimer();
      this.notify();
    });
  }

  async getJournal(): Promise<ScenarioEvent[]> {
    const entries = await this.storage.getJournal(this.snapshot.run.id);
    if (entries.length > 0) {
      return entries.map((e) => e.event);
    }
    return [...this.snapshot.events];
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.listeners.clear();
    this.storage.close();
  }
}

export async function createBrowserPort(
  options: BrowserPortOptions = {},
): Promise<SimulationPort> {
  const port = new BrowserSimulationPort(options);
  await port.init(options);
  return port;
}
