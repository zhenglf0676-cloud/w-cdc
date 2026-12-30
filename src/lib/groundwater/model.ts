import { validControls } from "./boundary";
import { z } from "zod";
import { polygonArea, isSimplePolygon } from "./geometry";
const positive = z.number().finite().positive();
export const layerSchema = z.object({
  name: z.string().trim().min(1).max(40),
  thickness: positive.max(1000),
  kh: positive.max(10000),
  kv: positive.max(10000),
  porosity: positive.max(0.8),
  alphaL: z.number().finite().min(0).max(1000),
  alphaH: z.number().finite().min(0).max(1000),
  alphaV: z.number().finite().min(0).max(1000),
  // Accepted only for scenarios saved before surface controls were introduced.
  headLeft: z.number().finite().optional(),
  headRight: z.number().finite().optional(),
});
export const scenarioSchema = z
  .object({
    version: z.literal(1),
    surfaceBoundary: z
      .array(z.object({ at: z.number().finite(), head: z.number().finite() }))
      .min(8)
      .refine(
        validControls,
        "请保留四角与四边中点，并按顺时针排列不重复的水头点",
      )
      .optional(),
    grid: z.enum(["standard", "fine"]).optional(),
    length: positive.min(20).max(5000),
    width: positive.min(20).max(5000),
    longitude: z.number().finite().min(-180).max(180),
    latitude: z.number().finite().min(-85).max(85),
    days: positive.max(3650),
    molecular: z.number().finite().min(0).max(1),
    layers: z.array(layerSchema).min(1).max(8),
    source: z.object({
      x: z.number().finite().min(0),
      y: z.number().finite().min(0),
      depth: z.number().finite().min(0),
      mode: z.enum(["pulse", "continuous"]),
      amount: positive.max(1e12), // total g (pulse) or g/d (continuous)
      areaFlux: positive.optional(), // g/(m²·d), uniform at the top of the aquifer
      duration: positive.max(3650),
      schedule: z
        .object({
          formula: z.string().trim().min(1).max(256),
          startHour: z.number().finite().min(0).lt(24),
        })
        .optional(),
      footprint: z
        .array(z.tuple([z.number().finite(), z.number().finite()]))
        .min(3)
        .max(64)
        .optional(),
    }),
  })
  .superRefine((s, ctx) => {
    if (
      !s.surfaceBoundary &&
      s.layers.some(
        (l) => l.headLeft === undefined || l.headRight === undefined,
      )
    )
      ctx.addIssue({
        code: "custom",
        path: ["surfaceBoundary"],
        message: "请填写地表外围固定水头",
      });
    const p = s.source.footprint;
    const { areaFlux, amount, mode, depth } = s.source;
    if (
      areaFlux !== undefined &&
      (!p ||
        mode !== "continuous" ||
        depth !== 0 ||
        Math.abs(amount - areaFlux * polygonArea(p)) > 1e-9 * amount)
    )
      ctx.addIssue({
        code: "custom",
        path: ["source", "areaFlux"],
        message:
          "均匀面源须从含水层顶部持续释放，日总量应等于面积乘以释放强度。",
      });
    if (
      p &&
      (!isSimplePolygon(p) ||
        polygonArea(p) < 0.0001 ||
        p.some(([x, y]) => x < 0 || x > s.length || y < 0 || y > s.width))
    )
      ctx.addIssue({
        code: "custom",
        path: ["source", "footprint"],
        message: "面源须为范围内的不自交多边形，面积需大于零。",
      });

    if (
      s.source.x >= s.length ||
      s.source.y >= s.width ||
      s.source.depth >= s.layers.reduce((n, l) => n + l.thickness, 0)
    )
      ctx.addIssue({
        code: "custom",
        path: ["source"],
        message: "污染源必须位于模型范围内，深度需小于总厚度。",
      });
  });
export type Scenario = z.infer<typeof scenarioSchema>;
export interface Cell {
  x: number;
  y: number;
  depth: number;
  dz: number;
  layer: number;
  pore: number;
}
export interface Snapshot {
  day: number;
  concentration: Float32Array;
  // Per stratum: horizontal mass fluxes and downward flux through its base, g/m²/d.
  flux?: Float32Array;
  mass: number;
  injected: number;
  exited: number;
}
export interface Simulation {
  scenario: Scenario;
  nx: number;
  ny: number;
  nz: number;
  cells: Cell[];
  heads: Float64Array;
  interfaceFlow?: Float32Array;
  velocities: Float32Array; // x east, y north, z down, m/d
  frames: Snapshot[];
  max: number;
  flowResidual: number;
}
export type WorkerResponse =
  | { type: "progress"; value: number }
  | { type: "done"; result: Simulation }
  | { type: "error"; message: string };
export const example: Scenario = {
  version: 1,
  length: 240,
  width: 160,
  longitude: 108.4,
  latitude: 30.8,
  days: 180,
  molecular: 0.0000864,
  layers: [
    {
      name: "上层含水层",
      thickness: 8,
      kh: 12,
      kv: 1.2,
      porosity: 0.28,
      alphaL: 6,
      alphaH: 1.5,
      alphaV: 0.5,
      headLeft: 30,
      headRight: 27,
    },
    {
      name: "中间过渡层",
      thickness: 4,
      kh: 2,
      kv: 0.3,
      porosity: 0.35,
      alphaL: 3,
      alphaH: 0.75,
      alphaV: 0.3,
      headLeft: 29.8,
      headRight: 26.8,
    },
    {
      name: "下层含水层",
      thickness: 10,
      kh: 10,
      kv: 1,
      porosity: 0.25,
      alphaL: 5,
      alphaH: 1.25,
      alphaV: 0.4,
      headLeft: 29.6,
      headRight: 26.6,
    },
  ],
  source: {
    x: 35,
    y: 80,
    depth: 3,
    mode: "continuous",
    amount: 1000,
    duration: 60,
  },
};
export function rgb(value: number, max: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, value / (max || 1)));
  const stops = [
    [38, 104, 205],
    [30, 188, 194],
    [148, 214, 110],
    [255, 198, 73],
    [230, 68, 58],
  ];
  const n = t * 4,
    i = Math.min(3, Math.floor(n)),
    f = n - i;
  return stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f)) as [
    number,
    number,
    number,
  ];
}
