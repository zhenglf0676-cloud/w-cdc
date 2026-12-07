import assert from "node:assert/strict";
import { test } from "node:test";
import { example } from "../src/lib/groundwater/model";
import { simulate } from "../src/lib/groundwater/solver";
import {
  formatConcentration,
  isObservationPoint,
  observationHistory,
} from "../src/lib/groundwater/observation";

const scenario = structuredClone(example);
scenario.days = 1;
const result = simulate(scenario);

test("a fixed cell-center observation reads every stored time without changing results", () => {
  const cellId =
    result.nx * result.ny +
    Math.floor((scenario.source.y / scenario.width) * result.ny) * result.nx +
    Math.floor((scenario.source.x / scenario.length) * result.nx);
  const cell = result.cells[cellId];
  const before = structuredClone(result.frames);
  const history = observationHistory(result, cell);
  assert.equal(history.samples.length, 61);
  assert.ok(history.samples.some((sample) => sample.concentration > 0));
  history.samples.forEach((sample, i) => {
    assert.equal(sample.frame, i);
    assert.equal(sample.day, result.frames[i].day);
    assert.ok(
      Math.abs(sample.concentration - result.frames[i].concentration[cellId]) <
        1e-10,
    );
  });
  assert.deepEqual(result.frames, before);
});

test("space and depth interpolation reproduces an affine field inside one layer", () => {
  const synthetic = {
    ...result,
    frames: result.frames.slice(0, 3).map((frame, i) => ({
      ...frame,
      day: i * 5,
      concentration: Float32Array.from(
        result.cells,
        (cell) => cell.x * 2 + cell.y * 3 + cell.depth * 4 + i * 5,
      ),
    })),
  };
  const p = { x: 36.5, y: 73.5, depth: 3.1 };
  const history = observationHistory(synthetic, p);
  history.samples.forEach((sample) =>
    assert.ok(
      Math.abs(
        sample.concentration - (p.x * 2 + p.y * 3 + p.depth * 4 + sample.day),
      ) < 0.0001,
    ),
  );
  assert.equal(history.peak.frame, 2);
  assert.equal(history.peak.day, 10);
});

test("depths at layer boundaries never mix concentrations from different materials", () => {
  const synthetic = {
    ...result,
    frames: result.frames.map((frame) => ({
      ...frame,
      concentration: Float32Array.from(
        result.cells,
        (cell) => [10, 100, 1000][cell.layer],
      ),
    })),
  };
  for (const [depth, expected, layer] of [
    [0, 10, 0],
    [7.999, 10, 0],
    [8, 100, 1],
    [11.999, 100, 1],
    [12, 1000, 2],
    [22, 1000, 2],
  ]) {
    const h = observationHistory(synthetic, { x: 40, y: 60, depth });
    assert.equal(h.layer, layer);
    assert.ok(Math.abs(h.samples[0].concentration - expected) < 1e-8);
  }
});

test("edge observations remain finite and nonnegative; outside and invalid points are rejected", () => {
  for (const x of [0, scenario.length])
    for (const y of [0, scenario.width])
      for (const depth of [0, 8, 22]) {
        const point = { x, y, depth };
        assert.ok(isObservationPoint(point, result));
        const h = observationHistory(result, point);
        h.samples.forEach((p) =>
          assert.ok(Number.isFinite(p.concentration) && p.concentration >= 0),
        );
      }
  for (const point of [
    null,
    {},
    { x: 1, y: 1 },
    { x: -1, y: 1, depth: 1 },
    { x: 1, y: 161, depth: 1 },
    { x: 1, y: 1, depth: 23 },
    { x: NaN, y: 1, depth: 1 },
    { x: 1, y: 1, depth: "3" },
  ])
    assert.equal(isObservationPoint(point, result), false);
  assert.throws(() => observationHistory(result, { x: 0, y: 0, depth: -1 }));
});

test("zero histories and equal peaks keep truthful values and the first peak time", () => {
  const blank = {
    ...result,
    frames: result.frames.slice(0, 3).map((frame, i) => ({
      ...frame,
      day: i,
      concentration: new Float32Array(result.cells.length),
    })),
  };
  const zero = observationHistory(blank, { x: 40, y: 60, depth: 3 });
  assert.ok(zero.samples.every((p) => p.concentration === 0));
  assert.equal(zero.peak.concentration, 0);
  blank.frames[1].concentration.fill(2);
  blank.frames[2].concentration.fill(2);
  const equal = observationHistory(blank, { x: 40, y: 60, depth: 3 });
  assert.equal(equal.peak.day, 1);
  assert.equal(formatConcentration(0), "0");
  assert.notEqual(formatConcentration(1e-12), "0");
});
