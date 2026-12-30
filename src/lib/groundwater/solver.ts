import { releaseProfile } from "./release";
import { boundaryHead } from "./boundary";
import { overlapArea } from "./geometry";
import {
  scenarioSchema,
  type Scenario,
  type Simulation,
  type Cell,
  type Snapshot,
} from "./model";
interface Edge {
  a: number;
  b: number;
  g: number;
  area: number;
  distance: number;
  axis: 0 | 1 | 2;
  q: number;
  dispersion: number;
}
// Conservative finite volumes. SI length in m, time in d, mass in g; g/m³ equals mg/L.
export function simulate(
  input: Scenario,
  progress: (v: number) => void = () => {},
): Simulation {
  const s = scenarioSchema.parse(input),
    nx = s.grid === "fine" ? 48 : 24,
    ny = s.grid === "fine" ? 32 : 16,
    nz = s.layers.length * 3,
    dx = s.length / nx,
    dy = s.width / ny;
  const profile =
    s.source.mode === "continuous" && s.source.schedule
      ? releaseProfile(
          s.source.schedule,
          s.days,
          s.source.duration,
          s.source.amount,
        )
      : null;
  const frameCount = profile?.frameCount ?? 60;
  let nextSwitch = 1;
  const cells: Cell[] = [],
    heads = new Float64Array(nx * ny * nz),
    edges: Edge[] = [];
  const idx = (i: number, j: number, k: number) => (k * ny + j) * nx + i;
  // Solve relative to a common datum to prevent roundoff from creating
  // apparent flow when all controls specify the same elevation.
  const boundary = s.surfaceBoundary;
  const datum = boundary?.[0].head ?? 0;
  let top = 0;
  for (let k = 0; k < nz; k++) {
    const layer = Math.floor(k / 3),
      l = s.layers[layer],
      dz = l.thickness / 3;
    if (k % 3 === 0)
      top = s.layers.slice(0, layer).reduce((v, a) => v + a.thickness, 0);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const x = (i + 0.5) * dx;
        cells.push({
          x,
          y: (j + 0.5) * dy,
          depth: top + ((k % 3) + 0.5) * dz,
          dz,
          layer,
          pore: dx * dy * dz * l.porosity,
        });
        heads[idx(i, j, k)] = boundary
          ? (boundaryHead(boundary, 3 + (j + 0.5) / ny) - datum) *
              (1 - x / s.length) +
            ((boundaryHead(boundary, 2 - (j + 0.5) / ny) - datum) * x) /
              s.length
          : l.headLeft! - datum + ((l.headRight! - l.headLeft!) * x) / s.length;
      }
  }
  const n = cells.length,
    adj: Array<Array<{ b: number; g: number }>> = Array.from(
      { length: n },
      () => [],
    ),
    diag = new Float64Array(n),
    rhs = new Float64Array(n);
  const boundaries: Array<{
    a: number;
    g: number;
    head: number;
    axis: 0 | 1;
    sign: number;
    area: number;
    half: number;
    q: number;
    dispersion: number;
  }> = [];
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const a = idx(i, j, k),
          c = cells[a],
          l = s.layers[c.layer];
        for (const axis of [0, 1, 2] as const) {
          if (
            (axis === 0 && i === nx - 1) ||
            (axis === 1 && j === ny - 1) ||
            (axis === 2 && k === nz - 1)
          )
            continue;
          const b = idx(
              i + (axis === 0 ? 1 : 0),
              j + (axis === 1 ? 1 : 0),
              k + (axis === 2 ? 1 : 0),
            ),
            d = cells[b],
            r = s.layers[d.layer];
          const area =
            axis === 0 ? dy * c.dz : axis === 1 ? dx * c.dz : dx * dy;
          const da = axis === 0 ? dx / 2 : axis === 1 ? dy / 2 : c.dz / 2,
            db = axis === 2 ? d.dz / 2 : da;
          const g =
            area /
            (da / (axis === 2 ? l.kv : l.kh) + db / (axis === 2 ? r.kv : r.kh));
          edges.push({
            a,
            b,
            g,
            area,
            distance: da + db,
            axis,
            q: 0,
            dispersion: 0,
          });
          adj[a].push({ b, g });
          adj[b].push({ b: a, g });
          diag[a] += g;
          diag[b] += g;
        }
        // The uppermost geological stratum alone exchanges water through
        // lateral faces. Lower layers communicate internally, never via
        // externally imposed head or solute sinks on their perimeter.
        if (boundary && c.layer !== 0) continue;
        // Constant head at each external face centre, half-cell resistance.
        const face = (axis: 0 | 1, sign: number, at: number) => {
          const head =
            (boundary
              ? boundaryHead(boundary, at)
              : sign < 0
                ? l.headLeft!
                : l.headRight!) - datum;
          const area = c.dz * (axis === 0 ? dy : dx);
          const half = (axis === 0 ? dx : dy) / 2;
          const g = (l.kh * area) / half;
          boundaries.push({
            a,
            g,
            head,
            axis,
            sign,
            area,
            half,
            q: 0,
            dispersion: 0,
          });
          diag[a] += g;
          rhs[a] += g * head;
        };
        const u = (i + 0.5) / nx,
          v = (j + 0.5) / ny;
        if (!i) face(0, -1, 3 + v);
        if (i === nx - 1) face(0, 1, 2 - v);
        if (boundary && !j) face(1, -1, 3 - u);
        if (boundary && j === ny - 1) face(1, 1, u);
      }
  let residual = Infinity;
  for (let iteration = 0; iteration < 12000; iteration++) {
    for (let a = 0; a < n; a++) {
      let sum = rhs[a];
      for (const e of adj[a]) sum += e.g * heads[e.b];
      heads[a] += 1.45 * (sum / diag[a] - heads[a]);
    }
    if (iteration % 20 === 0) {
      residual = 0;
      for (let a = 0; a < n; a++) {
        let balance = rhs[a] - diag[a] * heads[a];
        for (const e of adj[a]) balance += e.g * heads[e.b];
        residual = Math.max(residual, Math.abs(balance));
      }
      if (residual < 1e-7) break;
    }
  }
  if (!Number.isFinite(residual) || residual > 1e-5)
    throw new Error("水头求解未收敛，请调整渗透系数或边界水头。");
  // Estimate directional Darcy flux from face flows, then use the velocity-aligned dispersion tensor diagonal.
  const speed = Array.from({ length: n }, () => [0, 0, 0]),
    counts = Array.from({ length: n }, () => [0, 0, 0]);
  for (const e of edges) {
    e.q = e.g * (heads[e.a] - heads[e.b]);
    if (Math.abs(e.q) < 1e-12) e.q = 0;
    for (const a of [e.a, e.b]) {
      speed[a][e.axis] += e.q / e.area;
      counts[a][e.axis]++;
    }
  }
  for (const b of boundaries) {
    b.q = b.g * (heads[b.a] - b.head);
    if (Math.abs(b.q) < 1e-12) b.q = 0;
    if (boundary) {
      speed[b.a][b.axis] += (b.sign * b.q) / b.area;
      counts[b.a][b.axis]++;
    }
  }
  const velocities = new Float32Array(n * 3);
  const d = cells.map((c, a) => {
    const l = s.layers[c.layer],
      v = speed[a].map(
        (q, k) => q / (boundary ? 2 : Math.max(1, counts[a][k])) / l.porosity,
      ),
      norm = Math.hypot(...v);
    velocities.set(v, a * 3);
    return v.map(
      (x, k) =>
        s.molecular +
        (k === 2 ? l.alphaV : l.alphaH) * norm +
        (l.alphaL - (k === 2 ? l.alphaV : l.alphaH)) *
          (norm ? (x * x) / norm : 0),
    );
  });
  const interfaceFlow = new Float32Array(n / 3);
  const rate = new Float64Array(n);
  for (const e of edges) {
    const ca = cells[e.a],
      cb = cells[e.b],
      la = s.layers[ca.layer],
      lb = s.layers[cb.layer];
    if (ca.layer !== cb.layer)
      interfaceFlow[ca.layer * nx * ny + (e.a % (nx * ny))] = e.q / e.area;
    const ka = la.porosity * d[e.a][e.axis],
      kb = lb.porosity * d[e.b][e.axis];
    e.dispersion =
      ka && kb
        ? e.area /
          ((e.axis === 2 ? ca.dz / 2 : e.distance / 2) / ka +
            (e.axis === 2 ? cb.dz / 2 : e.distance / 2) / kb)
        : 0;
    rate[e.a] += Math.max(0, e.q) + e.dispersion;
    rate[e.b] += Math.max(0, -e.q) + e.dispersion;
  }
  for (const b of boundaries) {
    const c = cells[b.a],
      l = s.layers[c.layer];
    b.dispersion = (b.area * l.porosity * d[b.a][b.axis]) / b.half;
    rate[b.a] += Math.max(0, b.q) + b.dispersion;
  }
  let stable = s.days / 60;
  for (let a = 0; a < n; a++)
    if (rate[a] > 0) stable = Math.min(stable, (0.8 * cells[a].pore) / rate[a]);
  if (s.days / stable + (profile?.switches.length ?? 0) > 150000)
    throw new Error(
      "当前参数需要过多时间步，请缩短模拟时长、降低流速或弥散度。",
    );
  const mass = new Float64Array(n),
    delta = new Float64Array(n);
  const sourceLayer = s.layers.findIndex(
    (_, i) =>
      s.source.depth <
      s.layers.slice(0, i + 1).reduce((v, l) => v + l.thickness, 0),
  );
  const sourceTop = s.layers
    .slice(0, sourceLayer)
    .reduce((v, l) => v + l.thickness, 0);
  const source = idx(
    Math.floor(s.source.x / dx),
    Math.floor(s.source.y / dy),
    sourceLayer * 3 +
      Math.min(
        2,
        Math.floor(
          (s.source.depth - sourceTop) / (s.layers[sourceLayer].thickness / 3),
        ),
      ),
  );
  const sources: Array<{ id: number; weight: number }> = [];
  if (s.source.footprint) {
    let area = 0;
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const weight = overlapArea(
          s.source.footprint,
          i * dx,
          j * dy,
          (i + 1) * dx,
          (j + 1) * dy,
        );
        if (weight > 0) {
          sources.push({
            id: idx(i, j, Math.floor(source / (nx * ny))),
            weight,
          });
          area += weight;
        }
      }
    if (!area) throw new Error("面源未覆盖计算区域，请重新选择。");
    // For uniform flux retain actual overlap in m². Legacy inputs and
    // instantaneous pulses supply a total, so their weights must sum to one.
    if (s.source.areaFlux === undefined)
      for (const cell of sources) cell.weight /= area;
  } else sources.push({ id: source, weight: 1 });
  let injected = 0,
    exited = 0,
    t = 0,
    max = 0;
  if (s.source.mode === "pulse") {
    for (const cell of sources) mass[cell.id] = s.source.amount * cell.weight;
    injected = s.source.amount;
  }
  const frames: Snapshot[] = [];
  function transport(e: Edge, a: number, b: number) {
    return e.q * (e.q >= 0 ? a : b) + e.dispersion * (a - b);
  }
  // Average the two horizontal faces and three equal-thickness subcells.
  const plane = nx * ny;
  const offset = (a: number) => 3 * (cells[a].layer * plane + (a % plane));
  function save(day: number) {
    const concentration = Float32Array.from(mass, (m, a) => m / cells[a].pore);
    for (const v of concentration) max = Math.max(max, v);
    const flux = new Float32Array(n);
    for (const e of edges) {
      const j = transport(e, concentration[e.a], concentration[e.b]) / e.area;
      if (e.axis === 2) {
        if (cells[e.a].layer !== cells[e.b].layer) flux[offset(e.a) + 2] = j;
      } else {
        flux[offset(e.a) + e.axis] += j / 6;
        flux[offset(e.b) + e.axis] += j / 6;
      }
    }
    for (const b of boundaries) {
      flux[offset(b.a) + b.axis] +=
        (b.sign * (Math.max(0, b.q) + b.dispersion) * concentration[b.a]) /
        (6 * b.area);
    }
    frames.push({
      flux,
      day,
      concentration,
      mass: mass.reduce((a, b) => a + b, 0),
      injected,
      exited,
    });
  }
  save(0);
  for (let f = 1; f <= frameCount; f++) {
    const target = (s.days * f) / frameCount;
    while (t < target - 1e-10) {
      let dt = Math.min(stable, target - t);
      if (profile) {
        while (profile.switches[nextSwitch] / 24 <= t + 1e-12) nextSwitch++;
        if (nextSwitch < profile.switches.length)
          dt = Math.min(dt, profile.switches[nextSwitch] / 24 - t);
      }
      if (t < s.source.duration) dt = Math.min(dt, s.source.duration - t);
      delta.fill(0);
      for (const e of edges) {
        const a = mass[e.a] / cells[e.a].pore,
          b = mass[e.b] / cells[e.b].pore;
        const flux = transport(e, a, b) * dt;
        delta[e.a] -= flux;
        delta[e.b] += flux;
      }
      for (const b of boundaries) {
        const out =
          (((Math.max(0, b.q) + b.dispersion) * mass[b.a]) / cells[b.a].pore) *
          dt;
        delta[b.a] -= out;
        exited += out;
      }
      if (s.source.mode === "continuous" && t < s.source.duration) {
        const dose = profile
          ? (profile.cumulative((t + dt) * 24) - profile.cumulative(t * 24)) /
            s.source.amount
          : dt;
        const add = (s.source.areaFlux ?? s.source.amount) * dose;
        let delivered = 0;
        for (const cell of sources) {
          const dose = add * cell.weight;
          delta[cell.id] += dose;
          delivered += dose;
        }
        injected += delivered;
      }
      for (let a = 0; a < n; a++) {
        mass[a] += delta[a];
        if (mass[a] < -1e-8)
          throw new Error("运移计算出现负质量，计算已停止。");
      }
      t += dt;
    }
    save(target);
    progress(f / frameCount);
  }
  if (datum) for (let i = 0; i < n; i++) heads[i] += datum;
  return {
    scenario: s,
    nx,
    ny,
    nz,
    cells,
    heads,
    velocities,
    interfaceFlow,
    frames,
    max,
    flowResidual: residual,
  };
}
