import "@fontsource-variable/inter/index.css";
import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  Action,
  Material,
  type SimulationPort,
  type Preset,
} from "../contracts";
import View from "./visual/App";
import { DesktopOnlyGate } from "./visual/components/DesktopOnlyGate";
import { resolveScenarioMeta } from "./visual/scenarios";
import { Operator, restricted } from "./operator/Operator";
import { createBrowserPort } from "./simulation";
import { getRemoteSession, RemoteSimulationPort, type RemoteRole } from "./simulation/remote";
import { useInteractionStore } from "./interaction";
import type { RouteState, Screen } from "./bridge";
function route(): RouteState {
  const [, tab, sub, part] = location.pathname.split("/");
  const screen: Screen =
    tab === "factory" && sub === "component"
      ? "component"
      : tab === "supply-map" || tab === "decisions" || tab === "futures"
        ? tab
        : "factory";
  const material = Material.safeParse(
    (screen === "component"
      ? part
      : screen === "supply-map"
        ? new URLSearchParams(location.search).get("material")
        : sub) ??
      history.state?.material ??
      sessionStorage.getItem("material"),
  );
  return { screen, material: material.success ? material.data : "film" };
}
function App({ port, remoteRole }: { port: SimulationPort; remoteRole?: RemoteRole }) {
  const [current, setCurrent] = useState(route);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState("");
  const subscribe = useCallback(
    (listener: () => void) => port.subscribe(listener),
    [port],
  );
  const snapshot = useSyncExternalStore(subscribe, () => port.getSnapshot());
  const remotePort = port instanceof RemoteSimulationPort ? port : null;
  const connection = useSyncExternalStore(subscribe, () => remotePort?.getConnection());
  const remote = connection && remoteRole ? { connection, role: remoteRole } : undefined;
  const navigate = useCallback(
    (screen: Screen, material = current.material) => {
      const path =
        screen === "component"
          ? "/factory/component/" + material
          : screen === "factory"
            ? "/factory"
            : screen === "supply-map"
              ? "/supply-map" +
                (material === "film" ? "" : "?material=" + material)
              : "/" + screen + "/" + material;
      const next = new URL(path, location.href);
      if (remotePort) {
        next.searchParams.set("mode", "connected");
        next.searchParams.set("run", remotePort.getSnapshot().run.id);
      }
      const href = next.pathname + next.search;
      if (
        location.pathname + location.search !== href ||
        current.material !== material
      )
        history.pushState({ material }, "", href);
      setCurrent({ screen, material });
    },
    [current.material, remotePort],
  );
  useEffect(() => {
    if (!remotePort) return;
    const url = new URL(location.href);
    url.searchParams.set("mode", "connected");
    url.searchParams.set("run", snapshot.run.id);
    history.replaceState(history.state, "", url);
  }, [remotePort, snapshot.run.id]);
  useEffect(() => {
    if (location.pathname === "/")
      history.replaceState(
        { material: current.material },
        "",
        "/factory" + location.search,
      );
    else if (!history.state?.material)
      history.replaceState({ material: current.material }, "", location.href);
    const back = () => setCurrent(route());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [current.material]);
  useEffect(() => {
    sessionStorage.setItem("material", current.material);
    document.title =
      "FORGE · " +
      current.screen.replace("-", " ").replace(/^./, (c) => c.toUpperCase());
  }, [current]);
  const send = useCallback(
    async (action: Action) => {
      const expectedVersion = port.getSnapshot().version;
      if (remoteRole === "observer") {
        return { ok: false, version: expectedVersion, message: "Observer session is read-only." };
      }
      if (restricted(action)) {
        const message =
          "Purchasing unavailable. Restore demo services in Operator tools and revalidate.";
        setNotice(message);
        return { ok: false, version: expectedVersion, message };
      }
      try {
        const parsed = Action.parse(action);
        const isClockTransport =
          parsed.type === "pause" ||
          parsed.type === "play" ||
          parsed.type === "speed";
        let version = expectedVersion;
        let result = await port.command({
          commandId: crypto.randomUUID(),
          expectedVersion: version,
          action: parsed,
        });
        for (
          let attempt = 0;
          isClockTransport &&
          !result.ok &&
          result.message.startsWith("Stale version") &&
          attempt < 3;
          attempt += 1
        ) {
          version = port.getSnapshot().version;
          result = await port.command({
            commandId: crypto.randomUUID(),
            expectedVersion: version,
            action: parsed,
          });
        }
        setNotice(result.ok ? "" : result.message);
        return result;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Simulation command failed";
        setNotice(message);
        return { ok: false, version: port.getSnapshot().version, message };
      }
    },
    [port, remoteRole],
  );
  async function reset(preset: Preset) {
    if (resetting || remoteRole === "observer") return;
    setResetting(true);
    useInteractionStore.getState().resetInteraction();
    try {
      await port.reset(preset, undefined, false);
      setNotice("");
      navigate("factory", resolveScenarioMeta(preset).focusMaterial);
    } catch (error) {
      setNotice("Could not reset the simulation. " + String(error));
    } finally {
      setResetting(false);
    }
  }
  const props = { ...current, snapshot, port, remote, send, reset, navigate };
  return (
    <>
      <div style={{ display: "contents" }} inert={resetting}>
        <View {...props} />
      </div>
      {resetting ? (
        <div role="status" className="forge-toast">
          Loading scenario…
        </div>
      ) : (
        <Operator {...props} />
      )}
      {notice && (
        <div
          role="alert"
          className="forge-toast"
          style={{ zIndex: 1000, pointerEvents: "auto" }}
        >
          {notice}{" "}
          <button type="button" onClick={() => setNotice("")}>
            Dismiss
          </button>
        </div>
      )}
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
async function start() {
  root.render(<p role="status">Loading factory…</p>);
  const search = new URLSearchParams(location.search);
  const connected = search.get("mode") === "connected";
  try {
    if (connected) {
      const { role } = await getRemoteSession();
      const runId = search.get("run") ?? undefined;
      if (!runId && role === "observer") throw new Error("Open an existing run to observe it.");
      const port = await RemoteSimulationPort.open({ runId });
      root.render(
        <DesktopOnlyGate>
          <App port={port} remoteRole={role} />
        </DesktopOnlyGate>,
      );
    } else {
      const port = await createBrowserPort({ guided: false });
      root.render(
        <DesktopOnlyGate>
          <App port={port} />
        </DesktopOnlyGate>,
      );
    }
  } catch (error) {
    root.render(
      <main>
        <p role="alert">Unable to restore factory. {String(error)}</p>
        <button onClick={start}>Retry</button>
        {connected && <a href="/factory">Open browser demo</a>}
      </main>,
    );
  }
}
void start();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      document.documentElement.dataset.offline = "ready";
    })
    .catch(() => {
      document.documentElement.dataset.offline = "unavailable";
    });
}
