import type {
  SimulationPort,
  SimulationSnapshot,
  Action,
  Result,
  Material,
  Preset,
} from "../contracts";
import type { RemoteConnection, RemoteRole } from "./simulation/remote";

export type Screen =
  | "factory"
  | "component"
  | "supply-map"
  | "decisions"
  | "futures";
export type RouteState = { screen: Screen; material: Material };
export interface ViewProps extends RouteState {
  snapshot: SimulationSnapshot;
  port: SimulationPort | null;
  remote?: { connection: RemoteConnection; role: RemoteRole };
  send: (action: Action) => Promise<Result>;
  reset: (preset: Preset) => Promise<void>;
  navigate: (screen: Screen, material?: Material) => void;
}

export function canChangeRun(remote?: ViewProps["remote"]) {
  return !remote || (remote.role === "buyer" && remote.connection === "live");
}
