import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boundaryHead,
  boundaryXY,
  snapBoundary,
  parseHeads,
  headDrafts,
} from "../src/lib/groundwater/boundary";
import { simulate } from "../src/lib/groundwater/solver";
import { example, scenarioSchema } from "../src/lib/groundwater/model";
import { layerVectors } from "../src/lib/groundwater/flow";

function flat(east: number, north: number) {
  const s = structuredClone(example);
  s.days = 2;
  s.layers = [s.layers[0]];
  s.surfaceBoundary = headDrafts().map(({ at }) => {
    const [x, y] = boundaryXY(at, s);
    return { at, head: 30 - east * x - north * y };
  });
  return s;
}
test("eight control anchors, wraparound, additional knots and validation", () => {
  const s = flat(0, 0);
  const p = s.surfaceBoundary!;
  for (const { at } of p)
    assert.equal(snapBoundary(boundaryXY(at, s), s).at, at);
  p.push({ at: 3.75, head: 28 });
  assert.equal(boundaryHead(p, 3.625), 29);
  assert.equal(boundaryHead(p, 3.875), 29);
  assert.ok(scenarioSchema.safeParse(s).success);
  assert.throws(() => parseHeads(headDrafts()));
  p.push({ at: 3.75, head: 28 });
  assert.ok(!scenarioSchema.safeParse(s).success);
  p.pop();
  p.shift();
  assert.ok(!scenarioSchema.safeParse(s).success);
});
test("uniform water level yields still water and zero advective vectors", () => {
  const s = flat(0, 0);
  s.molecular = 0;
  const r = simulate(s);
  assert.ok(r.velocities.every((v) => Math.abs(v) < 1e-8));
  assert.ok(layerVectors(r, 60, false).every((v) => Math.abs(v) < 1e-8));
});
test("planar solution matches analytical head and velocity for north, south and diagonal gradients", () => {
  for (const [x, y] of [
    [0, 0.01],
    [0, -0.01],
    [0.006, -0.013],
    [-0.01, 0.015],
  ]) {
    const s = flat(x, y);
    const r = simulate(s);
    const l = s.layers[0];
    for (const [i, c] of r.cells.entries()) {
      assert.ok(Math.abs(r.heads[i] - (30 - x * c.x - y * c.y)) < 1e-6);
      assert.ok(Math.abs(r.velocities[i * 3] - (l.kh * x) / l.porosity) < 1e-6);
      assert.ok(
        Math.abs(r.velocities[i * 3 + 1] - (l.kh * y) / l.porosity) < 1e-6,
      );
    }
  }
});
test("north and south boundary discharge counts toward mass balance and arrow sign", () => {
  for (const sign of [1, -1]) {
    const s = flat(0, 0.02 * sign);
    s.source.mode = "pulse";
    s.source.y = sign === 1 ? s.width - 1 : 1;
    const r = simulate(s);
    assert.ok(r.frames[60].exited > 0);
    assert.ok(
      layerVectors(r, 0, false).some((v, i) => i % 3 === 1 && sign * v > 0),
    );
    for (const f of r.frames)
      assert.ok(Math.abs(f.mass + f.exited - f.injected) < 1e-7);
  }
});
test("coupled layers transfer water and mass across their shared interface", () => {
  const s = flat(0.01, 0.01);
  s.layers.push({ ...s.layers[0], headLeft: 500, headRight: -900 });
  s.source.depth = 7;
  const r = simulate(s);
  assert.ok(r.interfaceFlow!.some((q) => q > 0));
  assert.ok(r.interfaceFlow!.some((q) => q < 0));
  assert.ok(Math.abs(r.interfaceFlow!.reduce((a, b) => a + b, 0)) < 1e-5);
  assert.ok(r.heads.every((h) => h > 26 && h < 30));
  delete s.layers[1].headLeft;
  delete s.layers[1].headRight;
  assert.deepEqual(r.heads, simulate(s).heads);
  assert.ok(r.frames[60].flux!.some((v, i) => i % 3 === 2 && v > 0));
  assert.ok(
    Math.abs(r.frames[60].mass + r.frames[60].exited - r.frames[60].injected) <
      1e-6,
  );
});
test("additional north control changes interior heads, survives serialization and leaves no mass deficit", () => {
  const s = flat(0, 0);
  s.surfaceBoundary!.splice(1, 0, { at: 0.25, head: 31 });
  const r = simulate(JSON.parse(JSON.stringify(s)));
  assert.ok(Math.max(...r.heads) < 31 && Math.max(...r.heads) > 30.5);
  assert.ok(Math.min(...r.heads) >= 30 - 1e-7);
  assert.ok(
    r.frames.every((f) => Math.abs(f.mass + f.exited - f.injected) < 1e-6),
  );
});
