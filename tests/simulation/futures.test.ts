import { describe, expect, it } from "vitest";
import { dayEnd, golden } from "../../contracts";
import {
  BrowserSimulationPort,
  MemorySimulationStorage,
} from "../../web/simulation";

async function createTestPort(preset: "film" | "bearing" | "steel" | "paint" | "gasket" = "film") {
  const port = new BrowserSimulationPort({
    storage: new MemorySimulationStorage(),
    preset,
    guided: true,
  });
  await port.init({ preset, guided: true });
  return port;
}

describe("Parallel futures forecasting and isolation", () => {
  it("computes exact film forecasts A (60), B (100), C (80) across all daily endpoints", async () => {
    const port = await createTestPort("film");
    const before = port.getSnapshot();
    const branches = await port.compareFutures("film");

    expect(branches).toHaveLength(3);
    const [A, B, C] = branches;

    // Verify costs and suppliers match golden.v1.json
    expect(A.supplierId).toBe(golden.film.branches[0].supplierId);
    expect(A.cost).toBe(golden.film.branches[0].cost);
    expect(B.supplierId).toBe(golden.film.branches[1].supplierId);
    expect(B.cost).toBe(golden.film.branches[1].cost);
    expect(C.supplierId).toBe(golden.film.branches[2].supplierId);
    expect(C.cost).toBe(golden.film.branches[2].cost);
    expect(C.delayMinutes).toBe(1440);
    expect(B.cost - 360000).toBe(golden.film.premiumPreferred);
    expect(B.cost - A.cost).toBe(golden.film.premiumCheapest);

    // Check daily endpoints Day 1..Day 5
    const checkDaily = (branch: typeof A, expectedDaily: number[], shipped: number, misses: number) => {
      for (let d = 1; d <= 5; d += 1) {
        const frame = branch.frames.find((f) => f.minute === dayEnd(d));
        expect(frame).toBeDefined();
        expect(frame!.dailyShipped[d - 1]).toBe(expectedDaily[d - 1]);
      }
      const end = branch.frames[branch.frames.length - 1];
      expect(end.minute).toBe(dayEnd(5));
      expect(end.shipped).toBe(shipped);
      expect(end.assembled - end.shipped).toBe(100 - shipped);
      expect(end.packingMisses).toBe(misses);
    };

    checkDaily(A, golden.film.branches[0].dailyShipped, golden.film.branches[0].shipped, golden.film.branches[0].lostShifts * 20);
    checkDaily(B, golden.film.branches[1].dailyShipped, golden.film.branches[1].shipped, golden.film.branches[1].lostShifts * 20);
    checkDaily(C, golden.film.branches[2].dailyShipped, golden.film.branches[2].shipped, golden.film.branches[2].lostShifts * 20);

    // Verify B ends with 60 m film remaining
    expect(B.frames[B.frames.length - 1].stock).toBe(golden.film.remaining);

    // Verify live run was completely isolated (no spend, no orders, identical snapshot)
    const after = port.getSnapshot();
    expect(after).toBe(before);
    expect(after.spent).toBe(0);
    expect(after.orders).toHaveLength(0);
    port.dispose();
  });

  it("derives branches for bearing and steel and labels coincidences when A equals B", async () => {
    const steelPort = await createTestPort("steel");
    const steelBranches = await steelPort.compareFutures("steel");
    expect(steelBranches[0].supplierId).toBe("ironvale");
    expect(steelBranches[1].supplierId).toBe("alloybridge");
    expect(steelBranches[2].supplierId).toBe("alloybridge");
    expect(steelBranches[1].coincidesWith).toBeNull();
    expect(steelBranches[2].delayMinutes).toBe(1440);

    // When cheapest compatible IS recommended (e.g., if IronVale is unapproved), B coincides with A
    await steelPort.command({
      commandId: "unapprove-ironvale",
      expectedVersion: steelPort.getSnapshot().version,
      action: {
        type: "inject",
        event: {
          kind: "supplier",
          supplierId: "ironvale",
          capacity: 120,
          quality: 98,
          approved: false,
          specValid: true,
        },
      },
    });
    const coincided = await steelPort.compareFutures("steel");
    expect(coincided[0].supplierId).toBe("alloybridge");
    expect(coincided[1].supplierId).toBe("alloybridge");
    expect(coincided[1].coincidesWith).toBe("A");
    steelPort.dispose();
  });

  it("blocks nonsense comparisons on unverified paint or fully covered gasket", async () => {
    const paintPort = await createTestPort("paint");
    await expect(paintPort.compareFutures("paint")).rejects.toThrow(/unverified/i);
    paintPort.dispose();

    const gasketPort = await createTestPort("gasket");
    await expect(gasketPort.compareFutures("gasket")).rejects.toThrow(/covered/i);
    gasketPort.dispose();
  });

  it("evaluates +50% demand what-if in isolated copies without mutating live target", async () => {
    const port = await createTestPort("film");
    const branches = await port.compareFutures("film", 150);
    expect(port.getSnapshot().run.target).toBe(100);
    // At 150 pumps (600 m needed, 160 m on hand -> 440 m short -> 5 rolls)
    expect(branches[1].cost).toBe(5 * 125000);
    port.dispose();
  });
});
