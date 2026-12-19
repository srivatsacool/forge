import { z } from "zod";
import {
  Command,
  ForecastBranch,
  Preset,
  Result,
  ScenarioEvent,
  SimulationSnapshot,
  seed,
  type SimulationPort,
} from "../../contracts";

const API = "/api/v1";
const REQUEST_TIMEOUT_MS = 8_000;
const STREAM_TIMEOUT_MS = 20_000;
const INITIAL_RETRY_MS = 500;
const MAX_RETRY_MS = 8_000;

const CommandResult = Result.extend({ runId: z.string().min(1).optional() });
const Version = z.number().int().nonnegative();
const StreamMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("event"),
    event: ScenarioEvent,
    snapshotVersion: Version,
  }),
  z.object({
    type: z.literal("heartbeat"),
    latestSequence: Version,
    snapshotVersion: Version,
  }),
]);

export type RemoteConnection = "connecting" | "live" | "stale" | "closed";
export type RemoteRole = "buyer" | "observer";

interface ConnectOptions {
  runId?: string;
  preset?: Preset;
  seed?: number;
  guided?: boolean;
}

function runPath(runId: string) {
  return `${API}/runs/${encodeURIComponent(runId)}`;
}

function commandBody(value: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(value),
  };
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
  allowCommandConflict = false,
) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = init?.signal
    ? AbortSignal.any([timeout, init.signal])
    : timeout;
  const response = await fetch(path, {
    ...init,
    signal,
    cache: "no-store",
    credentials: "same-origin",
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok && !(allowCommandConflict && response.status === 409)) {
    const error = z.object({ detail: z.string() }).safeParse(data);
    throw new Error(
      error.success
        ? error.data.detail
        : `FORGE API returned HTTP ${response.status}`,
    );
  }
  return schema.parse(data);
}

function createRun(preset: Preset, seedNumber: number, guided: boolean) {
  return request(
    `${API}/runs`,
    SimulationSnapshot,
    commandBody({ preset, seed: seedNumber, guided, mode: "scripted" }),
  );
}

export function getRemoteSession() {
  return request(
    `${API}/auth/session`,
    z.object({ role: z.enum(["buyer", "observer"]), actor: z.string() }),
  );
}

const RemoteAdvisory = z.object({
  mode: z.enum(["deterministic", "gemini"]),
  modelId: z.string(),
  recommendedCandidateId: z.string().nullable(),
  observations: z.array(z.string()),
  sourceIds: z.array(z.string()),
  uncertainty: z.string(),
  flagReview: z.boolean(),
  buyerSummary: z.string(),
  latencyMs: z.number(),
  tokenUsage: z.record(z.string(), z.number()).default({}),
  fallbackReason: z.string().nullable().optional(),
  confidence: z.number().nullable().optional(),
  candidateProbabilities: z.record(z.string(), z.number()).default({}),
  severityScore: z.number().nullable().optional(),
});

export const RemoteDecisionAnalysis = z.object({
  runId: z.string(),
  decisionId: z.string(),
  material: z.string(),
  decisionRevision: z.number(),
  snapshotVersion: z.number(),
  stopEpoch: z.number(),
  outcome: z.enum(["auto", "review", "block", "monitor", "stopped"]),
  eligibleCandidateIds: z.array(z.string()),
  recommendedSupplierId: z.string().nullable().optional(),
  advisory: RemoteAdvisory,
});
export type RemoteDecisionAnalysis = z.infer<typeof RemoteDecisionAnalysis>;

export function analyzeRemoteDecision(runId: string, decisionId: string) {
  return request(
    `${API}/runs/${encodeURIComponent(runId)}/decisions/${encodeURIComponent(decisionId)}/analyze`,
    RemoteDecisionAnalysis,
    { method: "POST" },
  );
}

/**
 * Client for the authoritative simulator. A stream message invalidates the
 * local read model. Only a validated server snapshot replaces the read model.
 */
export class RemoteSimulationPort implements SimulationPort {
  private snapshot: SimulationSnapshot;
  private status: RemoteConnection = "connecting";
  private readonly listeners = new Set<() => void>();
  private session: AbortController | null = null;
  private link: AbortController | null = null;
  private socket: WebSocket | null = null;
  private reconnect: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private refreshing: Promise<void> | null = null;
  private wantedVersion = 0;
  private retryMs = INITIAL_RETRY_MS;

  private constructor(snapshot: SimulationSnapshot) {
    this.snapshot = snapshot;
    this.startSession(snapshot);
  }

  static async open(options: ConnectOptions = {}) {
    const snapshot = options.runId
      ? await request(`${runPath(options.runId)}/snapshot`, SimulationSnapshot)
      : await createRun(
          options.preset ?? "film",
          options.seed ?? seed.seed,
          options.guided ?? true,
        );
    return new RemoteSimulationPort(snapshot);
  }

  getSnapshot() {
    return this.snapshot;
  }

  getConnection() {
    return this.status;
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  private setStatus(status: RemoteConnection) {
    if (this.status === status) return;
    this.status = status;
    this.notify();
  }

  private clearLink() {
    this.link?.abort();
    this.link = null;
    if (this.reconnect !== null) clearTimeout(this.reconnect);
    if (this.watchdog !== null) clearTimeout(this.watchdog);
    this.reconnect = null;
    this.watchdog = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  private startSession(snapshot: SimulationSnapshot) {
    this.clearLink();
    this.session?.abort();
    this.session = new AbortController();
    this.snapshot = snapshot;
    this.wantedVersion = snapshot.version;
    this.refreshing = null;
    this.retryMs = INITIAL_RETRY_MS;
    this.status = "connecting";
    this.notify();
    this.connect();
  }

  private scheduleReconnect() {
    if (!this.session || this.reconnect !== null) return;
    this.clearLink();
    this.setStatus("stale");
    this.reconnect = setTimeout(() => {
      this.reconnect = null;
      this.connect();
    }, this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, MAX_RETRY_MS);
  }

  private connect() {
    if (!this.session) return;
    const after = this.snapshot.events.at(-1)?.sequence ?? 0;
    const url = new URL(
      `${runPath(this.snapshot.run.id)}/stream?after=${after}`,
      location.href,
    );
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const link = new AbortController();
    this.link = link;
    try {
      const socket = new WebSocket(url);
      this.socket = socket;
      const armWatchdog = () => {
        if (this.watchdog !== null) clearTimeout(this.watchdog);
        this.watchdog = setTimeout(
          () => this.scheduleReconnect(),
          STREAM_TIMEOUT_MS,
        );
      };
      armWatchdog();
      socket.addEventListener("close", () => {
        if (this.link === link) this.scheduleReconnect();
      });
      socket.addEventListener("error", () => {
        if (this.link === link) this.scheduleReconnect();
      });
      socket.addEventListener("message", (message: MessageEvent<string>) => {
        if (this.link !== link) return;
        try {
          const packet = StreamMessage.parse(JSON.parse(message.data));
          if (
            packet.type === "event" &&
            packet.event.runId !== this.snapshot.run.id
          ) {
            throw new Error("Event belongs to another run");
          }
          armWatchdog();
          void this.refresh(packet.snapshotVersion, link.signal)
            .then(() => {
              if (this.link !== link) return;
              this.retryMs = INITIAL_RETRY_MS;
              this.setStatus("live");
            })
            .catch(() => {
              if (this.link === link) this.scheduleReconnect();
            });
        } catch {
          this.scheduleReconnect();
        }
      });
    } catch {
      this.scheduleReconnect();
    }
  }

  private refresh(version: number, signal?: AbortSignal): Promise<void> {
    const session = this.session;
    if (!session) return Promise.reject(new Error("Connection closed"));
    this.wantedVersion = Math.max(this.wantedVersion, version);
    if (this.refreshing) return this.refreshing;
    if (this.wantedVersion <= this.snapshot.version) return Promise.resolve();

    const runId = this.snapshot.run.id;
    const requestSignal = signal
      ? AbortSignal.any([signal, session.signal])
      : session.signal;
    const task = (async () => {
      while (this.snapshot.version < this.wantedVersion) {
        const wanted = this.wantedVersion;
        const received = await request(
          `${runPath(runId)}/snapshot`,
          SimulationSnapshot,
          { signal: requestSignal },
        );
        if (session !== this.session) return;
        if (received.run.id !== runId || received.version < wanted) {
          throw new Error(
            "Server snapshot is behind the committed event stream",
          );
        }
        this.snapshot = received;
        this.notify();
      }
    })();
    this.refreshing = task;
    const done = () => {
      if (this.refreshing === task) this.refreshing = null;
    };
    void task.then(done, done);
    return task;
  }

  async command(input: Command): Promise<Result> {
    const command = Command.parse(input);
    const session = this.session;
    const fallback = (message: string): Result => ({
      ok: false,
      message,
      version: this.snapshot.version,
    });
    if (
      !session ||
      (this.status !== "live" && command.action.type !== "stop")
    ) {
      return fallback(
        "FORGE connection stale. Wait for the latest state before making changes.",
      );
    }
    const path = runPath(this.snapshot.run.id);
    const type = command.action.type;
    const stop = type === "stop";
    const resume = type === "resume";
    const endpoint =
      stop || resume ? `${path}/agent/${type}` : `${path}/commands`;
    const body = stop
      ? { commandId: command.commandId }
      : resume
        ? {
            commandId: command.commandId,
            expectedVersion: command.expectedVersion,
          }
        : command;
    let result: z.infer<typeof CommandResult>;
    try {
      result = await request(
        endpoint,
        CommandResult,
        {
          ...commandBody(body),
          signal: session.signal,
        },
        true,
      );
    } catch (error) {
      if (session === this.session) this.scheduleReconnect();
      const detail = error instanceof Error ? error.message : "Request failed";
      return fallback(`Could not verify the command result. ${detail}`);
    }
    if (session !== this.session) return result;
    try {
      if (result.ok && result.runId && result.runId !== this.snapshot.run.id) {
        const snapshot = await request(
          `${runPath(result.runId)}/snapshot`,
          SimulationSnapshot,
          { signal: session.signal },
        );
        if (session === this.session) this.startSession(snapshot);
      } else {
        await this.refresh(result.version);
      }
    } catch {
      if (session === this.session) this.scheduleReconnect();
    }
    return result;
  }

  compareFutures(decisionId: string, targetOverride?: number) {
    return request(
      `${runPath(this.snapshot.run.id)}/forecasts`,
      z.array(ForecastBranch),
      {
        ...commandBody({
          decisionId,
          targetOverride,
          expectedVersion: this.snapshot.version,
        }),
        signal: this.session?.signal,
      },
    );
  }

  replay(sequence: number) {
    return request(
      `${runPath(this.snapshot.run.id)}/replay?sequence=${Version.parse(sequence)}`,
      SimulationSnapshot,
      { signal: this.session?.signal },
    );
  }

  async reset(preset: Preset, seedNumber = seed.seed, guided = true) {
    const session = this.session;
    if (!session || this.status !== "live")
      throw new Error("Wait for the current run to reconnect.");
    const snapshot = await createRun(Preset.parse(preset), seedNumber, guided);
    if (session === this.session) this.startSession(snapshot);
  }

  dispose() {
    this.session?.abort();
    this.session = null;
    this.clearLink();
    this.setStatus("closed");
    this.listeners.clear();
  }
}
