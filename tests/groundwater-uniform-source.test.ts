import assert from "node:assert/strict";
import { test } from "node:test";
import { example, scenarioSchema } from "../src/lib/groundwater/model";
import { headDrafts } from "../src/lib/groundwater/boundary";
import { simulate } from "../src/lib/groundwater/solver";

function scenario(width = 15) {
  const s = structuredClone(example);
  s.surfaceBoundary = headDrafts().map(({ at }) => ({ at, head: 30 }));
  s.molecular = 0;
  s.days = 2;
  s.source = {
    x: 20 + width / 2,
    y: 25,
    depth: 0,
    mode: "continuous",
    duration: 1.125,
    areaFlux: 10,
    amount: width * 100,
    footprint: [
      [20, 20],
      [20 + width, 20],
      [20 + width, 30],
      [20, 30],
    ],
  };
  return s;
}
test("uniform loading scales with actual area, stops on time and enters only the top subcell", () => {
  for (const width of [1, 15, 30]) {
    const s = scenario(width);
    const r = simulate(s);
    for (const f of r.frames) {
      const expected = width * 100 * Math.min(f.day, s.source.duration);
      assert.ok(Math.abs(f.injected - expected) < 1e-8);
      assert.ok(Math.abs(f.mass - expected) < 1e-8);
      assert.equal(f.exited, 0);
      assert.ok(f.concentration.subarray(r.nx * r.ny).every((x) => x === 0));
    }
    if (width === 15) {
      const c = r.frames[60].concentration;
      const a = 2 * r.nx + 2;
      assert.ok(c[a] > 0);
      assert.equal(c[a], 2 * c[a + 1]);
    }
  }
});
test("uniform loading checks units, polygon, timing and top placement", () => {
  const s = scenario();
  for (const invalid of [
    { depth: 3 },
    { mode: "pulse" },
    { amount: 1 },
    { areaFlux: 0 },
    { footprint: undefined },
  ])
    assert.ok(
      !scenarioSchema.safeParse({ ...s, source: { ...s.source, ...invalid } })
        .success,
    );
});
test("concave uniform source conserves mass on both grids when simulation ends before release", () => {
  const s = scenario();
  s.source.footprint = [
    [20, 20],
    [40, 20],
    [40, 30],
    [30, 30],
    [30, 40],
    [20, 40],
  ];
  s.source.amount = 3000;
  s.source.duration = 60;
  s.surfaceBoundary = headDrafts(true).map(({ at, value }) => ({
    at,
    head: Number(value),
  }));
  for (const grid of ["standard", "fine"] as const) {
    const r = simulate({ ...s, grid });
    const last = r.frames[60];
    assert.ok(Math.abs(last.injected - 6000) < 1e-7);
    assert.ok(Math.abs(last.injected - last.mass - last.exited) < 1e-7);
  }
});
