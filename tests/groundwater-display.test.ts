import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cellAt,
  displayLayerTop,
  interpolatePlane,
  layerDepths,
  layerMean,
} from "../src/lib/groundwater/display";
import { simulate } from "../src/lib/groundwater/solver";
import { example } from "../src/lib/groundwater/model";

test("explosion preserves original depths and introduces only the requested layer gap", () => {
  const layers = layerDepths([
    { name: "A", thickness: 5 },
    { name: "B", thickness: 10 },
    { name: "C", thickness: 15 },
  ]);
  assert.deepEqual(
    layers.map((l) => [l.top, l.bottom]),
    [
      [0, 5],
      [5, 15],
      [15, 30],
    ],
  );
  for (const gap of [0, 12, 60]) {
    const tops = layers.map((l, i) => displayLayerTop(30, l.top, i, 3, gap));
    assert.equal(tops[0] - 5 - tops[1], gap);
    assert.equal(tops[1] - 10 - tops[2], gap);
  }
});
test("continuous display interpolation is bounded and preserves grid-center values", () => {
  const data = new Float32Array([0, 2, 4, 6]);
  assert.equal(interpolatePlane(data, 2, 2, 0.25, 0.25), 0);
  assert.equal(interpolatePlane(data, 2, 2, 0.75, 0.75), 6);
  assert.equal(interpolatePlane(data, 2, 2, 0.5, 0.5), 3);
  for (const u of [0, 0.1, 0.4, 0.8, 1])
    for (const v of [0, 0.2, 0.5, 1]) {
      const n = interpolatePlane(data, 2, 2, u, v);
      assert.ok(n >= 0 && n <= 6);
    }
});
test("layer cloud averages preserve layer mass and picking clamps at every edge", () => {
  const s = structuredClone(example);
  s.days = 1;
  s.source.mode = "pulse";
  const r = simulate(s),
    f = 0,
    size = r.nx * r.ny;
  for (let layer = 0; layer < s.layers.length; layer++) {
    const mean = layerMean(r, f, layer);
    let mass = 0,
      represented = 0;
    for (let a = 0; a < size; a++) {
      let pore = 0;
      for (let k = layer * 3; k < layer * 3 + 3; k++) {
        const id = k * size + a;
        pore += r.cells[id].pore;
        mass += r.frames[f].concentration[id] * r.cells[id].pore;
      }
      represented += mean[a] * pore;
    }
    assert.ok(Math.abs(mass - represented) < 0.001);
    for (const u of [-1, 0, 1, 2])
      for (const v of [-1, 0, 1, 2])
        for (const z of [0, 0.5, 1]) {
          const id = cellAt(r, layer, u, v, z);
          assert.equal(r.cells[id].layer, layer);
        }
  }
});

test("enhanced color scale preserves numeric labels and does not alter concentration data", async () => {
  const { concentrationFraction, concentrationTick } =
    await import("../src/lib/groundwater/display");
  for (const enhanced of [false, true])
    for (const value of [0, 0.001, 0.1, 1, 10]) {
      const fraction = concentrationFraction(value, 10, enhanced);
      assert.ok(
        Math.abs(concentrationTick(fraction, 10, enhanced) - value) < 1e-10,
      );
    }
  assert.ok(
    concentrationFraction(0.01, 10, true) >
      concentrationFraction(0.01, 10, false),
  );
});

test("flow arrows follow the solved gradient, reverse correctly, and disappear at zero flow", async () => {
  const { layerFlowPaths } = await import("../src/lib/groundwater/flow");
  for (const sign of [1, -1, 0]) {
    const s = structuredClone(example);
    s.days = 1;
    s.layers = s.layers.map((l) => ({
      ...l,
      kh: 5,
      kv: 0.5,
      porosity: 0.28,
      headLeft: 30,
      headRight: 30 - sign * 3,
    }));
    const r = simulate(s),
      paths = layerFlowPaths(r, 0);
    assert.ok(r.velocities.every(Number.isFinite));
    if (!sign) {
      assert.equal(paths.length, 0);
      continue;
    }
    assert.ok(paths.length > 0);
    for (const p of paths) {
      assert.ok(sign * (p.points.at(-1)![0] - p.points[0][0]) > 0);
      for (const [x, y] of p.points)
        assert.ok(x >= 0 && x <= s.length && y >= 0 && y <= s.width);
    }
    assert.ok(Math.abs(r.velocities[0] - (sign * 5 * 3) / 240 / 0.28) < 1e-6);
  }
});
