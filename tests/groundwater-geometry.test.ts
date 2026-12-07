import assert from "node:assert/strict";
import { test } from "node:test";
import {
  overlapArea,
  polygonArea,
  toGeographic,
  toLocal,
  isSimplePolygon,
  selectSourceGeometry,
  type Point,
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

const domain = { longitude: 108.4, latitude: 30.8, length: 240, width: 160 };
test("drawn polygon removes duplicate double-click and closing vertices", () => {
  const ring: Point[] = [
    [20, 20],
    [60, 20],
    [60, 60],
    [20, 60],
    [20, 60],
    [20, 20],
  ];
  const source = selectSourceGeometry(
    ring.map((p) => toGeographic(p, domain)),
    domain,
  );
  assert.equal(source.footprint?.length, 4);
  assert.ok(Math.abs(polygonArea(source.footprint!) - 1600) < 0.00001);
});
test("invalid drawn polygons are rejected before running a simulation", () => {
  for (const ring of [
    [
      [20, 20],
      [60, 60],
      [20, 60],
      [60, 20],
    ],
    [
      [20, 20],
      [40, 40],
      [60, 60],
    ],
    [
      [20, 20],
      [60, 20],
      [20, 20],
    ],
  ] satisfies Point[][]) {
    assert.throws(() =>
      selectSourceGeometry(
        ring.map((p) => toGeographic(p, domain)),
        domain,
      ),
    );
  }
});
test("selecting another polygon auto-fits the domain without retaining an old source", () => {
  const ring: Point[] = [
    [300, 180],
    [450, 180],
    [450, 250],
    [340, 210],
    [300, 250],
  ];
  const geographic = ring.map((p) => toGeographic(p, domain));
  const source = selectSourceGeometry(geographic, domain);
  assert.notEqual(source.domain.longitude, domain.longitude);
  source.footprint!.forEach((p, i) => {
    assert.ok(
      p[0] > 0 &&
        p[0] < source.domain.length &&
        p[1] > 0 &&
        p[1] < source.domain.width,
    );
    const geo = toGeographic(p, source.domain);
    assert.ok(
      Math.hypot(geo[0] - geographic[i][0], geo[1] - geographic[i][1]) < 1e-10,
    );
  });
  const point = selectSourceGeometry([geographic[0]], source.domain);
  assert.equal(point.footprint, undefined);
});
