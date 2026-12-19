import { it } from "vitest";
import { BrowserSimulationPort, MemorySimulationStorage } from "../../web/simulation";
import { branchViewAt, DAY_NODES } from "../../web/visual/futuresModel";

it("dump", async () => {
  for (const preset of ["film", "steel", "gasket", "paint"] as const) {
    const port = new BrowserSimulationPort({ storage: new MemorySimulationStorage(), preset, guided: true });
    await port.init({ preset, guided: true });
    const mat = preset;
    try {
      const br = await port.compareFutures(mat);
      for (const b of br) {
        const rows = DAY_NODES.map((n) => {
          const v = branchViewAt(b, n.minute, 100, mat);
          return `D${n.day}:ship${v.shipped} wip${v.wip} delay${v.delayDays} ${v.status} flow${v.flowing} ord${v.ordered} miss${v.frame.packingMisses}`;
        });
        console.log(preset, b.id, b.supplierId, b.cost, b.coincidesWith, b.frames.length, rows.join(" | "));
      }
    } catch (e) {
      console.log(preset, "BLOCKED", String(e));
    }
  }
});
