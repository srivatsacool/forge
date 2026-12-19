import { expect, it } from "vitest";
import {
  bom,
  seed,
  slots,
  dayEnd,
  money,
  time,
  quantity,
  stock,
  Command,
  golden,
  SimulationSnapshot,
  Preset,
} from "../contracts";
import { opening } from "../contracts/opening";
it("converts pack prices once and retains Indian grouping", () => {
  expect(
    seed.bom.reduce(
      (sum, b) => sum + (b.lastPrice * b.perPump) / b.packSize,
      0,
    ),
  ).toBe(golden.bomPaise);
  expect(money(seed.budget)).toBe("₹2,00,000");
  expect(quantity("film", 160000)).toBe("160 m");
  expect(quantity("paint", 500)).toBe("0.5 L");
});
it("defines five 20-slot shifts and a separate clock for closed hours", () => {
  expect(slots).toHaveLength(100);
  expect(time(slots[0])).toBe("Day 1 · 08:24");
  expect(time(slots[20])).toBe("Day 2 · 08:24");
  expect(slots[99]).toBe(dayEnd(5));
  expect(time(slots[99])).toBe("Day 5 · 16:00");
});
it("provides independent validated opening snapshots and 15 unique suppliers", () => {
  expect(new Set(seed.suppliers.map((s) => s.id)).size).toBe(15);
  for (const p of Preset.options) {
    const s = opening(p);
    expect(s.events.every((e) => e.simMinute <= s.clock.minute)).toBe(true);
    expect(s.inventory.motor.onHand).toBe(100);
    s.suppliers[0].price = 1;
    expect(opening(p).suppliers[0].price).toBe(bom.bearing.lastPrice);
  }
});
it("preserves the specified supplier risks independently of on-time rates", () => {
  const medium = new Set([
    "rotexa-industrial",
    "ironvale",
    "polytrail",
    "elastix",
    "coatsphere",
  ]);
  for (const supplier of seed.suppliers) {
    expect(supplier.risk, supplier.id).toBe(
      medium.has(supplier.id) ? "medium" : "low",
    );
  }
});
it("separates net demand from a timing gap", () => {
  const s = opening();
  expect(stock(s, "film")).toMatchObject({
    required: 400000,
    daily: 80000,
    coverage: 2,
    shortage: 240000,
    neededBy: 2904,
  });
  const g = opening("gasket");
  expect(stock(g, "gasket")).toMatchObject({
    shortage: 0,
    gap: 0,
    neededBy: null,
  });
  g.orders[0].eta = slots[40];
  expect(stock(g, "gasket").gap).toBe(0);
  g.orders[0].eta++;
  expect(stock(g, "gasket")).toMatchObject({
    shortage: 0,
    gap: 1,
    neededBy: slots[40],
  });
  g.orders[0].received = 20;
  g.inventory.gasket.onHand = 60;
  expect(stock(g, "gasket")).toMatchObject({ shortage: 0, gap: 0 });
  g.orders[0].status = "cancelled";
  expect(stock(g, "gasket").shortage).toBe(40);
});
it("excludes raw values from arithmetic until normalized", () => {
  const s = opening("monsoon");
  expect(stock(s, "paint")).toMatchObject({
    available: null,
    shortage: null,
    coverage: null,
  });
  s.inventory.paint.onHand = 40;
  expect(SimulationSnapshot.safeParse(s).success).toBe(false);
  expect(
    Command.safeParse({
      commandId: "x",
      expectedVersion: 0,
      action: {
        type: "manual",
        supplierId: "wrapnest",
        packs: 0.3,
        reason: "test",
      },
    }).success,
  ).toBe(false);
});
