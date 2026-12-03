import type { Simulation } from "./model";
import { interpolatePlane } from "./display";
export interface FlowPath {
  points: [number, number][];
  speed: number;
}
// Horizontal projection of pore-volume-averaged groundwater velocity, not solute flux.
export function layerFlowPaths(r: Simulation, layer: number): FlowPath[] {
  const { nx, ny, scenario: s } = r,
    size = nx * ny;
  const vx = new Float32Array(size),
    vy = new Float32Array(size);
  if (!r.velocities?.length) return [];
  for (let a = 0; a < size; a++) {
    let pore = 0,
      x = 0,
      y = 0;
    for (let k = layer * 3; k < layer * 3 + 3; k++) {
      const id = k * size + a,
        w = r.cells[id].pore;
      pore += w;
      x += r.velocities[id * 3] * w;
      y += r.velocities[id * 3 + 1] * w;
    }
    vx[a] = x / pore;
    vy[a] = y / pore;
  }
  const sample = (x: number, y: number) => [
    interpolatePlane(vx, nx, ny, x / s.length, y / s.width),
    interpolatePlane(vy, nx, ny, x / s.length, y / s.width),
  ];
  const step = Math.min(s.length / nx, s.width / ny) * 0.5;
  function trace(x: number, y: number, sign: number) {
    const out: [number, number][] = [];
    for (let n = 0; n < 512; n++) {
      const [a, b] = sample(x, y),
        speed = Math.hypot(a, b);
      if (speed < 1e-9) break;
      const [mx, my] = sample(
          x + (sign * step * a) / speed / 2,
          y + (sign * step * b) / speed / 2,
        ),
        ms = Math.hypot(mx, my);
      if (ms < 1e-9) break;
      const tx = x + (sign * step * mx) / ms,
        ty = y + (sign * step * my) / ms;
      if (tx < 0 || tx > s.length || ty < 0 || ty > s.width) break;
      x = tx;
      y = ty;
      out.push([x, y]);
    }
    return out;
  }
  const paths: FlowPath[] = [];
  for (let j = 0; j < 7; j++) {
    const x = Math.max(step, Math.min(s.length - step, s.source.x)),
      y = (s.width * (j + 1)) / 8;
    const [a, b] = sample(x, y),
      speed = Math.hypot(a, b);
    if (speed < 1e-9) continue;
    const points: [number, number][] = [
      ...trace(x, y, -1).reverse(),
      [x, y],
      ...trace(x, y, 1),
    ];
    if (points.length > 3) paths.push({ points, speed });
  }
  return paths;
}
