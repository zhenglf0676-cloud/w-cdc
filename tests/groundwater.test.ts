import assert from "node:assert/strict";
import { test } from "node:test";
import { simulate } from "../src/lib/groundwater/solver";
import { example, scenarioSchema } from "../src/lib/groundwater/model";
const copy = () => structuredClone(example);
test("finite volumes conserve injected mass and remain nonnegative", () => {
  const r = simulate(copy());
  assert.equal(r.frames.length, 61);
  assert.ok(r.flowResidual < 1e-5);
  for (const f of r.frames) {
    assert.ok(Math.abs(f.injected - f.mass - f.exited) < 1e-6);
    assert.ok(f.concentration.every((c) => Number.isFinite(c) && c >= 0));
  }
  assert.ok(Math.abs(r.frames.at(-1)!.injected - 60000) < 1e-6);
  const end = r.frames.at(-1)!;
  assert.ok(r.cells.some((c, i) => c.layer === 1 && end.concentration[i] > 0));
});
test("uniform medium reproduces a linear steady head field", () => {
  const s = copy();
  s.days = 1;
  s.layers = s.layers.map((l) => ({
    ...l,
    kh: 5,
    kv: 0.5,
    headLeft: 30,
    headRight: 27,
  }));
  const r = simulate(s);
  r.cells.forEach((c, i) =>
    assert.ok(Math.abs(r.heads[i] - (30 - (3 * c.x) / s.length)) < 1e-8),
  );
});
test("pulse persists without flow or dispersion, including a deep source", () => {
  const s = copy();
  s.days = 10;
  s.molecular = 0;
  s.layers = s.layers.map((l) => ({
    ...l,
    alphaL: 0,
    alphaH: 0,
    alphaV: 0,
    headLeft: 30,
    headRight: 30,
  }));
  s.source = { ...s.source, mode: "pulse", depth: 18, amount: 123 };
  const r = simulate(s);
  for (const f of r.frames) {
    assert.equal(f.injected, 123);
    assert.ok(Math.abs(f.mass - 123) < 1e-10);
    assert.ok(Math.abs(f.exited) < 1e-10);
  }
  const a = r.frames[0].concentration.findIndex((c) => c > 0);
  assert.equal(r.cells[a].layer, 2);
});
test("reversed gradient transports plume west, no negative values", () => {
  const s = copy();
  s.days = 30;
  s.source.mode = "pulse";
  s.source.x = 180;
  s.layers = s.layers.map((l) => ({ ...l, headLeft: 27, headRight: 30 }));
  const r = simulate(s),
    f = r.frames.at(-1)!;
  const centroid =
    r.cells.reduce((sum, c, i) => sum + c.x * f.concentration[i] * c.pore, 0) /
    f.mass;
  assert.ok(centroid < 180);
  assert.ok(f.concentration.every((c) => c >= 0));
});
test("invalid source position and zero porosity are rejected", () => {
  const s = copy();
  s.source.depth = 500;
  assert.equal(scenarioSchema.safeParse(s).success, false);
  s.source.depth = 2;
  s.layers[0].porosity = 0;
  assert.equal(scenarioSchema.safeParse(s).success, false);
});
