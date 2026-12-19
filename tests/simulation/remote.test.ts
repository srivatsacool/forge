import { afterEach, describe, expect, it, vi } from "vitest";
import type { Command, SimulationSnapshot } from "../../contracts";
import { initializeRun } from "../../web/simulation/engine";
import { RemoteSimulationPort } from "../../web/simulation/remote";

class TestSocket extends EventTarget {
  static instances: TestSocket[] = [];
  constructor(readonly url: URL) {
    super();
    TestSocket.instances.push(this);
  }
  close() {
    this.dispatchEvent(new Event("close"));
  }
  heartbeat(snapshot: SimulationSnapshot) {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify({
          type: "heartbeat",
          latestSequence: snapshot.events.at(-1)?.sequence ?? 0,
          snapshotVersion: snapshot.version,
        }),
      }),
    );
  }
}

function installTransport(snapshot: SimulationSnapshot) {
  vi.stubGlobal("location", { href: "http://127.0.0.1:4173/factory" });
  vi.stubGlobal("WebSocket", TestSocket);
  const fetcher = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async () => Response.json(snapshot),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  TestSocket.instances.length = 0;
});

describe("authoritative client port", () => {
  it("refreshes the read model from the authoritative snapshot on a newer heartbeat", async () => {
    const { snapshot } = initializeRun("film", "network-run");
    const fetcher = installTransport(snapshot);
    const port = await RemoteSimulationPort.open({ runId: "network-run" });
    try {
      const socket = TestSocket.instances[0];
      expect(socket.url.host).toBe("127.0.0.1:4173");
      expect(socket.url.searchParams.get("after")).toBe(
        String(snapshot.events.at(-1)?.sequence),
      );
      expect(port.getConnection()).toBe("connecting");
      const next = { ...snapshot, version: snapshot.version + 2 };
      fetcher.mockResolvedValueOnce(Response.json(next));
      const notify = vi.fn();
      port.subscribe(notify);
      socket.heartbeat(next);
      await vi.waitFor(() => expect(port.getConnection()).toBe("live"));
      expect(port.getSnapshot().version).toBe(next.version);
      expect(notify).toHaveBeenCalled();

      socket.heartbeat(snapshot);
      expect(port.getSnapshot().version).toBe(next.version);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      port.dispose();
    }
  });

  it("blocks ordinary writes when stale and routes stop without an expected version", async () => {
    const { snapshot } = initializeRun("film", "network-run");
    const fetcher = installTransport(snapshot);
    const port = await RemoteSimulationPort.open({ runId: "network-run" });
    const command: Command = {
      commandId: "client-1",
      expectedVersion: snapshot.version,
      action: { type: "play" },
    };
    try {
      const socket = TestSocket.instances[0];
      socket.heartbeat(snapshot);
      await vi.waitFor(() => expect(port.getConnection()).toBe("live"));
      socket.close();
      expect(port.getConnection()).toBe("stale");
      expect(await port.command(command)).toMatchObject({ ok: false });
      expect(fetcher).toHaveBeenCalledTimes(1);

      const stopped = {
        ...snapshot,
        version: snapshot.version + 1,
        run: {
          ...snapshot.run,
          stopped: true,
          stopEpoch: snapshot.run.stopEpoch + 1,
        },
      };
      fetcher
        .mockResolvedValueOnce(
          Response.json({
            ok: true,
            version: stopped.version,
            message: "Stopped",
          }),
        )
        .mockResolvedValueOnce(Response.json(stopped));
      expect(
        await port.command({ ...command, action: { type: "stop" } }),
      ).toMatchObject({ ok: true });
      expect(fetcher.mock.calls[1][0]).toBe(
        "/api/v1/runs/network-run/agent/stop",
      );
      expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
        commandId: command.commandId,
      });
      expect(port.getSnapshot().run.stopped).toBe(true);
    } finally {
      port.dispose();
    }
  });

  it("keeps a committed acknowledgement when snapshot refresh fails and recovers the state", async () => {
    vi.useFakeTimers();
    const { snapshot } = initializeRun("film", "network-run");
    const fetcher = installTransport(snapshot);
    const port = await RemoteSimulationPort.open({ runId: "network-run" });
    try {
      TestSocket.instances[0].heartbeat(snapshot);
      await vi.advanceTimersByTimeAsync(0);
      expect(port.getConnection()).toBe("live");

      const updated = { ...snapshot, version: snapshot.version + 1 };
      fetcher
        .mockResolvedValueOnce(
          Response.json({
            ok: true,
            version: updated.version,
            message: "Approved",
          }),
        )
        .mockRejectedValueOnce(new Error("Snapshot transport interrupted"));
      const result = await port.command({
        commandId: "client-1",
        expectedVersion: snapshot.version,
        action: { type: "play" },
      });
      expect(result).toMatchObject({ ok: true, version: updated.version });
      expect(port.getConnection()).toBe("stale");
      await vi.advanceTimersByTimeAsync(500);
      const next = TestSocket.instances[1];
      fetcher.mockResolvedValueOnce(Response.json(updated));
      next.heartbeat(updated);
      await vi.advanceTimersByTimeAsync(0);
      expect(port.getSnapshot().version).toBe(updated.version);
      expect(port.getConnection()).toBe("live");
    } finally {
      port.dispose();
    }
  });
});
