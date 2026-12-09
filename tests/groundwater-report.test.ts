import assert from "node:assert/strict";
import { test } from "node:test";
import { example, type Simulation } from "../src/lib/groundwater/model";
import { simulate } from "../src/lib/groundwater/solver";
import {
  buildSimulationReport,
  reportContext,
  reportNarrative,
  simulationContextSchema,
  thresholdTimes,
} from "../src/lib/groundwater/report";
import { maskRings } from "../src/lib/groundwater/report-geometry";
import {
  clearSimulationSession,
  getSimulationSession,
  setSimulationContext,
  setSimulationSession,
} from "../src/lib/groundwater/report-session";

const scenario = structuredClone(example);
scenario.days = 1;
const base = simulate(scenario);
const options = {
  id: "report-1",
  simulationId: "sim-1",
  threshold: 5,
  origin: "example" as const,
};
function field(fill: (f: number, k: number, a: number) => number): Simulation {
  const size = base.nx * base.ny;
  return {
    ...base,
    frames: base.frames
      .slice(0, 3)
      .map((frame, f) => ({
        ...frame,
        day: f / 2,
        concentration: Float32Array.from(base.cells, (_, id) =>
          fill(f, Math.floor(id / size), id % size),
        ),
      })),
  };
}
test("final and ever footprints project maxima over all depths and saved times independently", () => {
  const r = field((f, k, a) =>
    a === 0 && k === 0 && f === 1
      ? 10
      : a === 100 && k === 6 && f === 2
        ? 8
        : 0,
  );
  const report = buildSimulationReport(r, options);
  const area = ((scenario.length / r.nx) * scenario.width) / r.ny;
  assert.equal(report.endArea, area);
  assert.equal(report.everArea, 2 * area);
  assert.equal(report.finalField[0], 0);
  assert.equal(report.finalField[100], 8);
  assert.equal(report.endMask[100], true);
  assert.equal(report.everMask[0], true);
  assert.equal(report.touchesBoundary, true);
  assert.match(reportNarrative(reportContext(report, r)), /扩大范围/);
});
test("below-threshold, empty and invalid threshold reports do not invent focus places", () => {
  const r = field(() => 0);
  const report = buildSimulationReport(r, {
    ...options,
    places: [{ name: "医院", x: 40, y: 80 }],
  });
  assert.equal(report.endArea, 0);
  assert.equal(report.everArea, 0);
  assert.equal(report.maxDistance, 0);
  assert.deepEqual(report.points, []);
  assert.equal(report.touchesBoundary, false);
  for (const threshold of [0, -1, NaN, Infinity])
    assert.throws(() => buildSimulationReport(r, { ...options, threshold }));
});
test("fixed-depth curves never splice the winning depth from different times", () => {
  const r = field((f, k) =>
    k === 0 ? [0, 10, 0][f] : k === 6 ? [0, 0, 9][f] : 0,
  );
  const report = buildSimulationReport(r, options);
  assert.ok(report.points.length > 0 && report.points.length <= 3);
  for (const p of report.points) {
    assert.equal(p.depth, r.cells[0].depth);
    assert.deepEqual(
      p.samples.map((s) => s.concentration),
      [0, 10, 0],
    );
    assert.equal(p.peak, 10);
    assert.equal(p.peakDay, 0.5);
    assert.equal(p.end, 0);
  }
  const context = reportContext(report, r);
  assert.equal(context.points[0].longitude > 100, true);
});
test("focus points are spatially separated; only actual eligible in-domain POIs retain names", () => {
  const r = field(() => 10);
  const report = buildSimulationReport(r, {
    ...options,
    places: [
      { name: "真实地点", x: 20, y: 20 },
      { name: "域外地点", x: -1, y: 80 },
    ],
  });
  assert.equal(report.points[0].name, "真实地点");
  assert.ok(report.points.every((p) => p.name !== "域外地点"));
  for (let i = 0; i < report.points.length; i++)
    for (let j = 0; j < i; j++)
      assert.ok(
        Math.hypot(
          report.points[i].x - report.points[j].x,
          report.points[i].y - report.points[j].y,
        ) >= 19.2,
      );
});
test("manual points have fixed depth, truthful zero concentration and no sparse additions", () => {
  const r = field(() => 0),
    p = { x: 40, y: 50, depth: 9, name: "手动地点" };
  const report = buildSimulationReport(r, { ...options, overrides: [p] });
  assert.equal(report.points[0].name, p.name);
  assert.equal(report.points[0].manual, true);
  assert.equal(report.points[0].firstDay, null);
  assert.match(reportNarrative(reportContext(report, r)), /本期模拟浓度均为0/);
  assert.equal(
    buildSimulationReport(r, {
      ...options,
      overrides: [undefined, undefined, p],
    }).points.length,
    0,
  );
  assert.throws(() =>
    buildSimulationReport(r, {
      ...options,
      overrides: [{ ...p, depth: 9999 }],
    }),
  );
});
test("polygon source distance measures from footprint, rather than a hidden point center", () => {
  const r = field(() => 10);
  r.scenario = {
    ...r.scenario,
    source: {
      ...r.scenario.source,
      footprint: [
        [0, 0],
        [240, 0],
        [240, 160],
        [0, 160],
      ],
    },
  };
  assert.equal(buildSimulationReport(r, options).maxDistance, 0);
});
test("linear crossings handle separate visits, exact threshold endpoints and no arrivals", () => {
  assert.deepEqual(
    thresholdTimes(
      [
        { day: 0, concentration: 0 },
        { day: 2, concentration: 10 },
        { day: 4, concentration: 0 },
        { day: 6, concentration: 10 },
      ],
      5,
    ),
    { firstDay: 1, duration: 3 },
  );
  assert.deepEqual(
    thresholdTimes(
      [
        { day: 0, concentration: 5 },
        { day: 2, concentration: 5 },
      ],
      5,
    ),
    { firstDay: 0, duration: 2 },
  );
  assert.deepEqual(
    thresholdTimes(
      [
        { day: 0, concentration: 0 },
        { day: 2, concentration: 5 },
      ],
      5,
    ),
    { firstDay: 2, duration: 0 },
  );
  assert.deepEqual(thresholdTimes([{ day: 0, concentration: 0 }], 5), {
    firstDay: null,
    duration: 0,
  });
});
test("boundary polygonization preserves concavity, disjoint islands, holes and diagonal contacts", () => {
  for (const [nx, ny, mask, count] of [
    [2, 2, [true, true, true, true], 1],
    [2, 2, [true, false, true, true], 1],
    [2, 2, [true, false, false, true], 2],
    [3, 3, [true, true, true, true, false, true, true, true, true], 2],
  ] as const) {
    const rings = maskRings([...mask], nx, ny);
    assert.equal(rings.length, count);
    let area = 0;
    for (const ring of rings) {
      assert.deepEqual(ring[0], ring.at(-1));
      for (let i = 1; i < ring.length; i++)
        area += (ring[i - 1][0] * ring[i][1] - ring[i][0] * ring[i - 1][1]) / 2;
    }
    assert.equal(area, mask.filter(Boolean).length);
  }
  assert.deepEqual(maskRings([false], 1, 1), []);
});
test("simulation context rejects inconsistent curve summaries and malformed payloads", () => {
  const r = field(() => 10),
    c = reportContext(buildSimulationReport(r, options), r);
  assert.ok(simulationContextSchema.safeParse(c).success);
  assert.equal(simulationContextSchema.safeParse({ ...c, points: [{ ...c.points[0], samples: [] }] }).success, false);
  for (const invalid of [
    { ...c, threshold: NaN },
    { ...c, unexpected: true },
    { ...c, endArea: c.everArea + 1 },
    { ...c, points: [...c.points, ...c.points] },
    { ...c, points: [{ ...c.points[0], peak: 999 }] },
    {
      ...c,
      points: [{ ...c.points[0], samples: [...c.points[0].samples].reverse() }],
    },
  ])
    assert.equal(simulationContextSchema.safeParse(invalid).success, false);
});
test("new simulation clears report and stale cleanup cannot delete the new session", () => {
  const r = field(() => 10),
    c = reportContext(buildSimulationReport(r, options), r);
  setSimulationSession({
    id: "sim-1",
    ownerId: "user-1",
    result: r,
    origin: "example",
  });
  setSimulationContext("sim-1", c);
  assert.equal(getSimulationSession()?.context?.id, c.id);
  setSimulationSession({
    id: "sim-2",
    ownerId: "user-2",
    result: r,
    origin: "manual",
  });
  clearSimulationSession("sim-1");
  setSimulationContext("sim-1", c);
  assert.equal(getSimulationSession()?.id, "sim-2");
  assert.equal(getSimulationSession()?.context, undefined);
  clearSimulationSession();
  assert.equal(getSimulationSession(), null);
});
