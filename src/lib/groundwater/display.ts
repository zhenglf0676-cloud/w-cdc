import type { Simulation } from "./model";

export interface Stratum {
  name: string;
  thickness: number;
}
export const soilColors = [
  "#b9ad8b",
  "#84979a",
  "#637d98",
  "#9b8c9f",
  "#8a9d7e",
  "#a99580",
  "#708a9d",
  "#a39c78",
];

export function layerDepths(layers: Stratum[]) {
  let depth = 0;
  return layers.map((layer) => {
    const top = depth;
    depth += Math.max(0, layer.thickness || 0);
    return { ...layer, top, bottom: depth };
  });
}

// Pore-volume weighted mean. Interpolation is presentation only and never enters the solver.
export function layerMean(result: Simulation, frame: number, layer: number) {
  const size = result.nx * result.ny,
    out = new Float32Array(size);
  const values = result.frames[frame].concentration;
  for (let a = 0; a < size; a++) {
    let mass = 0,
      pore = 0;
    for (let k = layer * 3; k < layer * 3 + 3; k++) {
      const id = k * size + a;
      mass += values[id] * result.cells[id].pore;
      pore += result.cells[id].pore;
    }
    out[a] = pore ? mass / pore : 0;
  }
  return out;
}

export function interpolatePlane(
  data: Float32Array,
  nx: number,
  ny: number,
  u: number,
  v: number,
) {
  const x = Math.max(0, Math.min(nx - 1, u * nx - 0.5));
  const y = Math.max(0, Math.min(ny - 1, v * ny - 0.5));
  const i = Math.floor(x),
    j = Math.floor(y),
    fx = x - i,
    fy = y - j;
  const at = (a: number, b: number) =>
    data[Math.min(ny - 1, b) * nx + Math.min(nx - 1, a)];
  return (
    (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fy) +
    (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fy
  );
}

export function displayLayerTop(
  total: number,
  top: number,
  index: number,
  count: number,
  gap: number,
) {
  return total - top + (count - 1 - index) * gap;
}

export function cellAt(
  result: Simulation,
  layer: number,
  u: number,
  v: number,
  depthFraction = 0.5,
) {
  const i = Math.max(0, Math.min(result.nx - 1, Math.floor(u * result.nx)));
  const j = Math.max(0, Math.min(result.ny - 1, Math.floor(v * result.ny)));
  const k = layer * 3 + Math.max(0, Math.min(2, Math.floor(depthFraction * 3)));
  return (k * result.ny + j) * result.nx + i;
}

// Fixed across time; only color/opacity are transformed, never solver or query values.
export function concentrationFraction(
  value: number,
  max: number,
  enhanced: boolean,
) {
  const t = Math.max(0, Math.min(1, value / (max || 1)));
  return enhanced ? Math.log1p(999 * t) / Math.log(1000) : t;
}
export function concentrationTick(
  fraction: number,
  max: number,
  enhanced: boolean,
) {
  return (
    (enhanced ? Math.expm1(fraction * Math.log(1000)) / 999 : fraction) * max
  );
}
