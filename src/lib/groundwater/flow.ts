import type { Simulation } from "./model";

// Horizontal pore velocity averaged over the three equal subcells. Z is
// the signed Darcy flux through the bottom interface (positive downward).
export function layerVectors(r: Simulation, frame: number, water: boolean) {
  if (!water) return r.frames[frame].flux ?? new Float32Array();
  const size = r.nx * r.ny;
  const out = new Float32Array(size * r.nz);
  for (let i = 0; i < r.scenario.layers.length; i++) {
    for (let j = 0; j < size; j++) {
      const pos = (i * size + j) * 3;
      for (let k = 0; k < 3; k++) {
        const id = (i * 3 + k) * size + j;
        out[pos] += r.velocities[id * 3] / 3;
        out[pos + 1] += r.velocities[id * 3 + 1] / 3;
      }
      out[pos + 2] = r.interfaceFlow?.[i * size + j] ?? 0;
    }
  }
  return out;
}
