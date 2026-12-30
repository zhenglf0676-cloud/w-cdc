import { test } from "node:test";
import assert from "node:assert/strict";
import { releaseProfile, compileRelease } from "../src/lib/groundwater/release";
import {
  templates,
  preset,
  scheduleFrom,
} from "../src/lib/groundwater/templates";
import { demoScenario, demos } from "../src/lib/groundwater/demos";
import { simulate } from "../src/lib/groundwater/solver";

function near(actual: number, expected: number, tol = 1e-6) {
  assert.ok(Math.abs(actual - expected) < tol, `${actual} vs ${expected}`);
}
test("eight presets integrate over 48 h, including partial days and midnight", () => {
  const totals = [48, 24, 16, 8, 48, (1 - Math.exp(-0.48)) / 0.01, 24, 72];
  assert.equal(templates.length, totals.length);
  totals.forEach((mass, i) =>
    near(releaseProfile(scheduleFrom(preset(i)), 2, 2, 24).total, mass),
  );
  const night = releaseProfile(
    scheduleFrom({ ...preset(2), clock: "21:30" }),
    3,
    0.5,
    24,
  );
  near(night.total, 8);
  near(night.active, 8);
  near(night.average, 8 / 3);
  assert.equal(night.rate(0.5), 24);
  assert.equal(night.rate(8.5), 0);
  assert.equal(night.rate(26), 0);
});
test("expressions have defined precedence, lazy branches and bounded input", () => {
  const fn = (formula: string) => compileRelease({ formula, startHour: 0 });
  near(fn("if(t==0,0,1/t)")(0), 0);
  near(fn("if(day>=1 && hour<1,2^3^2,-2^2+sqrt(25))")(24), 512);
  near(fn("-2^2+abs(-4)+cos(pi)+max(1,2)")(0), 1);
  for (const expr of [
    "-1",
    "1/0",
    "sqrt(-1)",
    "1+",
    "alert(1)",
    "1;2",
    "a.b",
    "constructor(0)",
    "exp(999)",
    "(".repeat(160) + ")".repeat(160),
  ])
    assert.throws(() => fn(expr)(0));
  assert.throws(() =>
    releaseProfile({ formula: "1/(t-1)^2", startHour: 0 }, 1, 1, 10),
  );
  assert.throws(() => scheduleFrom({ ...preset(3), fields: ["1", "2", "1"] }));
});
test("sub-minute emissions between frames are conserved for point and uniform polygon sources", () => {
  for (const polygon of [true, false]) {
    const s = demoScenario(0);
    s.days = 1;
    s.source.amount = 2400;
    s.source.schedule = {
      formula: "if(t>=1.002 && t<1.003,3,0)",
      startHour: 0,
    };
    if (polygon) {
      s.source.footprint = [
        [40, 70],
        [50, 70],
        [50, 90],
        [40, 90],
      ];
      s.source.areaFlux = 12;
    }
    const r = simulate(s);
    for (const f of r.frames) {
      near(f.injected, f.day * 24 < 1.002 ? 0 : 0.3);
      near(f.mass + f.exited, f.injected);
    }
  }
});
test("changing the same daily mass from day to night changes the concentration history", () => {
  const s = demoScenario(0);
  s.days = 3;
  s.source.amount = 24;
  s.source.schedule = scheduleFrom(preset(1));
  const a = simulate(s);
  s.source.schedule = { formula: "if(hour<8 || hour>=20,1,0)", startHour: 0 };
  const b = simulate(s);
  near(a.frames[6].injected, 0);
  near(b.frames[6].injected, 6);
  near(a.frames.at(-1)!.injected, 36);
  near(b.frames.at(-1)!.injected, 36);
  assert.ok(Math.max(...b.frames[6].concentration) > 0);
});
test("six physical scenarios exhibit directional, split, converging, diffuse and deep transport", () => {
  const metrics = demos.map((_, i) => {
    const s = demoScenario(i);
    s.source.schedule = scheduleFrom(preset());
    const r = simulate(s),
      f = r.frames.at(-1)!;
    near(f.injected, 60000, 0.0001);
    near(f.mass + f.exited, f.injected, 0.0001);
    let x = 0,
      y = 0,
      left = 0,
      right = 0,
      deep = 0;
    r.cells.forEach((c, k) => {
      const w = (f.concentration[k] * c.pore) / f.mass;
      x += w * c.x;
      y += w * c.y;
      if (c.x < 90) left += w;
      if (c.x > 150) right += w;
      if (c.layer === 2) deep += w;
    });
    return { dx: x - s.source.x, dy: y - s.source.y, left, right, deep };
  });
  const [east, diagonal, split, focus, weak, vertical] = metrics;
  assert.ok(east.dx > 60 && Math.abs(east.dy) < 10);
  assert.ok(diagonal.dx > 40 && diagonal.dy < -40);
  assert.ok(split.left > 0.1 && split.right > 0.1);
  assert.ok(focus.dx > 30 && focus.dy < -10);
  assert.ok(Math.hypot(weak.dx, weak.dy) < 10);
  assert.ok(vertical.deep > east.deep * 2);
});
