import assert from "node:assert/strict";
import { test } from "node:test";
import { simulate } from "../src/lib/groundwater/solver";
import { example, scenarioSchema } from "../src/lib/groundwater/model";
import {
  selectSourceGeometry,
  toGeographic,
  type Point,
} from "../src/lib/groundwater/geometry";
const copy = () => structuredClone(example);
test("a map-drawn concave area runs in place and a subsequent point run is independent", () => {
  const s = copy();
  s.days = 1;
  s.molecular = 0;
  s.layers = s.layers.map((l) => ({
    ...l,
    alphaL: 0,
    alphaH: 0,
    alphaV: 0,
    headLeft: 30,
    headRight: 30,
  }));
  const ring: Point[] = [
    [20, 20],
    [60, 20],
    [60, 30],
    [30, 30],
    [30, 60],
    [20, 60],
  ];
  const selected = selectSourceGeometry(
    ring.map((p) => toGeographic(p, s)),
    s,
  );
  s.source = {
    ...s.source,
    mode: "pulse",
    amount: 100,
    x: selected.point[0],
    y: selected.point[1],
    footprint: selected.footprint,
  };
  assert.ok(scenarioSchema.safeParse(s).success);
  const area = simulate(s);
  assert.ok(Math.abs(area.frames[0].mass - 100) < 1e-6);
  const occupied = area.frames[0].concentration.filter((v) => v > 0).length;
  assert.ok(occupied > 1);
  s.source = { ...s.source, x: 180, y: 100, footprint: undefined };
  const point = simulate(s);
  assert.equal(point.frames[0].concentration.filter((v) => v > 0).length, 1);
  assert.ok(Math.abs(point.frames[0].mass - 100) < 1e-6);
  assert.ok(Math.abs(area.frames[0].mass - 100) < 1e-6);
});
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

test("area source distributes mass by true cell intersection, including sub-grid footprints", () => {
  const s = copy();
  s.days = 2;
  s.molecular = 0;
  s.layers = s.layers.map((l) => ({
    ...l,
    alphaL: 0,
    alphaH: 0,
    alphaV: 0,
    headLeft: 30,
    headRight: 30,
  }));
  s.source = {
    ...s.source,
    mode: "pulse",
    amount: 200,
    x: 10,
    y: 5,
    footprint: [
      [5, 2],
      [15, 2],
      [15, 8],
      [5, 8],
    ],
  };
  const r = simulate(s),
    f = r.frames[0];
  const masses = r.cells
    .map((c, i) => f.concentration[i] * c.pore)
    .filter((m) => m > 0);
  assert.equal(masses.length, 2);
  masses.forEach((m) => assert.ok(Math.abs(m - 100) < 0.001));
  assert.ok(Math.abs(f.mass - 200) < 1e-8);
  s.source.footprint = [
    [2, 2],
    [2.1, 2],
    [2.1, 2.1],
    [2, 2.1],
  ];
  const tiny = simulate(s);
  assert.ok(Math.abs(tiny.frames[0].mass - 200) < 1e-8);
});
test("continuous area release preserves total mass independent of polygon size", () => {
  const s = copy();
  s.days = 3;
  s.source.duration = 2;
  s.source.footprint = [
    [20, 40],
    [60, 40],
    [50, 80],
    [20, 70],
  ];
  const r = simulate(s);
  for (const f of r.frames)
    assert.ok(Math.abs(f.injected - f.mass - f.exited) < 1e-6);
  assert.ok(Math.abs(r.frames.at(-1)!.injected - 2000) < 1e-6);
});
test("invalid or out-of-domain area sources are rejected", () => {
  const s = copy();
  s.source.footprint = [
    [1, 1],
    [20, 20],
    [1, 20],
    [20, 1],
  ];
  assert.equal(scenarioSchema.safeParse(s).success, false);
  s.source.footprint = [
    [1, 1],
    [300, 1],
    [1, 30],
  ];
  assert.equal(scenarioSchema.safeParse(s).success, false);
});

test("fine grid increases actual solver resolution while conserving source mass", () => {
  const s = copy();
  s.grid = "fine";
  s.days = 2;
  const r = simulate(s);
  assert.equal(r.nx, 48);
  assert.equal(r.ny, 32);
  assert.equal(r.cells.length, 48 * 32 * 9);
  for (const f of r.frames)
    assert.ok(Math.abs(f.injected - f.mass - f.exited) < 1e-6);
});

test("one, five and eight geological layers retain depth mapping and mass conservation", () => {
  for (const count of [1, 5, 8]) {
    const s = copy();
    s.layers = Array.from({ length: count }, (_, i) => ({
      ...s.layers[0],
      name: `Layer ${i + 1}`,
      thickness: i + 2,
      headLeft: 30,
      headRight: 30,
      alphaL: 0,
      alphaH: 0,
      alphaV: 0,
    }));
    s.molecular = 0;
    s.days = 2;
    s.source = {
      ...s.source,
      mode: "pulse",
      amount: 123,
      depth: s.layers.reduce((n, l) => n + l.thickness, 0) - 0.1,
    };
    const r = simulate(s);
    assert.equal(r.nz, count * 3);
    assert.equal(r.cells.length, r.nx * r.ny * count * 3);
    const source = r.frames[0].concentration.findIndex((c) => c > 0);
    assert.equal(r.cells[source].layer, count - 1);
    for (const frame of r.frames)
      assert.ok(Math.abs(frame.mass + frame.exited - frame.injected) < 1e-7);
  }
});

test("empty and excessive layer lists are rejected", () => {
  const s = copy();
  s.layers = [];
  assert.equal(scenarioSchema.safeParse(s).success, false);
  s.layers = Array.from({ length: 9 }, () => ({ ...example.layers[0] }));
  assert.equal(scenarioSchema.safeParse(s).success, false);
});

test("demonstration visibly migrates and broadens while retaining mass balance", () => {
  const r = simulate(copy()),
    early = r.frames[10],
    end = r.frames[60];
  const center = (f: typeof end) =>
    r.cells.reduce((n, c, i) => n + c.x * c.pore * f.concentration[i], 0) /
    f.mass;
  assert.ok(center(end) - center(early) > 50);
  assert.ok(
    end.concentration.filter((c) => c > r.max * 0.001).length >
      early.concentration.filter((c) => c > r.max * 0.001).length * 3,
  );
  assert.ok(Math.abs(end.mass + end.exited - end.injected) < 1e-6);
});
