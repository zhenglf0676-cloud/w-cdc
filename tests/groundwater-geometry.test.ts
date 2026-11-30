import assert from "node:assert/strict";
import { test } from "node:test";
import {
  overlapArea,
  polygonArea,
  toGeographic,
  toLocal,
  isSimplePolygon,
} from "../src/lib/groundwater/geometry";
test("coordinate conversions round trip in a local metric domain", () => {
  const d = { longitude: 108.4, latitude: 30.8, length: 240, width: 160 };
  const p = toLocal(toGeographic([12, 34], d), d);
  assert.ok(Math.abs(p[0] - 12) < 1e-6);
  assert.ok(Math.abs(p[1] - 34) < 1e-6);
});
test("polygon clipping preserves triangle area in either orientation", () => {
  const p: [number, number][] = [
    [0, 0],
    [20, 0],
    [0, 20],
  ];
  assert.equal(polygonArea(p), 200);
  let area = 0;
  for (let j = 0; j < 2; j++)
    for (let i = 0; i < 2; i++)
      area += overlapArea(p, i * 10, j * 10, (i + 1) * 10, (j + 1) * 10);
  assert.equal(area, 200);
  assert.equal(overlapArea([...p].reverse(), 0, 0, 10, 10), 100);
  assert.ok(isSimplePolygon(p));
});

test("local northward conversion uses ellipsoidal meridional scale", () => {
  const d = { longitude: 0, latitude: 0, length: 100, width: 100 };
  const p = toLocal([0, 0.001], d);
  assert.ok(Math.abs(p[1] - 50 - 110.5743) < 0.01);
});
