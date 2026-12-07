import type { Simulation } from "./model";
import { layerDepths } from "./display";

export interface ObservationPoint {
  x: number;
  y: number;
  depth: number;
}

export function isObservationPoint(
  value: unknown,
  result: Simulation,
): value is ObservationPoint {
  if (!value || typeof value !== "object") return false;
  const p = value as Partial<ObservationPoint>;
  const total = result.scenario.layers.reduce((sum, l) => sum + l.thickness, 0);
  return (
    typeof p.x === "number" &&
    Number.isFinite(p.x) &&
    p.x >= 0 &&
    p.x <= result.scenario.length &&
    typeof p.y === "number" &&
    Number.isFinite(p.y) &&
    p.y >= 0 &&
    p.y <= result.scenario.width &&
    typeof p.depth === "number" &&
    Number.isFinite(p.depth) &&
    p.depth >= 0 &&
    p.depth <= total
  );
}

// Interpolate cell-center concentrations inside one geological layer. Never blend
// across material interfaces, extrapolate outside the domain or read rendered colors.
export function observationHistory(
  result: Simulation,
  point: ObservationPoint,
) {
  if (!isObservationPoint(point, result))
    throw new Error("观测点必须位于计算范围及土层深度内。");
  const depths = layerDepths(result.scenario.layers);
  const found = depths.findIndex((l) => point.depth < l.bottom);
  const layer = found < 0 ? depths.length - 1 : found;
  const coordinate = (n: number, extent: number, count: number) =>
    Math.max(0, Math.min(count - 1, (n / extent) * count - 0.5));
  const x = coordinate(point.x, result.scenario.length, result.nx);
  const y = coordinate(point.y, result.scenario.width, result.ny);
  const z = coordinate(
    point.depth - depths[layer].top,
    depths[layer].thickness,
    3,
  );
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z);
  const weights: Array<{ id: number; weight: number }> = [];
  for (let dz = 0; dz <= 1; dz++)
    for (let dy = 0; dy <= 1; dy++)
      for (let dx = 0; dx <= 1; dx++) {
        weights.push({
          id:
            ((layer * 3 + Math.min(2, k + dz)) * result.ny +
              Math.min(result.ny - 1, j + dy)) *
              result.nx +
            Math.min(result.nx - 1, i + dx),
          weight:
            (dx ? x - i : 1 - (x - i)) *
            (dy ? y - j : 1 - (y - j)) *
            (dz ? z - k : 1 - (z - k)),
        });
      }
  const samples = result.frames.map((frame, index) => ({
    frame: index,
    day: frame.day,
    concentration: weights.reduce(
      (sum, w) => sum + frame.concentration[w.id] * w.weight,
      0,
    ),
  }));
  const peak = samples.reduce(
    (best, sample) =>
      sample.concentration > best.concentration ? sample : best,
    samples[0],
  );
  return { samples, peak, layer };
}

export function formatConcentration(value: number) {
  if (value === 0) return "0";
  return value < 0.001 || value >= 100000
    ? value.toExponential(2)
    : Number(value.toPrecision(4)).toString();
}
